//! Optional position and facing dynamics in display-local DIP. A spring aims
//! either for a stand-off radius (safe to approach) or a projected trail.
//! No part of the solver assumes a particular model, skeleton, or clip name.
use crate::{player::Position, rules::*, Fields};
use glam::{DVec2 as Pt, Vec3};
use serde_json::Value as V;
use std::{
    collections::VecDeque,
    f64::consts::{PI, TAU},
};

#[derive(Clone, Copy, Debug, Default)]
pub struct Feedback {
    pub turn: f64,
    pub acceleration: f64,
    pub speed: f64,
    pub volume: f64,
    pub look: Pt,
    pub phase: f64,
    pub time: f64,
    pub reset: bool,
    pub view: Camera,
}
#[derive(Clone, Copy, Debug, Default)]
pub struct Camera {
    pub center: Option<Vec3>,
    pub size: Option<f32>,
    pub tilt: Option<f32>,
}
pub(crate) fn vector(v: &V) -> Vec3 {
    Vec3::from_array(std::array::from_fn(|i| v[i].as_f64().unwrap_or(0.) as f32))
}
impl Camera {
    pub fn parse(w: &V) -> Self {
        let v = &w["motion"]["view"];
        Self {
            center: v.get("center").map(vector),
            size: v["size"].as_f64().map(|n| n as f32),
            tilt: v["tilt"].as_f64().map(|n| n.to_radians() as f32),
        }
    }
}

fn wrap(angle: f64) -> f64 {
    (angle + PI).rem_euclid(TAU) - PI
}
pub(crate) fn ease(rate: f64, dt: f64) -> f64 {
    -(-rate * dt).exp_m1()
}

// Recover exact frame intervals from timestamps rounded to milliseconds.
// Jitter beyond representation noise still uses the observed elapsed time.
pub(crate) fn interval(dt: f64) -> f64 {
    let rate = dt.recip().round();
    if rate.is_finite() && (rate * dt - 1.).abs() < 1e-9 {
        rate.recip()
    } else {
        dt
    }
}
/// Exact solution over a frame with a stationary goal. Evaluate both roots
/// in the overdamped case to avoid growing intermediate hyperbolic functions.
fn spring(error: Pt, velocity: Pt, rate: f64, damping: f64, dt: f64) -> (Pt, Pt) {
    let k = damping * rate;
    let d = rate * (damping * damping - 1.).abs().sqrt();
    let (c, s) = if d < 1e-5 {
        let e = (-k * dt).exp();
        (e, e * dt)
    } else if damping < 1. {
        let e = (-k * dt).exp();
        (e * (d * dt).cos(), e * (d * dt).sin() / d)
    } else {
        let a = ((d - k) * dt).exp();
        let b = (-(d + k) * dt).exp();
        ((a + b) * 0.5, (a - b) / (2. * d))
    };
    (
        error * (1. - c - k * s) + velocity * s,
        velocity * (c - k * s) + error * (rate * rate * s),
    )
}

/// Absolute angles per side, measured from the camera-facing direction.
#[derive(Clone, Copy, Default)]
pub(crate) struct Yaw {
    left: f64,
    right: f64,
}
impl Yaw {
    fn parse(v: &V) -> Self {
        let angle = v.as_f64().unwrap_or(0.);
        Self {
            left: v.num("left", angle).to_radians(),
            right: v.num("right", angle).to_radians(),
        }
    }
    pub fn angle(self, ref_yaw: f64) -> f64 {
        if ref_yaw.is_sign_negative() {
            -self.left
        } else {
            self.right
        }
    }
    fn describe(self) -> V {
        if self.left == self.right {
            serde_json::json!(self.left.to_degrees())
        } else {
            serde_json::json!({"left":self.left.to_degrees(),"right":self.right.to_degrees()})
        }
    }
}

#[derive(Clone, Copy)]
pub(crate) struct Follow {
    pub trail: bool,
    limit: bool,
    response: Option<f64>,
    pointer: f64,
    rest_enabled: bool,
    reverse_angle: f64,
    reverse_target: f64,
    reverse_mid: f64,
    front: bool,
    damping: Option<f64>,
    drag: f64,
    leash: f64,
    leash_reference: Option<f64>,
    leash_tol: f64,
    snap: f64,
    depth: f64,
    projection: f64,
    offset: f64,
    initial: f64,
    rest: Yaw,
    tolerance: f64,
    rest_frame: bool,
    radius_frame: bool,
    relax: f64,
    turn_limit: f64,
    turn_rate: f64,
    move_at: f64,
    lag_at: f64,
}
impl Follow {
    fn leash_dip(self, size: f64, zoom: f64) -> f64 {
        // Keep the ratio in source coordinates while zooming. Reordering this
        // product can flip a strict leash comparison at a stationary pointer.
        let scale = self
            .leash_reference
            .map_or(size, |reference| size / reference);
        self.leash * (scale * zoom)
    }
    pub fn parse(w: &V) -> Option<Self> {
        let v = w["motion"].get("follow")?;
        let trail = v.text("target") == "trail";
        Some(Self {
            trail,
            limit: match v.text("speedMode") {
                "limit" => true,
                "response" => false,
                _ => v.get("response").is_some(),
            },
            pointer: v["pointerYaw"].as_f64().map_or(0.94, f64::to_radians),
            rest_enabled: v.get("restAfterMs").is_some() || v.get("restYaw").is_some(),
            reverse_angle: v["reverseAngle"].as_f64().map_or(2.2, f64::to_radians),
            reverse_target: v.num("reverseTarget", -0.4),
            reverse_mid: v.num("reverseMid", -0.1),
            front: v.text("turnPath") != "shortest",
            response: v["response"].as_f64(),
            damping: v["damping"].as_f64(),
            drag: v.num("dragGain", 1.),
            leash: v["leash"].num("length", v.num("leash", 0.065)),
            leash_reference: v["leash"]["referenceSize"].as_f64(),
            leash_tol: v.num("leashTolerance", 1e-8),
            snap: v.num("snapDistance", 0.03),
            depth: v.num("depth", 0.62),
            projection: v.num("projection", 0.42),
            offset: v.num("offsetY", 0.),
            initial: v.num("initialYaw", 0.).to_radians(),
            rest: Yaw::parse(&v["restYaw"]),
            tolerance: v.num("restTolerance", 0.).to_radians(),
            rest_frame: v["restClock"] == "frame",
            radius_frame: v["lockRadiusClock"] == "frame",
            relax: v.num("restAfterMs", 350.),
            turn_limit: v.num("turnRate", if trail { 15. } else { f64::INFINITY }),
            turn_rate: v.num("turnResponse", if trail { 18. } else { 1000. / 75. }),
            move_at: v.num("moveAt", 0.03),
            lag_at: v.num("lagAt", 0.01),
        })
    }
}

#[derive(Clone, Copy, Default)]
pub(crate) struct Motion {
    pub follow: Option<Follow>,
    turn_rate: f64,
    push_rate: f64,
    push_limit: f64,
    pub stride_time: f64,
    pub mix_run: f64,
    pub mix_walk: f64,
    pub gaze: f64,
    wanted: f64,
    quiet: f64,
    marker: Option<Pt>,
    velocity: Pt,
    speed: f64,
    turning: f64,
    pub push: f64,
    pub walking: bool,
    pub fresh: bool,
    pub clock: f64,
    last_yaw: f64,
    detained: bool,
    guided: bool,
}
pub(crate) struct Target {
    pub pointer: Pt,
    pub position: Position,
    pub size: f64,
    pub viewport: Option<(f64, f64)>,
    pub dragging: bool,
    pub quiet_ms: f64,
    pub radius: Option<f64>,
}
impl Motion {
    pub fn new(w: &V) -> Self {
        let mut m = Self {
            follow: Follow::parse(w),
            turn_rate: w["motion"]["feedback"].num("turnResponse", 20.),
            push_rate: w["motion"]["feedback"].num("accelerationResponse", 9.),
            push_limit: w["motion"]["feedback"].num("accelerationLimit", 100.),
            stride_time: w["motion"]["transition"].num("strideMs", 80.),
            mix_run: w["motion"]["transition"].num("mixRun", 2.),
            mix_walk: w["motion"]["transition"].num("mixWalk", 1.25),
            ..Self::default()
        };
        m.clear();
        m
    }
    pub(crate) fn describe(&self, pos: Position, size: f64) -> V {
        use serde_json::json;
        let follow=self.follow.and_then(|f| {
            let Position::Follow{speed,distance,clearance}=pos else{return None};
            let reach=if f.trail {clearance.map_or(distance,|(r,p)|distance.max(r*size+p))} else {pos.gap(size)};
            Some(json!({"target":if f.trail{"trail"}else{"radius"},
                "speedMode":if f.limit{"limit"}else{"response"},
                "limitDIPPerSecond":f.limit.then_some(speed),"response":f.response.unwrap_or(speed/100.),
                "reachDIP":reach,"dragGain":f.drag,"damping":f.damping,
                "turnResponse":f.turn_rate,"turnRate":f.turn_limit,"initialYaw":f.initial.to_degrees(),
                "lockRadiusClock":if f.radius_frame{"frame"}else{"input"},
                "restClock":if f.rest_frame{"frame"}else{"input"},"pointerYaw":f.pointer.to_degrees(),"restYaw":f.rest.describe(),"restAfterMs":(f.trail||f.rest_enabled).then_some(f.relax),
                "restTolerance":f.tolerance.to_degrees(),"moveAt":f.move_at,"lagAt":f.lag_at,
                "leash":f.leash_reference.map_or_else(||json!(f.leash),|reference|json!({"length":f.leash,"referenceSize":reference})),
                "leashDIP":f.leash_dip(size,1.),"snapDistance":f.snap,"leashTolerance":f.leash_tol,"depth":f.depth,"projection":f.projection,"offsetY":f.offset,
                "turnPath":if f.front{"front"}else{"shortest"},"reverseAngle":f.reverse_angle.to_degrees(),
                "reverseTarget":f.reverse_target,"reverseMid":f.reverse_mid}))
        });
        json!({"follow":follow,"gapDIP":pos.gap(size),"feedback":{"turnResponse":self.turn_rate,
                "accelerationResponse":self.push_rate,"accelerationLimit":self.push_limit},
                "mixRun":self.mix_run,"mixWalk":self.mix_walk,"strideMs":self.stride_time})
    }
    pub fn radius_at_frame(&self) -> bool {
        self.follow.is_some_and(|f| f.radius_frame)
    }
    pub fn trail(&self) -> bool {
        self.follow.is_some_and(|f| f.trail)
    }
    pub fn clear(&mut self) {
        let yaw = self.follow.map_or(0., |f| f.initial);
        *self = Self {
            follow: self.follow,
            turn_rate: self.turn_rate,
            push_rate: self.push_rate,
            push_limit: self.push_limit,
            stride_time: self.stride_time,
            mix_run: self.mix_run,
            mix_walk: self.mix_walk,
            gaze: yaw,
            wanted: yaw,
            last_yaw: yaw,
            fresh: true,
            ..Self::default()
        };
    }
    pub fn stride_weight(&self, dt: f64) -> f64 {
        if self.stride_time == 0. {
            1.
        } else {
            ease(1. / self.stride_time, dt)
        }
    }
    pub fn turn_towards(&self, yaw: f64, direction: f64, dt_ms: f64, quiet_ms: f64) -> f64 {
        let mut goal = self.follow.map_or(0.94, |f| f.pointer) * direction;
        let mut speed = 1000. / 75.;
        let mut cap = f64::INFINITY;
        if let Some(f) = self.follow {
            speed = f.turn_rate;
            cap = if dt_ms == 0. {
                0.
            } else {
                dt_ms * 0.001 * f.turn_limit
            };
            if f.rest_enabled && quiet_ms > f.relax && direction != 0. {
                let rest = f.rest.angle(goal);
                if (goal - rest).abs() > f.tolerance {
                    goal = rest;
                }
            }
        }
        let result = yaw + ((goal - yaw) * ease(speed, dt_ms * 0.001)).clamp(-cap, cap);
        if (goal - result).abs() < 0.002 && (goal - yaw).abs() <= cap {
            goal
        } else {
            result
        }
    }
    pub fn stop(&mut self) {
        self.velocity = Pt::ZERO;
        self.walking = false;
        self.speed = 0.;
        self.push = 0.;
    }
    pub fn face(&mut self, angle: f64) {
        self.gaze = angle;
        self.wanted = self.gaze;
        self.last_yaw = self.gaze;
    }
    fn steer(&mut self, f: Follow, t: &Target, dt: f64) {
        // A sampled clock advances by the simulation interval (including on
        // the slower energy-saving timer). Reconstruct a uniform cadence when
        // timestamps differ only by representation noise.
        let resting = if f.rest_frame {
            let step = interval(dt);
            if self.marker.is_some() && t.quiet_ms < dt * 1000. - 1e-6 {
                self.quiet = 0.
            } else {
                self.quiet += step;
            }
            self.quiet > f.relax / 1000.
        } else {
            t.quiet_ms > f.relax + 1e-6
        };
        let v = t.pointer - self.marker.unwrap_or(t.pointer);
        let (size, zoom) = t.viewport.unwrap_or((t.size, 1.));
        let reach = f.leash_dip(size, zoom);
        // Avoid scale-dependent rest jitter at the boundary of the trail.
        if v.length() > reach + f.leash_tol {
            self.guided = true;
            self.marker = Some(t.pointer - v / v.length() * reach);
            self.wanted = v.x.atan2(v.y / f.depth);
        } else {
            self.marker.get_or_insert(t.pointer);
            if resting
                && !t.dragging
                && !self.detained
                && t.radius.is_none()
                && (!self.guided || (self.wanted - f.rest.angle(self.wanted)).abs() > f.tolerance)
            {
                self.wanted = f.rest.angle(self.wanted);
            }
        }
        self.detained = t.radius.is_some();
        if self.detained {
            return;
        }
        let mut delta = wrap(self.wanted - self.gaze);
        // On a large reversal prefer going past the front, except for a
        // destination clearly pointing away from the viewer.
        if f.front
            && delta.abs() > f.reverse_angle
            && self.wanted.cos() > f.reverse_target
            && (self.gaze + delta * 0.5).cos() < f.reverse_mid
        {
            delta -= TAU.copysign(delta);
        }
        let cap = dt * f.turn_limit;
        self.gaze = wrap(self.gaze + (delta * ease(f.turn_rate, dt)).clamp(-cap, cap));
    }
    pub fn travel(&mut self, center: Pt, t: Target, dt: f64) -> Pt {
        let Some(f) = self.follow else {
            return Pt::ZERO;
        };
        let Position::Follow {
            speed,
            distance,
            clearance,
        } = t.position
        else {
            return Pt::ZERO;
        };
        let to = t.pointer - center;
        let mut error = if f.trail {
            self.steer(f, &t, dt);
            let reach = clearance.map_or(distance, |(r, p)| distance.max(r * t.size + p));
            to - Pt::new(
                self.gaze.sin() * reach,
                self.gaze.cos() * reach * f.projection + f.offset,
            )
        } else {
            to.normalize_or_zero() * (to.length() - t.position.gap(t.size)).max(0.)
        };
        if let Some(radius) = t.radius {
            error = error.normalize_or_zero() * (error.length() - radius).max(0.);
        }
        let len = error.length();
        if dt <= 0. {
            return Pt::ZERO;
        }
        // Legacy works derive a response at 100 DIP, and only cap an explicit
        // response. speedMode can choose either interpretation independently.
        let rate = f.response.unwrap_or(speed / 100.) * if t.dragging { f.drag } else { 1. };
        let (mut step, mut velocity) = match f.damping {
            Some(z) => spring(error, self.velocity, rate, z, dt),
            None => (error * ease(rate, dt), Pt::ZERO),
        };
        if f.limit {
            step = step.clamp_length_max(speed * dt);
            velocity = velocity.clamp_length_max(speed);
        }
        // Entering a radius must not push a character away from a click.
        // A leash with no slack is free to overshoot.
        if !f.trail || t.radius.is_some() {
            if (len < f.snap && (!f.limit || len <= speed * dt)) || step.dot(error) >= len * len {
                step = error;
                velocity = Pt::ZERO;
            } else if step.dot(error) < 0. && len < speed * dt {
                step = Pt::ZERO;
                velocity = Pt::ZERO;
            }
        }
        self.velocity = velocity;
        self.walking = step.length() > f.move_at * t.size * dt || len > f.lag_at * t.size;
        step
    }
    pub fn feedback(
        &mut self,
        dt: f64,
        yaw: f64,
        speed: f64,
        look: Pt,
        phase: f64,
        view: Camera,
    ) -> Feedback {
        if dt > 0. {
            let delta = (speed - self.speed) * ease(self.push_rate, dt);
            self.speed += delta;
            self.push = (delta / dt).clamp(-self.push_limit, self.push_limit);
            self.turning +=
                (wrap(yaw - self.last_yaw) / dt - self.turning) * ease(self.turn_rate, dt);
            self.clock += dt;
        }
        self.last_yaw = yaw;
        Feedback {
            turn: self.turning,
            volume: 0.,
            acceleration: self.push,
            speed,
            look,
            phase,
            time: self.clock,
            reset: std::mem::take(&mut self.fresh),
            view,
        }
    }
}

/// Completed strokes are sampled on the animation clock, not per OS packet.
/// A pre-reversal speed is less sensitive to the pause at a turning point.
pub(crate) struct Shake {
    cfg: V,
    previous: Option<f64>,
    start: f64,
    travel: f64,
    strokes: VecDeque<(f64, f64)>,
    elapsed: f64,
    next: f64,
}
impl Shake {
    pub fn new(w: &V) -> Self {
        Self {
            cfg: w["recognition"]["shake"].clone(),
            previous: None,
            start: 0.,
            travel: 0.,
            strokes: VecDeque::new(),
            elapsed: 0.,
            next: f64::NEG_INFINITY,
        }
    }
    pub fn clear(&mut self) {
        self.previous = None;
        self.travel = 0.;
        self.strokes.clear();
        self.elapsed = 0.;
        self.next = f64::NEG_INFINITY;
    }
    pub fn sample(&mut self, now: f64, p: Pt, dt: f64, held: bool) -> u64 {
        let c = &self.cfg;
        let frame = c["clock"] == "frame";
        let (now, dt) = if frame {
            let step = interval(dt * 0.001);
            self.elapsed += step;
            self.next -= step;
            (self.elapsed * 1000., step * 1000.)
        } else {
            (now, dt)
        };
        let pos = if c.text("axis") == "y" { p.y } else { p.x };
        let dx = pos - self.previous.replace(pos).unwrap_or(pos);
        if self.travel * dx < 0. {
            let ms = now - self.start;
            if self.travel.abs() > c.num("distance", 14.) && ms < c.num("strokeMs", 600.) {
                if self.strokes.len() >= 128 {
                    self.strokes.pop_front();
                }
                self.strokes
                    .push_back((now, 1000. * self.travel.abs() / ms.max(10.)));
            }
            self.travel = 0.;
        }
        if self.travel == 0. {
            self.start = now - dt;
        }
        self.travel += dx;
        let cutoff = now - c.num("withinMs", 1300.);
        while self.strokes.front().is_some_and(|s| s.0 < cutoff) {
            self.strokes.pop_front();
        }
        let cooling = if frame {
            self.next > 0.
        } else {
            now < self.next
        };
        if held || cooling || self.strokes.len() < c.num("count", 5.) as usize {
            return 0;
        }
        let mean = self.strokes.iter().map(|x| x.1).sum::<f64>() / self.strokes.len() as f64;
        let cooldown = c.num("cooldownMs", 3000.);
        self.next = if frame {
            cooldown / 1000.
        } else {
            now + cooldown
        };
        self.strokes.clear();
        if mean > c.num("fastSpeed", 1100.) {
            STRONG
        } else {
            GENTLE
        }
    }
}

#[derive(Default, Clone, Copy, PartialEq)]
pub(crate) enum Clock {
    #[default]
    Clip,
    Time,
    Stride,
    Wheel,
    Step,
    Frame,
}

#[derive(Clone, Copy, Default)]
pub(crate) struct ClipMotion {
    pub clock: Clock,
    pub hold: Option<f64>,
    pub loop_from: f64,
    pub lock: Option<f64>,
    pub yaw: Option<Yaw>,
    wheel_base: f64,
    wheel_gain: f64,
    wheel_limit: f64,
}
impl ClipMotion {
    pub(crate) fn validate(v: &V, name: &str, duration: f64) -> crate::Result<()> {
        for (field, reason) in [
            ("holdAtMs", "按住时间点"),
            ("loopFromMs", "循环起点"),
            ("reenterMs", "重入时间点"),
        ] {
            if v.num(field, 0.) >= duration {
                return Err(format!(
                    "/motion/clips/{}/{field} · {reason}应在片段结束前",
                    crate::manifest::pointer(name)
                ));
            }
        }
        if v["holdAtMs"]
            .as_f64()
            .is_some_and(|t| v.num("reenterMs", 0.) > t)
        {
            return Err(format!(
                "/motion/clips/{}/reenterMs · 不能晚于按住时间点",
                crate::manifest::pointer(name)
            ));
        }
        Ok(())
    }
    pub fn parse(v: &V) -> Self {
        Self {
            clock: match v.text("clock") {
                "time" => Clock::Time,
                "step" => Clock::Step,
                "frame" => Clock::Frame,
                "stride" => Clock::Stride,
                "wheel" => Clock::Wheel,
                _ => Clock::Clip,
            },
            hold: v["holdAtMs"].as_f64(),
            loop_from: v.num("loopFromMs", 0.),
            lock: v["lockRadius"].as_f64(),
            yaw: v.get("entryYaw").map(Yaw::parse),
            wheel_base: v.num("wheelBase", 4.),
            wheel_gain: v.num("wheelGain", 1.),
            wheel_limit: v.num("wheelLimit", 16.),
        }
    }
    pub fn wheel(&self, input: f64) -> f64 {
        let speed = (self.wheel_base + self.wheel_gain.abs() * input.abs()).min(self.wheel_limit);
        speed * (input * self.wheel_gain).signum() / TAU
    }
}

/// Optional shared gait clock. It also advances while another action covers
/// the feet, so switching between locomotion, gestures and dragging never
/// resets the supporting foot.
#[derive(Clone, Copy)]
pub(crate) struct Cadence {
    pub rule: usize,
    pub running: bool,
    pub phase: f64,
    pub hz: f64,
    range: [f64; 4],
    limits: Option<[f64; 2]>,
}
impl Cadence {
    pub fn new(w: &V, program: &Program, durations: &[f64]) -> Option<Self> {
        let g = w["motion"].get("gait")?;
        let rule = program.rules.iter().position(|r| r.id == g.text("rule"))?;
        let r = &program.rules[rule];
        Some(Self {
            rule,
            limits: if g["useRateLimits"] == true {
                Some([
                    1000. / durations[r.stride?.walk?],
                    1000. / durations[r.clip?],
                ])
            } else {
                None
            },
            running: false,
            phase: 0.,
            hz: 0.,
            range: ["minHz", "maxHz", "runMinHz", "runMaxHz"].map(|k| g.num(k, 1.)),
        })
    }
    pub fn advance(&mut self, stride: Stride, playing: bool, speed: f64, dt: f64) {
        self.running = playing
            && speed
                > if self.running {
                    stride.walk_at
                } else {
                    stride.run_at
                };
        let (length, i) = if self.running {
            (stride.length, 2)
        } else {
            (stride.step, 0)
        };
        self.hz = (speed / length).clamp(self.range[i], self.range[i + 1]);
        if let Some(cycles) = self.limits {
            let hz = cycles[i / 2];
            self.hz = self.hz.clamp(stride.min * hz, stride.max * hz);
        }
        self.phase = (self.phase + dt * self.hz).fract();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn unit_step_is_independent_of_frame_rate() {
        // Independent RK4 samples at 100 ms, w = 18 rad/s. Include
        // both sides of the critical limit and an overdamped case.
        let samples = [
            (0.35, 0.863628914923, 10.1659402308),
            (0.8, 0.609715511845, 6.26880859279),
            (0.99999, 0.537166326429, 5.35572253908),
            (1., 0.537163113, 5.35568397785),
            (1.00001, 0.537159899608, 5.35564541723),
            (2.25, 0.306146718706, 2.92599659076),
        ];
        for (z, x, v) in samples {
            for hz in [30, 60, 120] {
                let goal = Pt::new(1., -0.3);
                let (mut pos, mut speed) = (Pt::ZERO, Pt::ZERO);
                for _ in 0..hz / 10 {
                    let (delta, next) = spring(goal - pos, speed, 18., z, 1. / f64::from(hz));
                    pos += delta;
                    speed = next;
                }
                assert!(pos.distance(goal * x) < 1e-8 && speed.distance(goal * v) < 1e-8);
            }
        }
    }
    fn target(pointer: Pt) -> Target {
        Target {
            pointer,
            position: Position::Follow {
                speed: 100.,
                distance: 12.,
                clearance: None,
            },
            size: 120.,
            viewport: None,
            dragging: false,
            quiet_ms: 0.,
            radius: None,
        }
    }
    #[test]
    fn no_overshoot_on_click_or_at_small_dt() {
        let mut m = Motion::new(&json!({"motion":{"follow":{"response":32,"damping":0.41}}}));
        let mut x = Pt::ZERO;
        for _ in 0..180 {
            let step = m.travel(x, target(Pt::new(132., 0.)), 1. / 60.);
            assert!(step.length() <= 100. / 60. + 1e-9);
            x += step;
            assert!(x.x <= 120. + 1e-9);
        }
        assert_eq!(x, Pt::new(120., 0.));
        assert_eq!(m.travel(x, target(x), 0.01), Pt::ZERO);
        assert!(
            m.travel(x, target(x + Pt::new(12.02, 0.)), 0.00001)
                .length()
                <= 0.001
        );
    }
    #[test]
    fn trail_is_translation_invariant_and_resets_cleanly() {
        let w = json!({"motion":{"follow":{"target":"trail","leash":0.1,"initialYaw":30,"restYaw":35,"turnRate":8}}});
        let mut a = Motion::new(&w);
        let mut b = Motion::new(&w);
        let offset = Pt::new(773.5, -400.);
        let mut center = Pt::ZERO;
        for frame in 0..480 {
            let t = f64::from(frame.min(180)) / 60.;
            let p = Pt::new(51. * (4. * t).sin(), 77. * (2. * t).cos());
            let mut ta = target(p);
            ta.quiet_ms = f64::from((frame - 180).max(0)) * 1000. / 60.;
            let tb = Target {
                pointer: p + offset,
                ..ta
            };
            let before = a.gaze;
            let first = a.travel(center, ta, 1. / 60.);
            let second = b.travel(center + offset, tb, 1. / 60.);
            assert!(first.distance(second) < 1e-9);
            assert!(wrap(a.gaze - before).abs() <= 8. / 60. + 1e-9);
            center += first;
        }
        assert!((a.gaze.abs().to_degrees() - 35.).abs() < 1e-6);
        a.clear();
        assert!(a.fresh && a.marker.is_none() && a.velocity == Pt::ZERO);
        assert!((a.gaze.to_degrees() - 30.).abs() < 1e-8);
    }
    #[test]
    fn shake_axis_cooldown_and_intensity() {
        let w = json!({"recognition":{"shake":{"axis":"y","count":3,"distance":10,"fastSpeed":500,"withinMs":420,"cooldownMs":600}}});
        let mut shake = Shake::new(&w);
        for (i, n) in [0., 60., 0., 60., 0.].iter().copied().enumerate() {
            assert_eq!(shake.sample(i as f64 * 40., Pt::new(n, 0.), 40., false), 0);
        }
        for (i, n) in [15., 0., 15., 0.].iter().copied().enumerate() {
            let events = shake.sample(200. + i as f64 * 60., Pt::new(0., n), 60., false);
            assert_eq!(events, if i == 3 { GENTLE } else { 0 });
        }
        for (i, n) in [60., 0., 60., 0.].iter().copied().enumerate() {
            assert_eq!(
                shake.sample(440. + i as f64 * 40., Pt::new(0., n), 40., false),
                0
            );
        }
        shake.clear();
        for (i, n) in [0., 70., 0., 70., 0.].iter().copied().enumerate() {
            let events = shake.sample(1200. + i as f64 * 40., Pt::new(0., n), 40., false);
            assert_eq!(events, if i == 4 { STRONG } else { 0 });
        }
    }
}
