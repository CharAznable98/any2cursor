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
    ScreenYaw,
    Side(Option<f64>),
    Wave,
    Stride,
    Constant,
    Volume,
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
            Input::ScreenYaw => {
                // Angle on a camera-aligned plane, measured from the down
                // direction towards the right. A projected radial effect can
                // follow the same heading as the root at any camera tilt.
                let depth = m
                    .view
                    .tilt
                    .unwrap_or_else(|| crate::render::View::new(1, 1).tilt)
                    .sin();
                let (right, forward) = (pose.yaw as f32).sin_cos();
                right.atan2(forward * depth)
            }
            Input::Side(threshold) => {
                if threshold.map_or(pose.yaw <= 0., |k| pose.yaw.sin() <= k) {
                    1.
                } else {
                    -1.
                }
            }
            Input::Wave => phase(m.time),
            Input::Stride => phase(m.phase),
            Input::Constant => 1.,
            Input::Volume => m.volume as f32,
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
struct Impulse {
    from: u64,
    to: u64,
    delta: Velocity,
}

struct Spring {
    impulses: Arc<[Impulse]>,
    scale_range: Option<(f32, f32)>,
    node: usize,
    clips: u64,
    rate: f32,
    damping: f32,
    limit: f32,
    channels: u8,
}
pub(crate) struct Reflection {
    pub nodes: Vec<usize>,
    pub right: bool,
}
pub(crate) struct Shrink {
    pub roots: Vec<usize>,
    pub branch: Vec<bool>,
    pub response: f64,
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
    pub overlay: Vec<f64>,
    pub change: Option<f64>,
    pub restart: Option<f64>,
    pub sync: Vec<Option<StrideSync>>,
    pub shrink: Vec<Option<Shrink>>,
    pub reflect: Vec<Option<Reflection>>,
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
            overlay: vec![],
            change: data["transition"]["blendMs"].as_f64(),
            restart: data["transition"]["restartMs"].as_f64(),
            gains: vec![],
            sync: vec![],
            shrink: vec![],
            reflect: vec![],
            camera: Camera::parse(w),
        };
        for (i, name) in m.names.iter().enumerate() {
            let c = &data["clips"][name];
            crate::motion::ClipMotion::validate(c, name, m.durations[i])?;
            plan.blend.push(c["blendMs"].as_f64());
            plan.overlay.push(c.num(
                "overlayMs",
                c.num("blendMs", data["transition"].num("overlayMs", 100.)),
            ));
            plan.gains.push(c.num("springGain", 1.) as f32);
        }
        let mask = |v: &V, field: &str| -> Result<u64> {
            if v[field].is_null() {
                return Ok(u64::MAX);
            }
            let mut bits = 0;
            for k in v.items(field) {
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
            plan.reflect
                .push(if let Some(v) = data["clips"][name].get("reflectX") {
                    let nodes = nodes(v).map_err(|e| {
                        format!(
                            "/motion/clips/{}/reflectX/nodes · {e}",
                            crate::manifest::pointer(name)
                        )
                    })?;
                    Some(Reflection {
                        nodes,
                        right: v["side"] == "right",
                    })
                } else {
                    None
                });
            plan.shrink
                .push(if let Some(v) = data["clips"][name].get("exitShrink") {
                    let path = format!(
                        "/motion/clips/{}/exitShrink/nodes",
                        crate::manifest::pointer(name)
                    );
                    let mut roots = nodes(v).map_err(|e| format!("{path} · {e}"))?;
                    let valid = m.node_roots(i);
                    if roots
                        .iter()
                        .any(|&j| !valid.contains(&m.nodes[j].name.as_str()))
                    {
                        return Err(format!("{path} · 请指定当前动画控制的节点分支"));
                    }
                    let mut branch = vec![false; m.nodes.len()];
                    for &j in &m.order {
                        branch[j] =
                            m.nodes[j].parent.is_some_and(|p| branch[p]) || roots.contains(&j);
                    }
                    roots.retain(|&j| !m.nodes[j].parent.is_some_and(|p| branch[p]));
                    Some(Shrink {
                        roots,
                        branch,
                        response: v.num("response", 16.),
                    })
                } else {
                    None
                });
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
                clips: mask(v, "clips")?,
                input: match v.text("source") {
                    "turn" => Input::Turn,
                    "acceleration" => Input::Accel,
                    "push" => Input::Push,
                    "brake" => Input::Brake,
                    "speed" => Input::Speed,
                    "lookX" => Input::LookX,
                    "lookY" => Input::LookY,
                    "view" => Input::View,
                    "side" => Input::Side(v["threshold"].as_f64()),
                    "screenYaw" => Input::ScreenYaw,
                    "wave" => Input::Wave,
                    "volume" => Input::Volume,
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
        for (index, v) in data.items("springs").iter().enumerate() {
            let clips = mask(v, "clips")?;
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
            let scale_range = if let Some(limits) = v.get("scaleRange") {
                let min = limits[0].as_f64().unwrap_or(0.);
                let max = limits[1].as_f64().unwrap_or(0.);
                if min > max || channels & SCALE == 0 {
                    return Err(format!(
                        "/motion/springs/{index}/scaleRange · 请启用 scale 并使用递增的范围"
                    ));
                }
                Some((min as f32, max as f32))
            } else {
                None
            };
            let mut changes = Vec::new();
            for (j, imp) in v.items("impulses").iter().enumerate() {
                let path = format!("/motion/springs/{index}/impulses/{j}");
                for (key, bit) in [("rotate", ROT), ("translate", TRANS), ("scale", SCALE)] {
                    if imp.get(key).is_some() && channels & bit == 0 {
                        return Err(format!("{path}/{key} · 未启用对应的弹簧通道"));
                    }
                }
                let select = |k: &str| mask(imp, k).map_err(|e| format!("{path}/{k} · {e}"));
                changes.push(Impulse {
                    from: select("from")?,
                    to: select("to")?,
                    delta: Velocity {
                        t: vector(&imp["translate"]),
                        r: vector(&imp["rotate"]) * (PI / 180.),
                        s: vector(&imp["scale"]),
                    },
                });
            }
            let impulses: Arc<[Impulse]> = changes.into();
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
                    scale_range,
                    impulses: impulses.clone(),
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
    track: Option<(usize, f64)>,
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
            if let Some((low, high)) = self.scale_range {
                out.s = out.s.clamp(Vec3::splat(low), Vec3::splat(high));
            }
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
    pub fn apply(&mut self, pose: Pose, visible: &[Trs], layers: &[Vec<bool>], now: f64) {
        if self.plan.springs.is_empty() && self.plan.drivers.is_empty() {
            return;
        }
        self.local.clear();
        self.local.extend_from_slice(visible);
        let overlays = pose
            .overlay
            .into_iter()
            .chain(pose.layers.into_iter().flatten());
        let active = overlays
            .clone()
            .fold(1u64 << pose.base.clip, |bits, t| bits | (1u64 << t.clip));
        for driver in &self.plan.drivers {
            if driver.clips & active != 0 {
                driver.apply(pose, &mut self.local);
            }
        }
        let dt = self.at.replace(now).map_or(f64::INFINITY, |t| now - t);
        let reset = pose.motion.reset || !(0.0..=200.).contains(&dt);
        for (spring, state) in self.plan.springs.iter().zip(&mut self.states) {
            // A node belongs to the highest covering layer. This keeps spring
            // filters disjoint and leaves legs on the locomotion gain.
            let track = overlays
                .clone()
                .rev()
                .find(|p| {
                    layers
                        .get(p.clip)
                        .and_then(|mask| mask.get(spring.node))
                        .copied()
                        .unwrap_or(false)
                })
                .unwrap_or(pose.base);
            let clip = track.clip;
            let key = (clip, track.started);
            let previous = state.track;
            let enabled = spring.clips & (1u64 << clip) != 0;
            if reset || !enabled {
                *state = State::default();
                if !enabled {
                    state.value = Some(self.local[spring.node]);
                    state.track = Some(key);
                    continue;
                }
            }
            // First matching edge only. A seek or a newly opened preview
            // has no prior pose and must not inherit an entry velocity.
            if let Some((from, _)) = previous.filter(|t| !reset && *t != key) {
                if let Some(change) = spring
                    .impulses
                    .iter()
                    .find(|x| x.from & (1 << from) != 0 && x.to & (1 << clip) != 0)
                {
                    state.velocity.t += change.delta.t;
                    state.velocity.r += change.delta.r;
                    state.velocity.s += change.delta.s;
                }
            }
            state.track = Some(key);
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
