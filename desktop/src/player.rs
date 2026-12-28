//! A display-local player. All physics is in DIP; all clocks are milliseconds.
//! The host supplies input samples before asking for the next visible pose.
use crate::{motion::*, rules::*, Fields, Result};
use glam::DVec2 as Pt;
use serde_json::Value;
use std::collections::VecDeque;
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
    pub yaw: f64,
    pub motion: Feedback,
}
impl Pose {
    pub fn top(self) -> Track {
        self.overlay.unwrap_or(self.base)
    }
}
#[derive(Clone, Copy)]
struct Press {
    at: f64,
    p: Pt,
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
    play: Track,
    end: f64,
}
#[derive(Clone, Copy)]
struct Policy {
    interrupt: Interrupt,
    layer: bool,
    motion: ClipMotion,
}
pub struct Player {
    pub pos: Position,
    pub size: f64,
    pub center: Pt,
    pub yaw: f64,
    pub program: Program,
    pub state: String,
    pub metrics: [f64; 27],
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
    press: Option<Press>,
    pending: Option<(f64, Pt)>,
    right: bool,
    middle: bool,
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
        let cadence = Cadence::new(w, &program);
        let shake = (program.needs & (GENTLE | STRONG) != 0).then(|| Shake::new(w));
        let policies = names
            .iter()
            .enumerate()
            .map(|(i, k)| {
                let o = &w["clipOptions"][k];
                let motion = ClipMotion::parse(&w["motion"]["clips"][k]);
                if motion.hold.is_some_and(|hold| hold >= durations[i]) {
                    return Err(format!("「{k}」的按住时间点应在片段结束前"));
                }
                Ok(Policy {
                    motion,
                    layer: o.get("bones").is_some(),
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
        let init = w["initialState"].as_str().unwrap_or("默认").to_owned();
        Ok(Self {
            pos: Position::from_work(w),
            size,
            center: origin,
            yaw: 0.,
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
            press: None,
            pending: None,
            right: false,
            middle: false,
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
            motion: Motion::new(w),
            cadence,
            camera: Camera::parse(w),
            shake,
            last_scroll: NEVER,
            scroll_delta: 0.,
            scroll_phase: 0.,
            last_top: None,
            metrics: [f64::NAN; 27],
            log: VecDeque::new(),
            durations: durations.to_vec(),
        })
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
        self.press = None;
        self.pending = None;
        self.right = false;
        self.middle = false;
        self.sleeping = false;
        self.base = None;
        self.base_id = None;
        self.last_step = NEVER;
        self.last_move = NEVER;
        self.last_wheel = NEVER;
        self.yaw = 0.;
        self.actor_speed = 0.;
        self.smooth_speed = 0.;
        self.chase_travel = 0.;
        self.step = 0.;
        self.gait = None;
        self.motion.clear();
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
        self.scroll_phase = 0.;
        self.last_top = None;
        self.move_at = at;
        self.frame_at = at;
        self.last_input = at;
        self.next_due = f64::INFINITY;
        self.metrics = [f64::NAN; 27];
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
    fn evaluate(&mut self, t: f64, mut events: u64, wheel_y: f64) {
        if t - self.last_scroll < self.wheel_gap || events & SCROLL != 0 {
            events |= SCROLLING;
        }
        if self.moving {
            events |= MOVE;
        }
        if self.sleeping {
            events |= INACTIVE;
        }
        if self.press.is_some_and(|p| p.drag) {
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
        let none = Pt::splat(f64::NAN);
        let point = self.point.unwrap_or(none);
        let d = if self.target() {
            point - self.center
        } else {
            none
        };
        let dist = d.length();
        let tracking = self.target() && self.pos.follows();
        let lag = dist - self.pos.gap(self.size);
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
        self.metrics = [
            self.speed,
            self.accel,
            self.heading,
            self.turn,
            dist,
            dist * 2. / self.size,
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
            t - self.last_input,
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
            wheel_y,
        ];
        let mut sample = Inputs {
            now: t,
            events,
            metrics: &self.metrics,
            size: self.size,
            held: self.held,
            state: &self.state,
            due: f64::INFINITY,
        };
        let win = self.program.evaluate(&mut sample);
        self.next_due = sample.due;
        if self.active.is_some_and(|a| t >= a.end) {
            self.active = None;
        }
        self.base_id = None;
        let Some(Winner {
            i,
            entered,
            persistent,
        }) = win
        else {
            return;
        };
        if let Some(a) = self.active {
            let priority = self.program.rules[a.play.rule].priority;
            let item = &mut self.program.rules[i];
            if priority > item.priority || item.looping && priority == item.priority {
                if item.looping && self.policies[a.play.clip].layer {
                    self.base_id = Some(i);
                }
                item.retry = entered && persistent;
                return;
            }
        }
        let r = &mut self.program.rules[i];
        if entered {
            r.last = t;
            if let Some(state) = &r.set_state {
                if *state != self.state {
                    self.state.clone_from(state);
                    self.state_at = t;
                }
            }
            if !r.preset || !r.looping {
                self.log.push_front((t, i));
                self.log.truncate(6);
            }
        }
        if let Some(clip) = r.clip {
            if r.looping {
                self.active = None;
                self.base_id = Some(i);
            } else if entered {
                self.active = Some(Active {
                    play: self.track(i, clip, t),
                    end: t + self.durations[clip],
                });
            }
        }
    }
    fn needs(&self, mask: u64) -> bool {
        self.program.needs & mask != 0
    }
    fn settle(&mut self) -> u64 {
        self.pending = None;
        if self.needs(CLICK) {
            CLICK
        } else {
            LU
        }
    }
    fn advance(&mut self, t: f64) {
        if self.held != 0 {
            if let Some(a) = &mut self.active {
                if let Some(ms) = self.policies[a.play.clip].motion.hold {
                    let pause = a.end - self.durations[a.play.clip] + ms;
                    a.end += (t - self.now.max(pause)).max(0.);
                }
            }
        }
        self.now = t;
        let inf = f64::INFINITY;
        // Conditions with deadlines can fire even between two OS input batches.
        loop {
            let stop = if self.moving {
                self.last_move + self.stop_after
            } else {
                inf
            };
            let click = self.pending.map_or(inf, |c| c.0);
            let hold = self
                .press
                .filter(|p| !p.long && !p.drag)
                .map_or(inf, |p| p.at + self.long);
            let sleep = if !self.sleeping && self.press.is_none() && !self.right && !self.middle {
                self.last_input + self.inactive
            } else {
                inf
            };
            let due = stop.min(click).min(hold).min(sleep).min(self.next_due);
            if due > t || !due.is_finite() {
                break;
            }
            let mut pulses = 0;
            if due == stop {
                self.reset_motion();
                if !self.press.is_some_and(|p| p.drag) || !self.drag_enabled() {
                    pulses |= STOP;
                }
            }
            if due == click {
                pulses |= self.settle();
            }
            if due == hold {
                if let Some(p) = &mut self.press {
                    p.long = true;
                }
                pulses |= LONG;
            }
            if due == sleep {
                self.sleeping = true;
            }
            self.evaluate(due, pulses, 0.);
        }
        if self.active.is_some_and(|a| t >= a.end) {
            self.active = None;
        }
    }
    fn drag_enabled(&self) -> bool {
        self.needs(DRAG_START | DRAG | DRAG_END)
    }
    fn check_drag(&mut self, p: Pt) -> u64 {
        if !self
            .press
            .is_some_and(|press| !press.drag && p.distance(press.p) >= self.drag_at)
        {
            return 0;
        }
        self.press.as_mut().unwrap().drag = true;
        if !self.drag_enabled() {
            return if self.pending.is_some() {
                self.settle()
            } else {
                0
            };
        }
        self.pending = None;
        if self.needs(DRAG)
            && self
                .active
                .is_some_and(|a| self.program.rules[a.play.rule].priority <= 40.)
        {
            self.active = None;
        }
        DRAG_START
    }
    fn release_left(&mut self, t: f64, p: Pt) -> u64 {
        let click = self.check_drag(p) & !DRAG_START;
        let press = self.press.take().unwrap();
        click
            | if press.drag {
                if self.drag_enabled() {
                    self.reset_motion();
                    if self
                        .active
                        .is_some_and(|a| self.program.rules[a.play.rule].id == "dragStart")
                    {
                        self.active = None;
                    }
                }
                if self.needs(DRAG_END) {
                    DRAG_END
                } else {
                    LU
                }
            } else if press.long {
                LU
            } else if self.pending.is_some_and(|c| c.1.distance(p) < self.drag_at) {
                self.pending = None;
                DOUBLE
            } else if self.needs(DOUBLE) {
                let extra = if self.pending.is_some() {
                    self.settle()
                } else {
                    0
                };
                self.pending = Some((t + self.double, p));
                extra
            } else {
                self.settle()
            }
    }
    fn clear_orbits(&mut self) {
        for s in &mut self.program.trackers {
            s.clear();
        }
    }
    pub fn input(&mut self, kind: u64, t: f64, p: Pt, buttons: u8, dy: f64, same_screen: bool) {
        if !t.is_finite() || t < self.now || !p.is_finite() || !dy.is_finite() {
            return;
        }
        self.advance(t);
        if self
            .active
            .is_some_and(|a| match self.policies[a.play.clip].interrupt {
                Interrupt::Input => true,
                Interrupt::Move => kind == MOTION,
                Interrupt::Chase => {
                    kind == MOTION
                        && self.pos.follows()
                        && same_screen
                        && p.distance(self.center) > self.pos.gap(self.size) + EPS
                }
                _ => false,
            })
        {
            self.active = None;
        }
        self.free = kind == MOTION && self.held == 0 && buttons == 0;
        if kind != MOTION {
            self.clear_orbits();
            if let Some((i, down)) = match kind {
                LD => Some((0, true)),
                LU => Some((0, false)),
                RD => Some((1, true)),
                RU => Some((1, false)),
                MD => Some((2, true)),
                MU => Some((2, false)),
                _ => None,
            } {
                if down {
                    self.held |= 1 << i;
                    self.button_at[i] = t;
                } else {
                    self.held &= !(1 << i);
                }
            }
        }
        if kind == LU && self.press.is_none()
            || kind == RU && !self.right
            || kind == MU && !self.middle
            || kind == MD && !self.needs(MD | MU)
        {
            return;
        }
        self.point = Some(p);
        self.same_screen = same_screen;
        self.spatial(t);
        let mut pulses = 0;
        if self.pending.is_some_and(|q| {
            kind == RD || kind == MD || kind == LD && q.1.distance(p) >= self.drag_at
        }) {
            pulses |= self.settle();
        }
        if self.sleeping {
            pulses |= WAKE;
        }
        self.sleeping = false;
        self.last_input = t;
        match kind {
            MOTION => {
                if self
                    .active
                    .is_some_and(|a| self.program.rules[a.play.rule].id == "stop")
                {
                    self.active = None;
                }
                self.motion(t, p);
                pulses |= MOTION | self.check_drag(p);
                if self.held != 0 || buttons != 0 || !self.target() {
                    self.clear_orbits();
                } else {
                    let active_orbit = self
                        .active
                        .is_some_and(|a| self.program.rules[a.play.rule].id == "fastOrbit");
                    for s in &mut self.program.trackers {
                        pulses |= s.sample(
                            t,
                            p,
                            self.center,
                            self.size * 0.5,
                            s.event == ORBIT && active_orbit,
                        );
                    }
                }
            }
            WHEEL => {
                self.last_scroll = t;
                // Keep wheelY in raw event units for existing rules. Windows
                // Raw Input reports 120 units per detent, equivalent to six
                // logical steps for the animation clock. Down is positive.
                self.scroll_delta = if cfg!(all(feature = "native", target_os = "windows")) {
                    dy / 20.
                } else {
                    dy
                };
                pulses |= SCROLL;
                let dir = if dy < 0. {
                    WHEEL_UP
                } else if dy > 0. {
                    WHEEL_DOWN
                } else {
                    WHEEL
                };
                let event = if self.needs(dir) { dir } else { WHEEL };
                if self.needs(event)
                    && (event != self.wheel || t - self.last_wheel >= self.wheel_gap)
                {
                    pulses |= event;
                    self.last_wheel = t;
                    self.wheel = event;
                }
            }
            LU => pulses |= self.release_left(t, p),
            _ => {
                if kind == LD && (self.drag_enabled() || self.needs(LU | CLICK | DOUBLE | LONG)) {
                    self.press = Some(Press {
                        at: t,
                        p,
                        drag: false,
                        long: false,
                    });
                }
                if kind == RD || kind == RU {
                    self.right = kind == RD && self.needs(RU);
                }
                if kind == MD || kind == MU {
                    self.middle = kind == MD && self.needs(MU);
                }
                pulses |= kind;
            }
        }
        self.evaluate(t, pulses, if kind == WHEEL { dy } else { 0. });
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
                        size: self.size,
                        dragging: self.held & 1 != 0,
                        quiet_ms: t - self.last_input,
                        radius: self
                            .active
                            .and_then(|a| self.policies[a.play.clip].motion.lock),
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
                self.smooth_speed += (self.actor_speed - self.smooth_speed) * -(-dt / 80.).exp_m1();
            }
        }
    }
    fn loop_pose(&mut self, t: f64) -> Track {
        let i = self.base_id.unwrap_or(self.program.idle);
        let rule = &self.program.rules[i];
        let run = rule.clip.unwrap();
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
            g.speed += (self.actor_speed - g.speed) * -(-dt / 80.).exp_m1();
            let speed = g.speed / self.size;
            g.running = if g.running {
                speed > s.walk_at
            } else {
                speed >= s.run_at
            };
            let full = (2. * s.run_at).max(1.25 * s.walk_at * s.length / s.step);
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
        self.travel(t, dt);
        self.frame_at = t;
        self.spatial(t);
        let gesture = match (&mut self.shake, self.point) {
            (Some(s), Some(p)) if self.same_screen => s.sample(t, p, dt, self.held & 1 != 0),
            _ => 0,
        };
        self.evaluate(t, gesture, 0.);
        // The slower idle timer may legitimately skip 80 ms. Keep its
        // animation clocks running at real time but bound resume jumps.
        let seconds = dt.min(200.) * 0.001;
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
        let top = self.active.map(|a| Track {
            elapsed: if self.policies[a.play.clip].motion.hold.is_some() {
                (t + self.durations[a.play.clip] - a.end).max(0.)
            } else {
                t - a.play.started
            },
            ..a.play
        });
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
        let track = pose.top();
        let key = (track.clip, track.started);
        let entering = self.last_top.replace(key) != Some(key);
        if self.pos.follows() && self.motion.trail() {
            if entering {
                if let Some(yaw) = self.policies[track.clip].motion.yaw {
                    self.motion.face(yaw);
                }
            }
            self.yaw = self.motion.gaze;
        } else if pose.top().face != Facing::Heading {
            let goal = if (pose.top().face == Facing::Pointer || pose.base.face == Facing::Pointer)
                && self.same_screen
            {
                let v = self.point.unwrap_or(self.center) - self.center;
                if v.length() > 0.01 {
                    0.94 * v.x / v.length()
                } else {
                    0.
                }
            } else {
                0.
            };
            self.yaw += (goal - self.yaw) * -(-dt / 75.).exp_m1();
            if (goal - self.yaw).abs() < 0.002 {
                self.yaw = goal;
            }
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
        let options = self.policies[pose.base.clip].motion;
        if pose.base.looping {
            match options.clock {
                Clock::Time => pose.base.elapsed = pose.motion.time * 1000.,
                Clock::Stride => pose.base.elapsed = phase * self.durations[pose.base.clip],
                Clock::Wheel => {
                    if pose.base.started == t {
                        self.scroll_phase = 0.;
                    }
                    self.scroll_phase = (self.scroll_phase
                        + seconds * options.wheel(self.scroll_delta))
                    .rem_euclid(1.);
                    pose.base.elapsed = self.scroll_phase * self.durations[pose.base.clip];
                }
                Clock::Clip | Clock::Step => {}
            }
        }
        if options.clock == Clock::Step && !pose.base.looping {
            // A step can straddle the hold marker. Clamp the displayed sample
            // so fractional frame times never let a held paw jump past it.
            let length = self.durations[pose.base.clip];
            let limit = if self.held != 0 {
                options.hold.unwrap_or(length)
            } else {
                length
            };
            pose.base.elapsed = (pose.base.elapsed + seconds * 1000.).min(limit);
        }
        pose
    }
}
