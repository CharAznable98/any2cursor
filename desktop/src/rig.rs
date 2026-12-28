//! Work-defined pose controls. Resolve names once when a work is imported or
//! edited. An Animator owns the velocities; a preview never moves the desktop.
use crate::{
    model::{Model, Trs},
    motion::{vector, Camera},
    player::Pose,
    Fields, Result,
};
use glam::{EulerRot, Quat, Vec3};
use serde_json::Value as V;
use std::{
    f32::consts::{PI, TAU},
    sync::Arc,
};

#[derive(Clone, Copy)]
enum Input {
    Turn,
    Accel,
    Push,
    Brake,
    Speed,
    LookX,
    LookY,
    View,
    Side,
    Wave,
    Stride,
    Constant,
}
struct Driver {
    nodes: Vec<usize>,
    clips: u64,
    input: Input,
    translate: Vec3,
    rotate: Vec3,
    scale: Vec3,
    gain: f32,
    phase: f32,
    frequency: f32,
}
impl Driver {
    fn apply(&self, pose: Pose, local: &mut [Trs]) {
        let m = pose.motion;
        let phase = |p: f64| (p as f32 * TAU * self.frequency + self.phase).sin();
        let x = match self.input {
            Input::Turn => m.turn as f32,
            Input::Accel => m.acceleration as f32,
            Input::Push => m.acceleration.max(0.) as f32,
            Input::Brake => -m.acceleration.min(0.) as f32,
            Input::Speed => m.speed as f32,
            Input::LookX => m.look.x as f32,
            Input::LookY => m.look.y as f32,
            Input::View => -pose.yaw as f32,
            Input::Side => {
                if pose.yaw <= 0. {
                    1.
                } else {
                    -1.
                }
            }
            Input::Wave => phase(m.time),
            Input::Stride => phase(m.phase),
            Input::Constant => 1.,
        };
        let weight = (self.gain * x).clamp(-1., 1.);
        if weight == 0. || !weight.is_finite() {
            return;
        }
        let r = self.rotate * weight;
        let q = Quat::from_euler(EulerRot::XYZ, r.x, r.y, r.z);
        for &n in &self.nodes {
            let trs = &mut local[n];
            trs.t += self.translate * weight;
            trs.q = (q * trs.q).normalize();
            trs.s *= (Vec3::ONE + self.scale * weight).clamp(Vec3::splat(0.01), Vec3::splat(5.));
        }
    }
}

const ROT: u8 = 1;
const TRANS: u8 = 2;
const SCALE: u8 = 4;
struct Spring {
    node: usize,
    clips: u64,
    rate: f32,
    damping: f32,
    limit: f32,
    channels: u8,
}
pub(crate) struct StrideSync {
    pub nodes: Vec<bool>,
    pub period: f64,
    pub until: f64,
}
pub(crate) struct Plan {
    drivers: Vec<Driver>,
    springs: Vec<Spring>,
    pub blend: Vec<Option<f64>>,
    pub sync: Vec<Option<StrideSync>>,
    gains: Vec<f32>,
    pub camera: Camera,
}
impl Plan {
    pub fn compile(m: &Model, w: &V) -> Result<Arc<Self>> {
        let data = &w["motion"];
        let mut plan = Self {
            drivers: vec![],
            springs: vec![],
            blend: vec![],
            gains: vec![],
            sync: vec![],
            camera: Camera::parse(w),
        };
        for (i, name) in m.names.iter().enumerate() {
            let c = &data["clips"][name];
            if c["holdAtMs"].as_f64().is_some_and(|v| v >= m.durations[i]) {
                return Err(format!("「{name}」的按住时间点应在片段结束前"));
            }
            plan.blend.push(c["blendMs"].as_f64());
            plan.gains.push(c.num("springGain", 1.) as f32);
        }
        let mask = |v: &V| -> Result<u64> {
            if v["clips"].is_null() {
                return Ok(u64::MAX);
            }
            let mut bits = 0;
            for k in v.items("clips") {
                let i = m
                    .names
                    .iter()
                    .position(|n| k == n)
                    .ok_or("请检查姿态关联的动画名称")?;
                bits |= 1u64 << i;
            }
            Ok(bits)
        };
        let nodes = |v: &V| -> Result<Vec<usize>> {
            v.items("nodes")
                .iter()
                .map(|key| {
                    let mut found = m.order.iter().copied().filter(|&i| key == &m.nodes[i].name);
                    match (found.next(), found.next()) {
                        (Some(node), None) => Ok(node),
                        _ => Err(format!(
                            "请使用当前场景中唯一的节点或骨骼名称「{}」",
                            key.as_str().unwrap_or("")
                        )),
                    }
                })
                .collect()
        };
        for (i, name) in m.names.iter().enumerate() {
            let Some(v) = data["clips"][name].get("strideSync") else {
                plan.sync.push(None);
                continue;
            };
            let period = v.num("periodMs", 0.);
            let until = v.num("untilMs", m.durations[i]);
            if period.max(until) > m.durations[i] + 0.001 {
                return Err(format!("「{name}」步伐周期和同步时间不能超过片段时长"));
            }
            let mut selected = vec![false; m.nodes.len()];
            for node in nodes(v)? {
                selected[node] = true;
            }
            plan.sync.push(Some(StrideSync {
                nodes: selected,
                period,
                until,
            }));
        }
        for v in data.items("drivers") {
            plan.drivers.push(Driver {
                nodes: nodes(v)?,
                clips: mask(v)?,
                input: match v.text("source") {
                    "turn" => Input::Turn,
                    "acceleration" => Input::Accel,
                    "push" => Input::Push,
                    "brake" => Input::Brake,
                    "speed" => Input::Speed,
                    "lookX" => Input::LookX,
                    "lookY" => Input::LookY,
                    "view" => Input::View,
                    "side" => Input::Side,
                    "wave" => Input::Wave,
                    "stride" => Input::Stride,
                    _ => Input::Constant,
                },
                translate: vector(&v["translate"]),
                scale: vector(&v["scale"]),
                rotate: vector(&v["rotate"]) * (PI / 180.),
                gain: v.num("gain", 1.) as f32,
                phase: v.num("phase", 0.).to_radians() as f32,
                frequency: v.num("frequency", 1.) as f32,
            });
        }
        let mut used = vec![[0u64; 3]; m.nodes.len()];
        for v in data.items("springs") {
            let clips = mask(v)?;
            let mut channels = 0;
            for k in v.items("channels") {
                channels |= if k == "translation" {
                    TRANS
                } else if k == "scale" {
                    SCALE
                } else {
                    ROT
                };
            }
            if channels == 0 {
                channels = ROT;
            }
            for node in nodes(v)? {
                for (i, bits) in used[node].iter_mut().enumerate() {
                    if channels & (1 << i) != 0 {
                        if *bits & clips != 0 {
                            return Err(format!(
                                "「{}」同一通道的弹簧配置重叠",
                                m.nodes[node].name
                            ));
                        }
                        *bits |= clips;
                    }
                }
                plan.springs.push(Spring {
                    node,
                    clips,
                    channels,
                    rate: v.num("response", 24.) as f32,
                    damping: v.num("damping", 1.) as f32,
                    limit: v.num("limit", 180.).to_radians() as f32,
                });
            }
        }
        Ok(Arc::new(plan))
    }
}

#[derive(Clone, Copy, Default)]
struct Velocity {
    t: Vec3,
    r: Vec3,
    s: Vec3,
}
#[derive(Default)]
struct State {
    value: Option<Trs>,
    velocity: Velocity,
}
fn log_rotation(q: Quat) -> Vec3 {
    (if q.w < 0. { -q } else { q }).normalize().to_scaled_axis()
}

impl Spring {
    fn integrate(&self, goal: Trs, state: &mut State, dt: f32, gain: f32) -> Trs {
        let value = state.value.get_or_insert(goal);
        let v = &mut state.velocity;
        let mut out = goal;
        // Backward damping with small substeps. Solve orientation in
        // tangent space to follow the short arc, including across ±π.
        let steps = (dt * 240.).ceil().max(1.) as usize;
        let h = dt / steps as f32;
        let rate = (self.rate * gain).min(180.);
        let k = h * rate * rate;
        let decay = (1. + 2. * h * self.damping * rate).recip();
        let solve = |mut displacement: Vec3, velocity: &mut Vec3| {
            for _ in 0..steps {
                *velocity = (*velocity - displacement * k) * decay;
                displacement += *velocity * h;
            }
            displacement
        };
        if self.channels & TRANS != 0 {
            out.t += solve(value.t - goal.t, &mut v.t);
        }
        if self.channels & SCALE != 0 {
            out.s += solve(value.s - goal.s, &mut v.s);
        }
        if self.channels & ROT != 0 {
            let r = solve(log_rotation(value.q * goal.q.conjugate()), &mut v.r);
            let bounded = r.clamp_length_max(self.limit);
            if r != bounded {
                v.r = Vec3::ZERO;
            }
            out.q = (Quat::from_scaled_axis(bounded) * goal.q).normalize();
        }
        if !out.q.is_finite() || !out.t.is_finite() || !out.s.is_finite() {
            *state = State::default();
            return goal;
        }
        *value = out;
        out
    }
}

pub(crate) struct Rig {
    pub plan: Arc<Plan>,
    states: Vec<State>,
    at: Option<f64>,
    pub local: Vec<Trs>,
}
impl Rig {
    pub fn new(plan: Arc<Plan>) -> Self {
        let states = std::iter::repeat_with(State::default)
            .take(plan.springs.len())
            .collect();
        Self {
            states,
            plan,
            at: None,
            local: vec![],
        }
    }
    pub fn clear(&mut self) {
        self.at = None;
        self.local.clear();
    }
    pub fn apply(&mut self, pose: Pose, visible: &[Trs], now: f64) {
        if self.plan.springs.is_empty() && self.plan.drivers.is_empty() {
            return;
        }
        self.local.clear();
        self.local.extend_from_slice(visible);
        let clip = pose.base.clip;
        let active = 1u64 << clip;
        for driver in &self.plan.drivers {
            if driver.clips & active != 0 {
                driver.apply(pose, &mut self.local);
            }
        }
        let dt = self.at.replace(now).map_or(f64::INFINITY, |t| now - t);
        let reset = pose.motion.reset || !(0.0..=200.).contains(&dt);
        for (spring, state) in self.plan.springs.iter().zip(&mut self.states) {
            if reset || spring.clips & active == 0 {
                *state = State::default();
                if spring.clips & active == 0 {
                    state.value = Some(self.local[spring.node]);
                    continue;
                }
            }
            let target = &mut self.local[spring.node];
            *target = spring.integrate(
                *target,
                state,
                dt.clamp(0., 50.) as f32 / 1000.,
                self.plan.gains[clip],
            );
        }
    }
}
