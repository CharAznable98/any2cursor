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

#[derive(Clone, Copy)]
pub(crate) struct Follow {
    pub trail: bool,
    response: Option<f64>,
    damping: Option<f64>,
    drag: f64,
    leash: f64,
    depth: f64,
    projection: f64,
    offset: f64,
    initial: f64,
    rest: f64,
    tolerance: f64,
    relax: f64,
    turn_limit: f64,
    turn_rate: f64,
    move_at: f64,
    lag_at: f64,
}
impl Follow {
    pub fn parse(w: &V) -> Option<Self> {
        let v = w["motion"].get("follow")?;
        Some(Self {
            trail: v.text("target") == "trail",
            response: v["response"].as_f64(),
            damping: v["damping"].as_f64(),
            drag: v.num("dragGain", 1.),
            leash: v.num("leash", 0.065),
            depth: v.num("depth", 0.62),
            projection: v.num("projection", 0.42),
            offset: v.num("offsetY", 0.),
            initial: v.num("initialYaw", 0.).to_radians(),
            rest: v.num("restYaw", 0.).to_radians(),
            tolerance: v.num("restTolerance", 0.).to_radians(),
            relax: v.num("restAfterMs", 350.),
            turn_limit: v.num("turnRate", 15.),
            turn_rate: v.num("turnResponse", 18.),
            move_at: v.num("moveAt", 0.03),
            lag_at: v.num("lagAt", 0.01),
        })
    }
}

#[derive(Clone, Copy, Default)]
pub(crate) struct Motion {
    pub follow: Option<Follow>,
    pub gaze: f64,
    wanted: f64,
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
    pub dragging: bool,
    pub quiet_ms: f64,
    pub radius: Option<f64>,
}
impl Motion {
    pub fn new(w: &V) -> Self {
        let mut m = Self {
            follow: Follow::parse(w),
            ..Self::default()
        };
        m.clear();
        m
    }
    pub fn trail(&self) -> bool {
        self.follow.is_some_and(|f| f.trail)
    }
    pub fn clear(&mut self) {
        let yaw = self.follow.filter(|f| f.trail).map_or(0., |f| f.initial);
        *self = Self {
            follow: self.follow,
            gaze: yaw,
            wanted: yaw,
            last_yaw: yaw,
            fresh: true,
            ..Self::default()
        };
    }
    pub fn stop(&mut self) {
        self.velocity = Pt::ZERO;
        self.walking = false;
        self.speed = 0.;
        self.push = 0.;
    }
    pub fn face(&mut self, angle: f64) {
        self.gaze = angle.copysign(self.gaze);
        self.wanted = self.gaze;
        self.last_yaw = self.gaze;
    }
    fn steer(&mut self, f: Follow, t: &Target, dt: f64) {
        let v = t.pointer - self.marker.unwrap_or(t.pointer);
        let reach = f.leash * t.size;
        // Avoid scale-dependent rest jitter at the boundary of the trail.
        if v.length() > reach + 1e-8 {
            self.guided = true;
            self.marker = Some(t.pointer - v.normalize_or_zero() * reach);
            self.wanted = v.x.atan2(v.y / f.depth);
        } else {
            self.marker.get_or_insert(t.pointer);
            if t.quiet_ms > f.relax + 1e-6
                && !t.dragging
                && !self.detained
                && t.radius.is_none()
                && (!self.guided || (self.wanted.abs() - f.rest).abs() > f.tolerance)
            {
                self.wanted = f.rest.copysign(self.wanted);
            }
        }
        self.detained = t.radius.is_some();
        if self.detained {
            return;
        }
        let mut delta = wrap(self.wanted - self.gaze);
        // On a large reversal prefer going past the front, except for a
        // destination clearly pointing away from the viewer.
        if delta.abs() > 2.2 && self.wanted.cos() > -0.4 && (self.gaze + delta * 0.5).cos() < -0.1 {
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
        // Without a response override the speed control describes the
        // approach speed at a 100 DIP error. With it, speed is a hard cap.
        let rate = f.response.unwrap_or(speed / 100.) * if t.dragging { f.drag } else { 1. };
        let (mut step, mut velocity) = match f.damping {
            Some(z) => spring(error, self.velocity, rate, z, dt),
            None => (error * ease(rate, dt), Pt::ZERO),
        };
        if f.response.is_some() {
            step = step.clamp_length_max(speed * dt);
            velocity = velocity.clamp_length_max(speed);
        }
        // Entering a radius must not push a character away from a click.
        // A leash with no slack is free to overshoot.
        if !f.trail || t.radius.is_some() {
            if (len < 0.03 && (f.response.is_none() || len <= speed * dt))
                || step.dot(error) >= len * len
            {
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
            let delta = (speed - self.speed) * ease(9., dt);
            self.speed += delta;
            self.push = (delta / dt).clamp(-100., 100.);
            self.turning += (wrap(yaw - self.last_yaw) / dt - self.turning) * ease(20., dt);
            self.clock += dt;
        }
        self.last_yaw = yaw;
        Feedback {
            turn: self.turning,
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
            next: f64::NEG_INFINITY,
        }
    }
    pub fn clear(&mut self) {
        self.previous = None;
        self.travel = 0.;
        self.strokes.clear();
        self.next = f64::NEG_INFINITY;
    }
    pub fn sample(&mut self, now: f64, p: Pt, dt: f64, held: bool) -> u64 {
        let c = &self.cfg;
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
        if held || now < self.next || self.strokes.len() < c.num("count", 5.) as usize {
            return 0;
        }
        let mean = self.strokes.iter().map(|x| x.1).sum::<f64>() / self.strokes.len() as f64;
        self.next = now + c.num("cooldownMs", 3000.);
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
}

#[derive(Clone, Copy, Default)]
pub(crate) struct ClipMotion {
    pub clock: Clock,
    pub hold: Option<f64>,
    pub lock: Option<f64>,
    pub yaw: Option<f64>,
    wheel_base: f64,
    wheel_gain: f64,
    wheel_limit: f64,
}
impl ClipMotion {
    pub fn parse(v: &V) -> Self {
        Self {
            clock: match v.text("clock") {
                "time" => Clock::Time,
                "step" => Clock::Step,
                "stride" => Clock::Stride,
                "wheel" => Clock::Wheel,
                _ => Clock::Clip,
            },
            hold: v["holdAtMs"].as_f64(),
            lock: v["lockRadius"].as_f64(),
            yaw: v["entryYaw"].as_f64().map(f64::to_radians),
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
}
impl Cadence {
    pub fn new(w: &V, program: &Program) -> Option<Self> {
        let g = w["motion"].get("gait")?;
        Some(Self {
            rule: program.rules.iter().position(|r| r.id == g.text("rule"))?,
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
