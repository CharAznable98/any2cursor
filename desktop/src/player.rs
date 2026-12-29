//! A display-local player. All physics is in DIP; all clocks are milliseconds.
//! The host supplies input samples before asking for the next visible pose.
use crate::{motion::*, rules::*, Fields, Result};
use glam::DVec2 as Pt;
use serde_json::Value;
use std::collections::VecDeque;
// Longer gaps are resumptions, not continuous frames of motion.
const MAX_STEP_MS: f64 = 200.;
const NEVER: f64 = f64::NEG_INFINITY;
const EPS: f64 = 1e-6;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Position {
    Attach,
    Fixed(Pt),
    Follow {
        speed: f64,
        distance: f64,
        clearance: Option<(f64, f64)>,
    },
}
impl Position {
    pub fn from_work(w: &Value) -> Self {
        let p = &w["position"];
        match p.text("mode") {
            "attach" => Self::Attach,
            "fixed" => Self::Fixed(Pt::new(p.num("x", 0.5), p.num("y", 0.5))),
            _ => Self::Follow {
                speed: p.num("speed", 480.),
                distance: p.num("distance", 80.),
                clearance: p
                    .get("clearance")
                    .map(|c| (c.num("ratio", 0.), c.num("margin", 0.))),
            },
        }
    }
    pub fn gap(self, size: f64) -> f64 {
        match self {
            Self::Follow {
                distance,
                clearance,
                ..
            } => clearance.map_or(distance, |(ratio, pad)| {
                distance.max((ratio * size + pad).ceil())
            }),
            _ => 0.,
        }
    }
    pub fn initial(self, area: Pt, p: Pt, size: f64) -> Pt {
        match self {
            Self::Fixed(offset) => offset * area,
            Self::Attach => p,
            Self::Follow { .. } => {
                let d = self.gap(size) * if p.x > area.x / 2. { -1. } else { 1. };
                let half = (area * 0.5).min(Pt::splat(size / 2.));
                (p + Pt::new(d, 0.)).clamp(half, area - half)
            }
        }
    }
    pub fn follows(self) -> bool {
        matches!(self, Self::Follow { .. })
    }
}
#[derive(Clone, Copy, Debug, Default)]
pub struct Track {
    pub rule: usize,
    pub clip: usize,
    pub started: f64,
    pub looping: bool,
    pub elapsed: f64,
    pub rate: f64,
    pub partner: Option<(usize, f64)>,
    pub phase: Option<f64>,
    pub mirror: bool,
    pub face: Facing,
    pub offset: f64,
}
impl Track {
    pub fn manual(clip: usize, started: f64, looping: bool) -> Self {
        Self {
            clip,
            started,
            looping,
            rate: 1.,
            ..Self::default()
        }
    }
}
#[derive(Clone, Copy, Default, Debug)]
pub struct Pose {
    pub base: Track,
    pub overlay: Option<Track>,
    pub layers: [Option<Track>; 4],
    pub yaw: f64,
    pub motion: Feedback,
}
impl Pose {
    pub fn top(self) -> Track {
        // Independent local layers never own the body facing or mirror.
        self.overlay.unwrap_or(self.base)
    }
}
const DOWN: [u64; 3] = [LD, RD, MD];
const UP: [u64; 3] = [LU, RU, MU];
const CLICKS: [u64; 3] = [CLICK, RIGHT_CLICK, MIDDLE_CLICK];
const DOUBLES: [u64; 3] = [DOUBLE, RIGHT_DOUBLE, MIDDLE_DOUBLE];
const LONGS: [u64; 3] = [LONG, RIGHT_LONG, MIDDLE_LONG];
#[derive(Clone, Debug)]
pub struct Hit {
    pub at: f64,
    pub button: u8,
    pub point: Pt,
    pub delta: Pt,
    pub size: f64,
    pub anchors: Vec<Pt>,
}
struct Pending {
    at: f64,
    hit: Hit,
}
struct Press {
    hit: Hit,
    at: f64,
    drag: bool,
    long: bool,
}
#[derive(Clone, Copy)]
struct Gait {
    rule: usize,
    running: bool,
    speed: f64,
    cycles: f64,
}
#[derive(Clone, Copy)]
struct Active {
    fresh: bool,
    play: Track,
    end: f64,
    button: u8,
    owner: u8,
    phase: Option<f32>,
}
impl Active {
    fn elapsed(self, now: f64, length: f64) -> f64 {
        self.phase.map_or_else(
            || (now + length - self.end).max(0.),
            |s| f64::from(s) * 1000.,
        )
    }
    /// Frame clocks integrate one single-precision step per simulation tick.
    /// Keep the rendered marker pinned, including on the contact frame.
    fn sample(&mut self, seconds: f32, length: f64, marker: Option<f64>) -> Option<f64> {
        let phase = self.phase.as_mut()?;
        let limit = (length / 1000.) as f32;
        let hold = marker.map(|ms| (ms / 1000.) as f32);
        if let Some(stop) = hold.filter(|value| *phase > *value) {
            *phase = stop;
        } else {
            *phase = (*phase + seconds).min(limit);
        }
        if let Some(stop) = hold.filter(|value| *phase >= *value) {
            if *phase >= limit {
                *phase = stop;
            }
            return marker;
        }
        Some(f64::from(*phase) * 1000.)
    }
}
#[derive(Clone, Copy)]
struct Policy {
    interrupt: Interrupt,
    layer: bool,
    hold_button: u8,
    reenter: f64,
    interrupt_distance: Option<f64>,
    motion: ClipMotion,
}
/// Optional, bounded records for external replay. Rule bits refer to the
/// compiled order, including fully expanded presets. No host input is logged.
#[derive(Debug)]
pub struct Evaluation {
    pub at: f64,
    pub events: u64,
    pub matched: u128,
    pub candidates: u128,
    pub selected: u128,
    pub blocked: u128,
    pub entered: u128,
    pub cooling: u128,
    pub held: u8,
    pub hit: Option<Hit>,
    pub before: String,
    pub after: String,
    pub finished: Option<usize>,
    pub metrics: [f64; METRICS.len()],
}
pub struct Player {
    pub trace: Option<Vec<Evaluation>>,
    pub pos: Position,
    pub size: f64,
    viewport: Option<(f64, f64)>,
    pub center: Pt,
    pub yaw: f64,
    pub program: Program,
    pub state: String,
    pub metrics: [f64; METRICS.len()],
    pub anchors: Vec<Pt>,
    pub seed: u32,
    pub busy: bool,
    busy_until: f64,
    busy_timeout: f64,
    busy_release: f64,
    volume_threshold: f64,
    pub prop: Option<crate::prop::Reading>,
    pub system_volume: f64,
    epoch: f64,
    last_key: f64,
    finished: Option<usize>,
    click_hit: Option<Hit>,
    drag_button: usize,
    drag_cancel: f64,
    drag_always: bool,
    drag_above: bool,
    drag_frame: bool,
    double_distance: f64,
    immediate: bool,
    idle_distance: f64,
    inactive_block: u8,
    // Elapsed idle and quiet seconds at the previous frame, if sampled.
    idle_frame: Option<[f64; 2]>,
    idle_reset: u64,
    wheel_combined: bool,
    frame_priority: bool,
    scroll_frame: bool,
    both: bool,
    at_press: bool,
    wheel_x: bool,
    wheel_both: bool,
    pub steps: bool,
    blocked_shake: u8,
    lanes: [Option<Active>; 4],
    pub log: VecDeque<(f64, usize)>,
    pub durations: Vec<f64>,
    original: Program,
    policies: Vec<Policy>,
    init: String,
    stop_after: f64,
    inactive: f64,
    double: f64,
    long: f64,
    drag_at: f64,
    wheel_gap: f64,
    chase_gap: f64,
    now: f64,
    frame_at: f64,
    state_at: f64,
    last_input: f64,
    last_move: f64,
    last_wheel: f64,
    wheel: u64,
    move_at: f64,
    last_step: f64,
    follow_at: Option<f64>,
    chasing: bool,
    moving: bool,
    sleeping: bool,
    free: bool,
    point: Option<Pt>,
    same_screen: bool,
    prior: Option<Pt>,
    delta: Pt,
    velocity: Pt,
    speed: f64,
    accel: f64,
    heading: f64,
    turn: f64,
    held: u8,
    button_at: [f64; 3],
    press: [Option<Press>; 3],
    pending: [Option<Pending>; 3],
    next_due: f64,
    active: Option<Active>,
    base_id: Option<usize>,
    base: Option<Track>,
    actor_speed: f64,
    smooth_speed: f64,
    chase_travel: f64,
    step: f64,
    phase_at: f64,
    gait: Option<Gait>,
    motion: Motion,
    camera: Camera,
    cadence: Option<Cadence>,
    shake: Option<Shake>,
    last_scroll: f64,
    scroll_delta: f64,
    scroll_phase: f64,
    last_top: Option<(usize, f64)>,
    frame_radius: Option<(f64, f64)>,
}
impl Player {
    pub fn new(
        w: &Value,
        names: &[String],
        durations: &[f64],
        size: f64,
        origin: Pt,
        at: f64,
    ) -> Result<Self> {
        if durations.len() != names.len()
            || durations.iter().any(|d| !(*d > 0. && *d <= 30000.))
            || !(size > 0. && size.is_finite())
            || !at.is_finite()
            || !origin.is_finite()
        {
            return Err("播放器参数无效".into());
        }
        let program = Program::compile(w, names)?;
        let cadence = Cadence::new(w, &program, durations);
        let shake = (program.needs & (GENTLE | STRONG) != 0).then(|| Shake::new(w));
        let policies = names
            .iter()
            .enumerate()
            .map(|(i, k)| {
                let o = &w["clipOptions"][k];
                let clip = &w["motion"]["clips"][k];
                ClipMotion::validate(clip, k, durations[i])?;
                let motion = ClipMotion::parse(clip);
                Ok(Policy {
                    motion,
                    hold_button: match clip.text("holdButton") {
                        "any" => 7,
                        "left" => 1,
                        "right" => 2,
                        "middle" => 4,
                        _ => 0,
                    },
                    interrupt_distance: o["interruptDistance"].as_f64(),
                    reenter: clip.num("reenterMs", 0.),
                    layer: o.get("bones").is_some() || o.get("nodes").is_some(),
                    interrupt: match o.text("interrupt") {
                        "input" => Interrupt::Input,
                        "move" => Interrupt::Move,
                        "chase" => Interrupt::Chase,
                        _ => Interrupt::Never,
                    },
                })
            })
            .collect::<Result<Vec<_>>>()?;
        let rec = &w["recognition"];
        let dynamics = Motion::new(w);
        let init = w["initialState"].as_str().unwrap_or("默认").to_owned();
        let mask = |v: &Value, default| {
            v.as_array().map_or(default, |items| {
                items.iter().fold(0, |m, item| {
                    m | button(item.as_str().unwrap_or("")).unwrap_or(0)
                })
            })
        };
        Ok(Self {
            pos: Position::from_work(w),
            viewport: None,
            size,
            center: origin,
            yaw: dynamics.gaze,
            anchors: vec![Pt::NAN; program.anchors.len()],
            seed: crate::schedule::seed(),
            trace: None,
            prop: None,
            busy: false,
            system_volume: f64::NAN,
            epoch: at,
            last_key: at,
            finished: None,
            click_hit: None,
            drag_button: match rec.text("dragButton") {
                "right" => 1,
                "middle" => 2,
                _ => 0,
            },
            drag_cancel: rec.num("dragCancelPriority", BUTTON_PRIORITY),
            drag_always: rec["dragMode"] == "always",
            drag_above: rec["dragThreshold"] == "above",
            drag_frame: rec["dragClock"] == "frame",
            double_distance: rec.num("doubleClickDistance", rec.num("dragDistance", 6.)),
            immediate: rec["singleClick"] == "immediate",
            idle_distance: rec.num("idleDistance", 0.),
            idle_reset: rec["idleResetOn"].as_array().map_or(u64::MAX, |items| {
                items.iter().fold(0, |mask, v| {
                    mask | match v.as_str() {
                        Some("motion") => MOTION,
                        Some("press") => LD | RD | MD,
                        Some("release") => LU | RU | MU,
                        Some("wheel") => WHEEL | HORIZONTAL,
                        _ => 0,
                    }
                })
            }),
            wheel_combined: rec["wheelMode"] == "both",
            frame_priority: rec["entryPriorityUntil"] == "frame",
            scroll_frame: false,
            both: rec["releaseMode"] == "both",
            at_press: rec["clickPosition"] == "press",
            wheel_x: rec["wheelAxis"] == "x",
            wheel_both: rec["wheelAxis"] == "both",
            busy_until: NEVER,
            busy_timeout: rec.num("busyTimeoutMs", 12000.),
            busy_release: rec.num("busyReleaseMs", 800.),
            volume_threshold: rec.num("volumeThreshold", 0.004),
            steps: rec["wheelUnits"] == "steps",
            blocked_shake: mask(&rec["shake"]["blockedBy"], 1),
            inactive_block: mask(&rec["inactiveBlockedBy"], 7),
            idle_frame: (rec["idleClock"] == "frame").then_some([0.; 2]),
            lanes: [None; 4],
            original: program.clone(),
            program,
            policies,
            init: init.clone(),
            state: init,
            stop_after: rec.num("stopAfterMs", 120.),
            inactive: rec.num("inactiveAfterMs", 6500.),
            double: rec.num("doubleClickMs", 300.),
            long: rec.num("longPressMs", 500.),
            drag_at: rec.num("dragDistance", 6.),
            wheel_gap: rec.num("wheelGapMs", 150.),
            chase_gap: rec.num("chaseGapMs", 0.),
            now: at,
            frame_at: at,
            state_at: at,
            last_input: at,
            last_move: NEVER,
            last_wheel: NEVER,
            wheel: 0,
            move_at: at,
            last_step: NEVER,
            follow_at: None,
            chasing: false,
            moving: false,
            sleeping: false,
            free: false,
            point: None,
            same_screen: true,
            prior: None,
            delta: Pt::ZERO,
            velocity: Pt::ZERO,
            speed: 0.,
            accel: 0.,
            heading: f64::NAN,
            turn: f64::NAN,
            held: 0,
            button_at: [0.; 3],
            press: [None, None, None],
            pending: [None, None, None],
            next_due: f64::INFINITY,
            active: None,
            base_id: None,
            base: None,
            actor_speed: 0.,
            smooth_speed: 0.,
            chase_travel: 0.,
            step: 0.,
            phase_at: at,
            gait: None,
            motion: dynamics,
            cadence,
            camera: Camera::parse(w),
            shake,
            last_scroll: NEVER,
            scroll_delta: 0.,
            scroll_phase: 0.,
            last_top: None,
            frame_radius: None,
            metrics: [f64::NAN; METRICS.len()],
            log: VecDeque::new(),
            durations: durations.to_vec(),
        })
    }
    /// Report the actual parsed values. CLI consumers never have to guess
    /// speed units or recreate the defaults for historical work packages.
    pub fn effective(&self) -> Value {
        let buttons = ["left", "right", "middle"];
        let blocked = |mask: u8| {
            buttons
                .iter()
                .enumerate()
                .filter_map(|(i, b)| (mask & (1 << i) != 0).then_some(b))
                .collect::<Vec<_>>()
        };
        serde_json::json!({
            "sizeDIP":self.size,"initialState":self.init,"motion":self.motion.describe(self.pos,self.size),
            "recognition":{
                "stopAfterMs":self.stop_after,"inactiveAfterMs":self.inactive,
                "idleResetOn":([(MOTION,"motion"),(LD,"press"),(LU,"release"),(WHEEL,"wheel")].into_iter().filter_map(|(bit,k)|(self.idle_reset&bit!=0).then_some(k)).collect::<Vec<_>>()),
                "idleDistance":self.idle_distance,"doubleClickDistance":self.double_distance,
                "dragMode":if self.drag_always{"always"}else{"auto"},
                "dragClock":if self.drag_frame{"frame"}else{"input"},
                "dragThreshold":if self.drag_above{"above"}else{"atLeast"},
                "entryPriorityUntil":if self.frame_priority{"frame"}else{"event"},
                "singleClick":if self.immediate{"immediate"}else{"wait"},"wheelMode":if self.wheel_combined{"both"}else{"direction"},
                "doubleClickMs":self.double,"longPressMs":self.long,"dragDistance":self.drag_at,
                "dragButton":buttons[self.drag_button],"dragCancelPriority":self.drag_cancel,
                "wheelGapMs":self.wheel_gap,"chaseGapMs":self.chase_gap,
                "releaseMode":if self.both{"both"}else{"gesture"},
                "clickPosition":if self.at_press{"press"}else{"release"},
                "wheelUnits":if self.steps{"steps"}else{"legacy"},
                "wheelAxis":if self.wheel_both{"both"}else if self.wheel_x{"x"}else{"y"},
                "volumeThreshold":self.volume_threshold,"busyReleaseMs":self.busy_release,
                "idleClock":if self.idle_frame.is_some(){"frame"}else{"input"},
                "inactiveBlockedBy":blocked(self.inactive_block),
                "busyTimeoutMs":self.busy_timeout,"shake":{"blockedBy":blocked(self.blocked_shake)}
            }
        })
    }
    pub(crate) fn resize(&mut self, size: f64, zoom: f64) {
        self.size = size * zoom;
        self.viewport = Some((size, zoom));
    }
    pub(crate) fn trails(&self) -> bool {
        self.pos.follows() && self.motion.trail()
    }
    pub(crate) fn elastic(&self) -> bool {
        self.pos.follows() && self.motion.follow.is_some()
    }
    pub(crate) fn spawn(&mut self, pointer: Pt, fps: u8) {
        if self.pos.follows() && self.motion.trail() {
            self.center = pointer;
            self.frame_at -= 1000. / f64::from(fps.max(1));
            if self.idle_frame.is_some() {
                self.last_input = self.frame_at;
                self.last_key = self.frame_at;
            }
        }
    }
    pub fn reset(&mut self, at: f64, keep: bool) {
        self.advance(at);
        let mut fresh = self.original.clone();
        if keep {
            for (a, b) in fresh.rules.iter_mut().zip(&self.program.rules) {
                a.last = b.last;
            }
        } else {
            self.active = None;
            self.state = self.init.clone();
            self.state_at = at;
            self.log.clear();
        }
        self.program = fresh;
        self.reset_motion();
        self.point = None;
        self.free = false;
        self.chasing = false;
        self.follow_at = None;
        self.held = 0;
        self.press = [None, None, None];
        self.pending = [None, None, None];
        self.click_hit = None;
        self.anchors.fill(Pt::NAN);
        self.finished = None;
        self.last_key = at;
        if let Some(clock) = &mut self.idle_frame {
            *clock = [0.; 2];
        }
        if !keep {
            self.lanes = [None; 4];
            self.epoch = at;
            self.busy = false;
            self.busy_until = NEVER;
        }
        self.sleeping = false;
        self.base = None;
        self.base_id = None;
        self.last_step = NEVER;
        self.last_move = NEVER;
        self.last_wheel = NEVER;

        self.actor_speed = 0.;
        self.smooth_speed = 0.;
        self.chase_travel = 0.;
        self.step = 0.;
        self.gait = None;
        self.motion.clear();
        self.yaw = self.motion.gaze;
        if let Some(g) = &mut self.cadence {
            g.phase = 0.;
            g.running = false;
            g.hz = 0.;
        }
        if let Some(s) = &mut self.shake {
            s.clear();
        }
        self.last_scroll = NEVER;
        self.scroll_delta = 0.;
        self.scroll_frame = false;
        self.scroll_phase = 0.;
        self.last_top = None;
        self.frame_radius = None;
        self.move_at = at;
        self.frame_at = at;
        self.last_input = at;
        self.next_due = f64::INFINITY;
        self.metrics = [f64::NAN; METRICS.len()];
    }
    fn reset_motion(&mut self) {
        self.moving = false;
        self.speed = 0.;
        self.accel = 0.;
        self.delta = Pt::ZERO;
        self.velocity = Pt::ZERO;
        self.turn = f64::NAN;
        self.heading = f64::NAN;
        self.prior = None;
    }
    fn motion(&mut self, t: f64, p: Pt) {
        if !self.moving {
            self.move_at = t;
        }
        self.turn = f64::NAN;
        let dt = (t - self.last_move) * 0.001;
        if let Some(last) = self.prior.filter(|_| dt > 0.) {
            self.delta = p - last;
            self.velocity = self.delta / dt;
            let v = self.velocity.length();
            self.accel = (v - self.speed) / dt;
            self.speed = v;
            let old = self.heading;
            self.heading = if v > 0. {
                self.delta
                    .y
                    .atan2(self.delta.x)
                    .to_degrees()
                    .rem_euclid(360.)
            } else {
                f64::NAN
            };
            self.turn = ((self.heading - old + 540.) % 360. - 180.).abs();
        }
        self.moving = true;
        self.prior = Some(p);
        self.last_move = t;
    }
    fn target(&self) -> bool {
        self.point.is_some() && self.same_screen && self.pos != Position::Attach
    }
    fn locked(&self) -> bool {
        self.pos.follows()
            && self
                .active
                .is_some_and(|a| self.program.rules[a.play.rule].hold)
    }
    fn spatial(&mut self, t: f64) {
        let can = self.target() && self.pos.follows() && !self.locked();
        self.chasing = can
            && if self.motion.follow.is_some() {
                self.motion.walking
            } else {
                self.last_step == t
                    || self.point.unwrap().distance(self.center) > self.pos.gap(self.size) + EPS
            };
        let bridge =
            can && self.follow_at.is_some() && self.moving && t - self.last_step < self.chase_gap;
        if self.chasing || bridge {
            self.follow_at.get_or_insert(t);
        } else {
            self.follow_at = None;
            self.chase_travel = 0.;
        }
    }
    fn track(&self, i: usize, clip: usize, start: f64) -> Track {
        let r = &self.program.rules[i];
        Track {
            rule: i,
            clip,
            looping: r.looping,
            started: start,
            rate: 1.,
            face: r.facing,
            mirror: r.facing == Facing::Mirror && self.metrics[9] < 0.,
            ..Track::default()
        }
    }
    // Preserve exact elapsed milliseconds for input-driven works. In frame
    // mode, advance in seconds like the simulation, splitting the interval if
    // a pointer or keyboard reset arrived between displayed frames.
    fn sampled_seconds(&self, t: f64, elapsed: [f64; 2]) -> [f64; 2] {
        let starts = [self.last_input, self.last_input.max(self.last_key)];
        std::array::from_fn(|i| {
            let start = starts[i];
            let prior = if start > self.frame_at {
                0.
            } else {
                elapsed[i]
            };
            prior + interval((t - start.max(self.frame_at)).max(0.) / 1000.)
        })
    }
    fn evaluate(&mut self, t: f64, events: u64, wheel_y: f64) {
        self.resolve(t, events, wheel_y, f64::NAN);
    }
    fn resolve(&mut self, t: f64, mut events: u64, wheel_y: f64, before_move: f64) {
        if self.scroll_frame {
            events |= SCROLL_FRAME;
        }
        if t - self.last_scroll < self.wheel_gap || events & SCROLL != 0 {
            events |= SCROLLING;
        }
        if self.moving {
            events |= MOVE;
        }
        if self.sleeping {
            events |= INACTIVE;
        }
        if self.press[self.drag_button]
            .as_ref()
            .is_some_and(|p| p.drag)
            && self.drag_enabled()
        {
            events |= DRAG;
        }
        if events & (MOVE | INACTIVE | DRAG) == 0 {
            events |= IDLE;
        }
        if self.follow_at.is_some() {
            events |= CHASE;
            if self.chasing && self.free {
                events |= FREE;
            }
        }
        if self.busy_until <= t {
            self.busy = false;
        }
        if self.busy {
            events |= BUSY;
        }
        if let Some(p) = self.prop {
            events |= PROP_PRESENT;
            if p.held {
                events |= PROP_HELD;
            }
        }
        let hit = self.click_hit.take();
        let none = Pt::splat(f64::NAN);
        let point = hit.as_ref().map_or(self.point.unwrap_or(none), |h| h.point);
        let d = if let Some(h) = &hit {
            h.delta
        } else if self.target() {
            point - self.center
        } else {
            none
        };
        let dist = d.length();
        let size = hit.as_ref().map_or(self.size, |h| h.size);
        let tracking = self.target() && self.pos.follows();
        let lag = dist - self.pos.gap(size);
        let held = |i: usize| {
            if self.held & (1 << i) != 0 {
                t - self.button_at[i]
            } else {
                0.
            }
        };
        let orbit = self
            .program
            .trackers
            .last()
            .filter(|s| s.event == ORBIT)
            .map_or(0., |a| a.angle(t));
        let [idle, quiet] = if let Some(elapsed) = self.idle_frame {
            self.sampled_seconds(t, elapsed).map(|v| v * 1000.)
        } else {
            [t - self.last_input, t - self.last_input.max(self.last_key)]
        };
        self.metrics = [
            self.speed,
            self.accel,
            self.heading,
            self.turn,
            dist,
            dist * 2. / size,
            if !tracking {
                f64::NAN
            } else if lag > EPS {
                lag
            } else {
                0.
            },
            if tracking {
                self.chase_travel
            } else {
                f64::NAN
            },
            if tracking { self.actor_speed } else { f64::NAN },
            d.x,
            d.y,
            point.x,
            point.y,
            self.delta.x,
            self.delta.y,
            self.velocity.x,
            self.velocity.y,
            idle,
            if self.moving {
                0.
            } else {
                t - if self.last_move.is_finite() {
                    self.last_move
                } else {
                    self.move_at
                }
            },
            if self.moving { t - self.move_at } else { 0. },
            self.follow_at.map_or(0., |a| t - a),
            held(0),
            held(1),
            held(2),
            t - self.state_at,
            orbit,
            if events & HORIZONTAL != 0 {
                0.
            } else {
                wheel_y
            },
            if events & HORIZONTAL != 0 {
                wheel_y
            } else {
                0.
            },
            self.system_volume,
            quiet,
            t - self.epoch,
            self.active.map_or_else(
                || self.base.map_or(0., |b| t - b.started),
                |a| a.elapsed(t, self.durations[a.play.clip]),
            ),
            self.prop.map_or(f64::NAN, |v| v.speed),
            self.prop.map_or(f64::NAN, |v| v.distance),
            before_move,
            before_move * 2. / self.size,
        ];
        let mut playing = 0u64;
        if let Some(base) = self.base {
            playing |= 1 << base.clip;
        }
        for a in std::iter::once(self.active).chain(self.lanes).flatten() {
            playing |= 1 << a.play.clip;
        }
        let mut sample = Inputs {
            playing,
            now: t,
            events,
            metrics: &self.metrics,
            seed: &mut self.seed,
            anchors: hit.as_ref().map_or(&self.anchors, |h| &h.anchors),
            finished: self.finished,
            size,
            held: self.held,
            state: &self.state,
            due: f64::INFINITY,
        };
        let wins = self.program.evaluate(&mut sample);
        self.next_due = sample.due;
        let mut trace = self.trace.as_ref().filter(|v| v.len() < 512).map(|_| {
            let mut row = Evaluation {
                at: t,
                events,
                held: self.held,
                hit,
                before: self.state.clone(),
                metrics: self.metrics,
                finished: self.finished,
                matched: 0,
                candidates: 0,
                selected: 0,
                blocked: 0,
                entered: 0,
                cooling: 0,
                after: String::new(),
            };
            for (i, r) in self.program.rules.iter().enumerate() {
                if r.matched {
                    row.matched |= 1 << i;
                    if r.candidate {
                        row.candidates |= 1 << i
                    } else if r.last + r.cooldown > t {
                        row.cooling |= 1 << i;
                    }
                }
            }
            row
        });
        self.base_id = None;

        // A state-only rule has its own slot. It can clear a stale action
        // without consuming the press which should trigger the next one.
        let mut transition = None;
        if let Some(i) = wins.transition {
            if let Some(row) = &mut trace {
                row.selected |= 1 << i;
                row.entered |= 1 << i;
            }
            self.apply_entry(i, t);
            if self.program.rules[i].set_state.is_some() {
                transition = Some(i);
            }
        }
        for (lane, winner) in wins.playback.into_iter().enumerate() {
            let Some(Winner {
                i,
                entered,
                persistent,
            }) = winner
            else {
                continue;
            };
            let active = if lane == 0 {
                self.active
            } else {
                self.lanes[lane - 1]
            };
            if let Some(a) = active {
                let old = &self.program.rules[a.play.rule];
                let new = &self.program.rules[i];
                // Input adapters may deliver several different edges before
                // the next draw. Keep the entry rank until the first sample
                // when requested, irrespective of the platform's event order.
                let fresh = self.frame_priority && a.fresh;
                let rank = if fresh {
                    old.priority
                } else {
                    old.active_priority
                };
                let blocked = rank > new.priority
                    || rank == new.priority
                        && (new.looping
                            || old.restart == Restart::Higher
                            || fresh && a.play.rule < i)
                    || old.restart == Restart::Finish && rank >= new.priority && a.play.rule == i;
                if blocked {
                    if let Some(row) = &mut trace {
                        row.blocked |= 1 << i;
                    }
                    if lane == 0 && new.looping && self.policies[a.play.clip].layer {
                        self.base_id = Some(i);
                    }
                    self.program.rules[i].blocked(entered, persistent, true);
                    continue;
                }
            }
            if let Some(row) = &mut trace {
                row.selected |= 1 << i;
                if entered {
                    row.entered |= 1 << i;
                }
            }
            if entered {
                self.apply_entry(i, t);
                if self.program.rules[i].set_state.is_some() {
                    transition = Some(transition.map_or(i, |j| i.min(j)));
                }
            }
            let r = &self.program.rules[i];
            let Some(clip) = r.selected.or(r.clip) else {
                continue;
            };
            if r.looping {
                self.active = None;
                self.base_id = Some(i);
            } else if entered {
                let opts = self.policies[clip];
                let offset = if active.is_some_and(|a| a.play.clip == clip) {
                    opts.reenter
                } else {
                    0.
                };
                let trigger = (0..3)
                    .find(|n| {
                        events & (DOWN[*n] | UP[*n] | CLICKS[*n] | DOUBLES[*n] | LONGS[*n]) != 0
                    })
                    .map_or(self.held, |n| 1 << n);
                let button = if opts.hold_button == 0 {
                    trigger
                } else {
                    opts.hold_button
                };
                let phase = (opts.motion.clock == Clock::Frame).then_some((offset / 1000.) as f32);
                let next = Some(Active {
                    fresh: true,
                    play: Track {
                        offset,
                        ..self.track(i, clip, t)
                    },
                    end: t + self.durations[clip] - offset,
                    button,
                    phase,
                    owner: trigger,
                });
                if lane == 0 {
                    self.active = next
                } else {
                    self.lanes[lane - 1] = next
                }
            }
        }
        if let Some(state) = transition.and_then(|i| self.program.rules[i].set_state.as_ref()) {
            if *state != self.state {
                self.state.clone_from(state);
                self.state_at = t;
            }
        }
        if let (Some(record), Some(mut row)) = (&mut self.trace, trace) {
            row.after = self.state.clone();
            record.push(row);
        }
    }
    fn apply_entry(&mut self, i: usize, t: f64) {
        let r = &mut self.program.rules[i];
        r.accept(t, &mut self.seed);
        if !r.choices.is_empty() {
            r.selected = crate::schedule::choose(&mut self.seed, r.choices.len() + 1)
                .checked_sub(1)
                .map(|j| r.choices[j]);
        }
        if r.cancel_clips != 0 {
            for slot in std::iter::once(&mut self.active).chain(&mut self.lanes) {
                if slot.is_some_and(|a| r.cancel_clips & (1 << a.play.clip) != 0) {
                    *slot = None;
                }
            }
        }
        if !r.preset || !r.looping {
            self.log.push_front((t, i));
            self.log.truncate(6);
        }
    }
    fn needs(&self, mask: u64) -> bool {
        self.program.needs & mask != 0
    }
    fn capture(&self, p: Pt, t: f64, index: usize) -> Hit {
        Hit {
            at: t,
            button: 1 << index,
            point: p,
            size: self.size,
            delta: if self.target() {
                p - self.center
            } else {
                Pt::NAN
            },
            anchors: self.anchors.clone(),
        }
    }
    fn settle(&mut self, i: usize, t: f64) {
        if let Some(pending) = self.pending[i].take() {
            if self.immediate || self.both && !self.needs(CLICKS[i]) {
                return;
            }
            self.click_hit = Some(pending.hit);
            self.evaluate(
                t,
                if self.needs(CLICKS[i]) {
                    CLICKS[i]
                } else {
                    UP[i]
                },
                0.,
            );
        }
    }
    fn advance(&mut self, t: f64) {
        for a in std::iter::once(&mut self.active)
            .chain(&mut self.lanes)
            .flatten()
        {
            if let Some(phase) = a.phase {
                let length = self.durations[a.play.clip];
                let pin =
                    self.held & a.button != 0 && self.policies[a.play.clip].motion.hold.is_some();
                let gap = t - self.frame_at.max(a.play.started);
                a.end = if gap > 0.
                    && !pin
                    && (phase >= (length / 1000.) as f32
                        || gap > MAX_STEP_MS && gap + f64::from(phase) * 1000. >= length)
                {
                    t
                } else {
                    f64::INFINITY
                };
            } else if self.held & a.button != 0 {
                if let Some(ms) = self.policies[a.play.clip].motion.hold {
                    let pause = a.end - self.durations[a.play.clip] + ms;
                    a.end += (t - self.now.max(pause)).max(0.);
                }
            }
        }
        let previous = self.now;
        self.now = t;
        let inf = f64::INFINITY;
        // A work may chain completion pulses. Bound catch-up after suspension
        // and ensure even sub-millisecond clips cannot stall a display tick.
        for _ in 0..512 {
            let stop = if self.moving {
                self.last_move + self.stop_after
            } else {
                inf
            };
            let mut due = stop.min(self.next_due);
            for i in 0..3 {
                if let Some(p) = &self.pending[i] {
                    due = due.min(p.at);
                }
                if let Some(p) = self.press[i].as_ref().filter(|p| !p.long && !p.drag) {
                    due = due.min(p.at + self.long);
                }
            }
            let sleep = if self.idle_frame.is_none()
                && !self.sleeping
                && self.held & self.inactive_block == 0
            {
                (self.last_input + self.inactive).max(previous)
            } else {
                inf
            };
            due = due.min(sleep);
            let watch_end = self.needs(FINISHED);
            if watch_end {
                for a in std::iter::once(&self.active).chain(&self.lanes).flatten() {
                    due = due.min(a.end);
                }
            }
            if due > t || !due.is_finite() {
                break;
            }
            let mut pulses = 0;
            if due == stop {
                self.reset_motion();
                if !self.press[self.drag_button]
                    .as_ref()
                    .is_some_and(|p| p.drag)
                    || !self.drag_enabled()
                {
                    pulses |= STOP
                }
            }
            if due == sleep {
                self.sleeping = true;
            }
            for i in 0..3 {
                if self.pending[i].as_ref().is_some_and(|p| p.at == due) {
                    self.settle(i, due);
                }
                if let Some(p) = self.press[i]
                    .as_mut()
                    .filter(|p| !p.long && !p.drag && p.at + self.long == due)
                {
                    p.long = true;
                    pulses |= LONGS[i];
                }
            }
            for slot in std::iter::once(&mut self.active).chain(&mut self.lanes) {
                if let Some(a) = slot.filter(|a| a.end <= due) {
                    *slot = None;
                    if watch_end {
                        self.finished = Some(a.play.clip);
                        pulses |= FINISHED;
                        break;
                    }
                }
            }
            self.evaluate(due, pulses, 0.);
            self.finished = None;
        }
        for slot in std::iter::once(&mut self.active).chain(&mut self.lanes) {
            if slot.is_some_and(|a| a.end <= t) {
                *slot = None
            }
        }
    }
    fn drag_enabled(&self) -> bool {
        self.drag_always || self.needs(DRAG_START | DRAG | DRAG_END)
    }
    fn cancel(&mut self, reason: u64, button: u8, distance: f64) {
        for slot in std::iter::once(&mut self.active).chain(&mut self.lanes) {
            let Some(a) = *slot else { continue };
            let opts = self.policies[a.play.clip];
            let r = &self.program.rules[a.play.rule];
            let trigger = if button != 0 && a.owner != 0 && a.owner & button == 0 {
                reason & !CANCEL_RELEASE
            } else {
                reason
            };
            let interrupts = match opts.interrupt {
                Interrupt::Input => trigger & CANCEL_INPUT != 0,
                Interrupt::Move => trigger & MOTION != 0,
                Interrupt::Chase => {
                    trigger & CHASE != 0
                        && distance > opts.interrupt_distance.unwrap_or(0.) * self.size
                }
                _ => false,
            };
            if interrupts
                || r.cancel_on & trigger != 0
                || reason & DRAG_START != 0
                    && !r.explicit_cancel
                    && (self.drag_always || self.program.needs & DRAG != 0)
                    && r.active_priority <= self.drag_cancel
            {
                *slot = None;
            }
        }
    }
    fn past_drag_threshold(&self, distance: f64) -> bool {
        if self.drag_above {
            distance > self.drag_at
        } else {
            distance >= self.drag_at
        }
    }
    fn check_drag(&mut self, t: f64, p: Pt) -> u64 {
        let i = self.drag_button;
        if !self.press[i]
            .as_ref()
            .is_some_and(|b| !b.drag && self.past_drag_threshold(p.distance(b.hit.point)))
        {
            return 0;
        }
        self.press[i].as_mut().unwrap().drag = true;
        if !self.drag_enabled() {
            self.settle(i, t);
            return 0;
        }
        self.pending[i] = None;
        self.cancel(DRAG_START, 1 << i, 0.);
        DRAG_START
    }
    fn release(&mut self, i: usize, t: f64, p: Pt) -> u64 {
        if i == self.drag_button {
            if !self.drag_frame {
                self.check_drag(t, p);
            }
        } else if let Some(press) = &mut self.press[i] {
            if press.hit.point.distance(p) >= self.drag_at {
                press.drag = true;
            }
        }
        self.cancel(CANCEL_RELEASE, 1 << i, 0.);
        let Some(press) = self.press[i].take() else {
            return UP[i];
        };
        let up = if self.both { UP[i] } else { 0 };
        if press.drag {
            if i != self.drag_button {
                return UP[i];
            }
            if self.drag_enabled() {
                self.reset_motion();
            }
            return if self.needs(DRAG_END) || self.drag_always {
                DRAG_END | up
            } else {
                UP[i]
            };
        }
        // A release beyond the click radius is not a click. In sampled
        // mode it also cannot create a drag between two displayed frames.
        if press.long
            || self.drag_frame
                && i == self.drag_button
                && self.past_drag_threshold(press.hit.point.distance(p))
        {
            return UP[i];
        }
        let hit = if self.at_press {
            press.hit
        } else {
            self.capture(p, t, i)
        };
        if self.pending[i]
            .as_ref()
            .is_some_and(|other| other.hit.point.distance(hit.point) < self.double_distance)
        {
            self.pending[i] = None;
            self.click_hit = Some(hit);
            DOUBLES[i] | up
        } else if self.needs(DOUBLES[i]) {
            self.settle(i, t);
            let pulse = if self.immediate {
                self.click_hit = Some(hit.clone());
                if self.needs(CLICKS[i]) {
                    CLICKS[i] | up
                } else {
                    UP[i]
                }
            } else {
                up
            };
            self.pending[i] = Some(Pending {
                at: t + self.double,
                hit,
            });
            pulse
        } else if self.needs(CLICKS[i]) {
            self.click_hit = Some(hit);
            CLICKS[i] | up
        } else {
            UP[i]
        }
    }

    pub fn input(&mut self, kind: u64, t: f64, p: Pt, buttons: u8, dy: f64, same_screen: bool) {
        if !t.is_finite() || t < self.now || !p.is_finite() || !dy.is_finite() {
            return;
        }
        self.advance(t);
        if matches!(kind, BUSY | VOLUME | TYPING | VOLUME_INIT) {
            let mut pulse = 0;
            match kind {
                BUSY => {
                    self.busy_until = if dy == 2. {
                        t + self.busy_timeout
                    } else if dy < 0. {
                        self.busy_until.min(t + self.busy_release)
                    } else if dy == 0. {
                        NEVER
                    } else {
                        f64::INFINITY
                    };
                    self.busy = self.busy_until > t;
                }
                VOLUME | VOLUME_INIT => {
                    let v = dy.clamp(0., 1.);
                    if kind == VOLUME
                        && (!self.system_volume.is_finite()
                            || (v - self.system_volume).abs() > self.volume_threshold)
                    {
                        pulse = VOLUME;
                    }
                    self.system_volume = v;
                }
                _ => {
                    self.last_key = t;
                    if let Some(clock) = &mut self.idle_frame {
                        clock[1] = 0.;
                    }
                    pulse = TYPING;
                }
            }
            self.evaluate(t, pulse, 0.);
            return;
        }
        // Both desktop and preview deliver raw deltas with their source.
        // Unit conversion is shared, including the pre-steps Windows clock.
        let (kind, units) = match kind {
            WHEEL_WIN => (WHEEL, 120.),
            HORIZONTAL_WIN => (HORIZONTAL, 120.),
            WHEEL_PRECISE => (WHEEL, 46.),
            HORIZONTAL_PRECISE => (HORIZONTAL, 46.),
            other => (other, 1.),
        };
        if units != 1. && dy == 0. {
            return;
        }
        let dy = if self.steps { dy / units } else { dy };
        if !self.wheel_both
            && (kind == HORIZONTAL) != self.wheel_x
            && matches!(kind, WHEEL | HORIZONTAL)
        {
            return;
        }
        if self.steps && matches!(kind, WHEEL | HORIZONTAL) && dy == 0. {
            return;
        }
        let down = DOWN.iter().position(|&k| k == kind);
        let up = UP.iter().position(|&k| k == kind);
        if let Some(i) = up {
            if self.held & (1 << i) == 0 {
                return;
            }
        }
        let mut interrupts = CANCEL_INPUT;
        let dist = p.distance(self.center);
        if kind == MOTION {
            interrupts |= MOTION;
            if self.pos.follows() && same_screen && dist > self.pos.gap(self.size) + EPS {
                interrupts |= CHASE
            }
        }
        self.cancel(interrupts, 0, dist);
        self.free = kind == MOTION && self.held == 0 && buttons == 0;
        if kind != MOTION {
            for s in &mut self.program.trackers {
                if !s.allows_buttons() || matches!(kind, WHEEL | HORIZONTAL) {
                    s.clear()
                }
            }
        }
        if let Some(index) = down {
            for i in 0..3 {
                if self.pending[i]
                    .as_ref()
                    .is_some_and(|q| index != i || q.hit.point.distance(p) >= self.double_distance)
                {
                    self.settle(i, t)
                }
            }
            self.held |= 1 << index;
            self.button_at[index] = t;
        } else if let Some(index) = up {
            self.held &= !(1 << index);
        }
        let activity = self.idle_reset & kind != 0
            && (kind != MOTION
                || self.idle_distance == 0.
                || self
                    .point
                    .is_some_and(|old| old.distance(p) > self.idle_distance));
        self.point = Some(p);
        self.same_screen = same_screen;
        self.spatial(t);
        let mut pulses = if self.sleeping && activity { WAKE } else { 0 };
        if activity {
            self.sleeping = false;
            self.last_input = t;
            if let Some(clock) = &mut self.idle_frame {
                *clock = [0.; 2];
            }
        }
        match kind {
            MOTION => {
                self.motion(t, p);
                for (n, press) in self.press.iter_mut().enumerate() {
                    if let Some(b) = press {
                        if n != self.drag_button && b.hit.point.distance(p) >= self.drag_at {
                            b.drag = true;
                        }
                    }
                }
                pulses |= MOTION;
                if !self.drag_frame {
                    pulses |= self.check_drag(t, p);
                }
                let active_orbit = std::iter::once(self.active)
                    .chain(self.lanes)
                    .flatten()
                    .any(|a| self.program.rules[a.play.rule].block_orbit);
                let target = self.target();
                for s in &mut self.program.trackers {
                    if !target || (self.held | buttons) != 0 && !s.allows_buttons() {
                        s.clear();
                        continue;
                    }
                    pulses |= s.sample(t, p, self.center, self.size * 0.5, active_orbit)
                }
            }
            WHEEL | HORIZONTAL => {
                self.last_scroll = t;
                self.scroll_frame = true;
                // Desktop adapters and interactive previews agree on logical
                // detents. Preserve the old native Windows rule units on demand.
                self.scroll_delta = if !self.steps && units == 120. {
                    dy / 20.
                } else {
                    dy
                };
                pulses |= SCROLL;
                if kind == HORIZONTAL {
                    pulses |= HORIZONTAL;
                }
                let dir = if dy < 0. {
                    WHEEL_UP
                } else if dy > 0. {
                    WHEEL_DOWN
                } else {
                    WHEEL
                };
                let event = if self.needs(dir) || self.wheel_combined {
                    dir
                } else {
                    WHEEL
                };
                if (self.needs(event) || self.wheel_combined)
                    && (event != self.wheel || t - self.last_wheel >= self.wheel_gap)
                {
                    pulses |= event;
                    if self.wheel_combined {
                        pulses |= WHEEL;
                    }
                    self.last_wheel = t;
                    self.wheel = event;
                }
            }
            _ => {
                if let Some(i) = up {
                    pulses |= self.release(i, t, p)
                } else if let Some(i) = down {
                    let press = Press {
                        at: t,
                        hit: self.capture(p, t, i),
                        drag: false,
                        long: false,
                    };
                    self.press[i] = Some(press);
                    pulses |= kind
                }
            }
        }
        self.evaluate(
            t,
            pulses,
            if matches!(kind, WHEEL | HORIZONTAL) {
                dy
            } else {
                0.
            },
        );
    }

    fn travel(&mut self, t: f64, dt: f64) {
        let Some(p) = self.point else {
            return;
        };
        match self.pos {
            Position::Attach => self.center = p,
            Position::Fixed(_) => {}
            Position::Follow { speed, .. } => {
                if self.locked() {
                    self.motion.stop();
                    self.actor_speed = 0.;
                    self.smooth_speed = 0.;
                    self.step = 0.;
                    self.chase_travel = 0.;
                    return;
                }
                let step = if self.motion.follow.is_some() {
                    let target = Target {
                        pointer: p,
                        position: self.pos,
                        viewport: self.viewport,
                        size: self.size,
                        dragging: self.held & (1 << self.drag_button) != 0,
                        quiet_ms: t - self.last_input,
                        radius: if self.motion.radius_at_frame() && dt <= MAX_STEP_MS {
                            self.frame_radius
                                .filter(|(_, end)| t < *end)
                                .map(|(r, _)| r)
                        } else {
                            self.active
                                .and_then(|a| self.policies[a.play.clip].motion.lock)
                        },
                    };
                    let v = self
                        .motion
                        .travel(self.center, target, dt.clamp(0., 50.) * 0.001);
                    self.center += v;
                    v.length()
                } else {
                    let delta = p - self.center;
                    let d = delta.length();
                    let step = (d - self.pos.gap(self.size))
                        .max(0.)
                        .min(speed * dt.clamp(0., 50.) / 1000.);
                    if d > 0. {
                        self.center += delta * (step / d);
                    }
                    step
                };
                self.step += step;
                if step > EPS {
                    self.last_step = t;
                    self.chase_travel += step;
                }
                self.actor_speed = if dt > 0. { 1000. * step / dt } else { 0. };
                self.smooth_speed +=
                    (self.actor_speed - self.smooth_speed) * self.motion.stride_weight(dt);
            }
        }
    }
    fn loop_pose(&mut self, t: f64) -> Track {
        let i = self.base_id.unwrap_or(self.program.idle);
        let rule = &self.program.rules[i];
        let run = rule.selected.or(rule.clip).unwrap();
        let stride = rule.stride.filter(|_| self.pos.follows() && self.target());
        let dt = (t - self.phase_at).max(0.);
        let prev = self.base;
        let mut base = self.track(i, run, t);
        if let Some(g) = self.cadence.filter(|g| g.rule == i && stride.is_some()) {
            base.clip = if g.running {
                run
            } else {
                stride.unwrap().walk.unwrap()
            };
            base.phase = Some(g.phase);
            base.rate = g.hz * self.durations[base.clip] * 0.001;
            base.elapsed = g.phase * self.durations[base.clip];
            if let Some(p) = prev.filter(|p| p.rule == i) {
                base.started = p.started;
            }
        } else if let Some((s, walk)) = stride.and_then(|s| s.walk.map(|w| (s, w))) {
            if self.gait.is_none_or(|g| g.rule != i) {
                self.gait = Some(Gait {
                    rule: i,
                    running: false,
                    speed: self.actor_speed,
                    cycles: 0.,
                });
            }
            let g = self.gait.as_mut().unwrap();
            g.speed += (self.actor_speed - g.speed) * self.motion.stride_weight(dt);
            let speed = g.speed / self.size;
            g.running = if g.running {
                speed > s.walk_at
            } else {
                speed >= s.run_at
            };
            let full = (self.motion.mix_run * s.run_at)
                .max(self.motion.mix_walk * s.walk_at * s.length / s.step);
            let mix = ((speed - s.walk_at) / (full - s.walk_at)).clamp(0., 1.);
            let length = self.size * (s.step + (s.length - s.step) * mix);
            base.clip = if g.running { run } else { walk };
            base.partner = Some(if g.running {
                (walk, 1. - mix)
            } else {
                (run, mix)
            });
            let duration = self.durations[base.clip];
            let min = if g.running && self.step > 0. {
                s.min
            } else {
                0.
            };
            let raw = g.speed * duration / (length * 1000.);
            let limited = raw.clamp(min, s.max);
            g.cycles += self.step / length * if raw > 0. { limited / raw } else { 1. };
            base.phase = Some(g.cycles.fract());
            base.elapsed = g.cycles * duration;
            if let Some(p) = prev.filter(|p| p.rule == i && p.clip == base.clip) {
                base.started = p.started;
            }
            base.rate = ((limited * 100.).round() / 100.).clamp(min, s.max);
        } else {
            self.gait = None;
            if let Some(p) = prev.filter(|p| p.clip == run) {
                base.started = p.started;
                base.elapsed = p.elapsed + dt * p.rate;
                if p.rule == i {
                    base.mirror = p.mirror;
                }
            }
            if let Some(s) = stride {
                let raw = self.smooth_speed * self.durations[run] / (1000. * self.size * s.length);
                base.rate = ((raw * 100.).round() / 100.).clamp(s.min, s.max);
            }
        }
        self.phase_at = t;
        self.step = 0.;
        self.base = Some(base);
        base
    }
    pub fn frame(&mut self, t: f64) -> Pose {
        let t = if t.is_finite() {
            self.now.max(t)
        } else {
            self.now
        };
        let dt = (t - self.frame_at).max(0.);
        self.advance(t);
        // Retain the pre-integration distance for rules that use both the
        // original pointer offset and the outcome of this movement step.
        let before_move = if self.target() {
            self.point.unwrap().distance(self.center)
        } else {
            f64::NAN
        };
        self.travel(t, dt);
        if let Some(elapsed) = self.idle_frame {
            let timers = self.sampled_seconds(t, elapsed);
            self.idle_frame = Some(timers);
            if self.held & self.inactive_block == 0 && timers[0] > self.inactive / 1000. {
                self.sleeping = true;
            }
        }
        self.frame_at = t;
        self.spatial(t);
        let gesture = match (&mut self.shake, self.point) {
            (Some(s), Some(p)) if self.same_screen => {
                s.sample(t, p, dt, self.held & self.blocked_shake != 0)
            }
            _ => 0,
        };
        let drag = if self.drag_frame {
            self.point.map_or(0, |p| self.check_drag(t, p))
        } else {
            0
        };
        self.resolve(t, gesture | drag | FRAME, 0., before_move);
        self.scroll_frame = false;
        // The slower idle timer may legitimately skip 80 ms. Keep its
        // animation clocks running at real time but bound resume jumps.
        let seconds = dt.min(MAX_STEP_MS) * 0.001;
        if let Some(g) = &mut self.cadence {
            if let Some(stride) = self.program.rules[g.rule].stride {
                g.advance(
                    stride,
                    self.base_id == Some(g.rule),
                    self.actor_speed / self.size,
                    seconds,
                );
            }
        }
        let sample = |a: &mut Active| {
            a.fresh = false;
            let opts = self.policies[a.play.clip].motion;
            let marker = opts.hold.filter(|_| self.held & a.button != 0);
            let length = self.durations[a.play.clip];
            let elapsed = a.sample(seconds as f32, length, marker).unwrap_or_else(|| {
                if opts.hold.is_some() {
                    a.elapsed(t, length)
                } else {
                    t - a.play.started + a.play.offset
                }
            });
            Track { elapsed, ..a.play }
        };
        let top = self.active.as_mut().map(sample);
        // A work can integrate the next move from the visible pose. This
        // keeps a new input from retroactively unlocking the preceding step.
        if self.motion.radius_at_frame() {
            self.frame_radius = self.active.and_then(|a| {
                let clip = a.play.clip;
                let radius = self.policies[clip].motion.lock?;
                if a.phase
                    .is_some_and(|v| v >= (self.durations[clip] / 1000.) as f32)
                {
                    return None;
                }
                Some((radius, a.end))
            });
        }
        let layers = std::array::from_fn(|i| self.lanes[i].as_mut().map(sample));
        let mut pose = if let Some(one) = top.filter(|p| !self.policies[p.clip].layer) {
            self.gait = None;
            self.base = None;
            self.step = 0.;
            Pose {
                base: one,
                overlay: None,
                yaw: self.yaw,
                ..Pose::default()
            }
        } else {
            Pose {
                base: self.loop_pose(t),
                overlay: top,
                yaw: self.yaw,
                ..Pose::default()
            }
        };
        pose.layers = layers;
        let track = pose.overlay.unwrap_or(pose.base);
        let key = (track.clip, track.started);
        let entering = self.last_top.replace(key) != Some(key);
        let facing = if track.face == Facing::Auto {
            pose.base.face
        } else {
            track.face
        };
        if entering {
            if let Some(yaw) = self.policies[track.clip].motion.yaw {
                let angle = yaw.angle(if self.trails() {
                    self.motion.gaze
                } else {
                    self.yaw
                });
                self.motion.face(angle);
                self.yaw = angle;
            }
        }
        if self.trails() && facing == Facing::Auto {
            self.yaw = self.motion.gaze;
        } else if facing != Facing::Heading {
            let direction = if facing == Facing::Pointer && self.same_screen {
                let v = self.point.unwrap_or(self.center) - self.center;
                if v.length() > 0.01 {
                    v.x / v.length()
                } else {
                    0.
                }
            } else {
                0.
            };
            self.yaw = self
                .motion
                .turn_towards(self.yaw, direction, dt, t - self.last_input);
        }
        pose.yaw = self.yaw;
        let phase = self
            .cadence
            .map_or(pose.base.phase.unwrap_or(0.), |g| g.phase);
        let look = if self.target() {
            (self.point.unwrap() - self.center) / self.size
        } else {
            Pt::ZERO
        };
        pose.motion = self.motion.feedback(
            seconds,
            self.yaw,
            self.actor_speed / self.size,
            look,
            phase,
            self.camera,
        );
        pose.motion.volume = self.system_volume;
        let options = self.policies[pose.base.clip].motion;
        if pose.base.looping {
            match options.clock {
                Clock::Time => pose.base.elapsed = pose.motion.time * 1000.,
                Clock::Stride if self.cadence.is_some() || pose.base.phase.is_some() => {
                    pose.base.elapsed = phase * self.durations[pose.base.clip]
                }
                Clock::Stride => {} // No stride available. Keep the clip's own clock running.
                Clock::Wheel => {
                    if pose.base.started == t {
                        self.scroll_phase = 0.;
                    }
                    self.scroll_phase = (self.scroll_phase
                        + seconds * options.wheel(self.scroll_delta))
                    .rem_euclid(1.);
                    pose.base.elapsed = self.scroll_phase * self.durations[pose.base.clip];
                }
                Clock::Clip | Clock::Step | Clock::Frame => {}
            }
            let intro = options.loop_from;
            let length = self.durations[pose.base.clip];
            if intro > 0. && intro < length && pose.base.elapsed >= length {
                pose.base.elapsed = intro + (pose.base.elapsed - intro).rem_euclid(length - intro);
            }
        }
        // Step clocks sample the end of this frame. A held track may never
        // advance past its own marker, including on independent bone layers.
        let sample = |play: &mut Track, active: Option<Active>| {
            let options = self.policies[play.clip].motion;
            if !play.looping && options.clock == Clock::Step {
                let length = self.durations[play.clip];
                let limit = if active.is_some_and(|a| self.held & a.button != 0) {
                    options.hold.unwrap_or(length)
                } else {
                    length
                };
                play.elapsed = (play.elapsed + seconds * 1000.).min(limit);
            }
        };
        sample(pose.overlay.as_mut().unwrap_or(&mut pose.base), self.active);
        for (layer, active) in pose.layers.iter_mut().zip(self.lanes) {
            if let Some(play) = layer {
                sample(play, active)
            }
        }
        pose
    }
}
