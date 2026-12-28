//! Immutable work settings and stateful trigger evaluation. Time is measured
//! in monotonic milliseconds. All branches observe a sample, even on a miss.
use crate::{
    expression::Expression,
    manifest::{self, EVENTS},
    Fields, Result,
};
use glam::DVec2;
use serde_json::{json, Value as V};
use std::collections::VecDeque;

pub const IDLE: u64 = 1;
pub const MOVE: u64 = 1 << 1;
pub const STOP: u64 = 1 << 2;
pub const INACTIVE: u64 = 1 << 3;
pub const WAKE: u64 = 1 << 4;
pub const LD: u64 = 1 << 5;
pub const LU: u64 = 1 << 6;
pub const RD: u64 = 1 << 7;
pub const RU: u64 = 1 << 8;
pub const MD: u64 = 1 << 9;
pub const MU: u64 = 1 << 10;
pub const ORBIT: u64 = 1 << 11;
pub const CLICK: u64 = 1 << 12;
pub const DOUBLE: u64 = 1 << 13;
pub const LONG: u64 = 1 << 14;
pub const DRAG_START: u64 = 1 << 15;
pub const DRAG: u64 = 1 << 16;
pub const DRAG_END: u64 = 1 << 17;
pub const WHEEL: u64 = 1 << 18;
pub const WHEEL_UP: u64 = 1 << 19;
pub const WHEEL_DOWN: u64 = 1 << 20;
pub const MOTION: u64 = 1 << 21;
pub const SCROLL: u64 = 1 << 22;
pub const CHASE: u64 = 1 << 23;
pub const FREE: u64 = 1 << 24;
pub const SCROLLING: u64 = 1 << 25;
pub const GENTLE: u64 = 1 << 26;
pub const STRONG: u64 = 1 << 27;
pub const LEVELS: u64 = IDLE | MOVE | INACTIVE | DRAG | CHASE | FREE | SCROLLING;
pub const METRICS: [&str; 27] = [
    "speed",
    "acceleration",
    "direction",
    "turnAngle",
    "distance",
    "radiusRatio",
    "chaseLag",
    "chaseTravel",
    "actorSpeed",
    "offsetX",
    "offsetY",
    "x",
    "y",
    "dx",
    "dy",
    "velocityX",
    "velocityY",
    "idleMs",
    "stillMs",
    "movingMs",
    "chasingMs",
    "leftMs",
    "rightMs",
    "middleMs",
    "stateMs",
    "orbitDegrees",
    "wheelY",
];
pub fn signal(k: &str) -> Option<u64> {
    match k {
        "motion" => Some(MOTION),
        "scroll" => Some(SCROLL),
        "chasing" => Some(CHASE),
        "freeChase" => Some(FREE),
        "scrolling" => Some(SCROLLING),
        "gentleShake" => Some(GENTLE),
        "strongShake" => Some(STRONG),
        _ => EVENTS.iter().position(|(id, _)| *id == k).map(|i| 1 << i),
    }
}
pub fn metric(k: &str) -> Option<usize> {
    METRICS.iter().position(|id| *id == k)
}
pub fn button(k: &str) -> Result<u8> {
    match k {
        "left" => Ok(1),
        "right" => Ok(2),
        "middle" => Ok(4),
        _ => Err("未知按键".into()),
    }
}
pub fn button_watch(mask: u8) -> u64 {
    match mask {
        1 => LU,
        2 => RU,
        _ => MU,
    }
}
pub fn metric_watch(i: usize) -> u64 {
    match i {
        21 => LU,
        22 => RU,
        23 => MU,
        25 => ORBIT,
        _ => 0,
    }
}
pub struct Inputs<'a> {
    pub now: f64,
    pub events: u64,
    pub metrics: &'a [f64; 27],
    pub size: f64,
    pub held: u8,
    pub state: &'a str,
    pub due: f64,
}

#[derive(Clone, PartialEq)]
struct OrbitSpec {
    degrees: f64,
    window: f64,
    min: f64,
    max: f64,
    dip: bool,
    dir: i8,
    consistency: f64,
    gap: f64,
    rearm: f64,
}
impl OrbitSpec {
    fn parse(o: &V) -> Result<Self> {
        let spec = Self {
            degrees: o.num("degrees", 720.),
            window: o.num("withinMs", 2400.),
            min: o.num("minRadius", 0.5),
            max: o.num("maxRadius", 2.),
            dip: o["unit"] == "dip",
            dir: match o.text("direction") {
                "cw" => 1,
                "ccw" => -1,
                _ => 0,
            },
            consistency: o.num("consistency", 0.8),
            gap: o.num("maxGapMs", 200.),
            rearm: o.num("rearmMs", 400.),
        };
        if spec.min >= spec.max || !spec.dip && spec.max > 50. || spec.gap > spec.window {
            return Err("请检查环绕半径和允许间隔".into());
        }
        Ok(spec)
    }
}
#[derive(Clone)]
pub struct Orbit {
    spec: OrbitSpec,
    pub event: u64,
    history: VecDeque<(f64, f64, f64)>,
    prev: Option<(DVec2, DVec2)>,
    last: f64,
    latched: bool,
    angle: f64,
}
impl Orbit {
    fn new(spec: OrbitSpec, event: u64) -> Self {
        Self {
            spec,
            event,
            history: VecDeque::new(),
            prev: None,
            last: f64::NEG_INFINITY,
            latched: false,
            angle: 0.,
        }
    }
    pub fn clear(&mut self) {
        self.history.clear();
        self.prev = None;
        self.angle = 0.;
    }
    pub fn angle(&self, t: f64) -> f64 {
        if t - self.last > self.spec.gap {
            0.
        } else {
            self.angle
        }
    }
    pub fn sample(&mut self, t: f64, p: DVec2, center: DVec2, r: f64, playing: bool) -> u64 {
        let v = p - center;
        let dist = v.length() / if self.spec.dip { 1. } else { r };
        if !(r > 0. && dist > 0. && dist >= self.spec.min && dist <= self.spec.max) {
            self.clear();
            return 0;
        }
        if self.prev.is_some_and(|(point, _)| point == p) {
            return 0;
        }
        if t - self.last >= self.spec.rearm {
            self.latched = false;
        }
        if t - self.last > self.spec.gap {
            self.clear();
        }
        self.last = t;
        if self.latched || playing {
            self.clear();
            return 0;
        }
        let delta = self
            .prev
            .map_or(0., |(_, a)| a.perp_dot(v).atan2(a.dot(v)))
            .to_degrees();
        self.prev = Some((p, v));
        if delta.abs() > 90. + 1e-7 {
            self.history.clear();
        }
        while self
            .history
            .front()
            .is_some_and(|a| t - a.0 > self.spec.window)
        {
            self.history.pop_front();
        }
        let Some((_, last, abs)) = self.history.back().copied() else {
            self.history.push_back((t, 0., 0.));
            self.angle = 0.;
            return 0;
        };
        let sum = last + delta;
        let travel = abs + delta.abs();
        let n = self.history.len();
        if n > 1 && t - self.history[n - 2].0 < (self.spec.window / 512.).max(4.) {
            self.history.pop_back();
        }
        self.angle = 0.;
        for &(_, a, b) in &self.history {
            let angle = sum - a;
            if (self.spec.dir as f64) * angle >= 0.
                && angle.abs() > self.angle.abs()
                && angle.abs() + 1e-7 >= self.spec.consistency * (travel - b)
            {
                self.angle = angle;
            }
        }
        self.history.push_back((t, sum, travel));
        if self.angle.abs() + 1e-7 < self.spec.degrees {
            return 0;
        }
        self.latched = true;
        self.history.clear();
        self.prev = None;
        self.event
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Match {
    Off,
    Level,
    Pulse,
}
use Match::*;
fn level(ok: bool) -> Match {
    if ok {
        Level
    } else {
        Off
    }
}
#[derive(Clone)]
struct Edge {
    node: Box<Condition>,
    high: bool,
}
impl Edge {
    fn new(node: Condition) -> Self {
        Self {
            node: Box::new(node),
            high: false,
        }
    }
    fn hit(&mut self, f: &mut Inputs) -> bool {
        let x = self.node.read(f);
        let entered = x == Pulse || (x == Level && !self.high);
        self.high = x == Level;
        entered
    }
}
#[derive(Clone)]
enum Condition {
    Event(u64),
    Region(bool, DVec2, DVec2),
    Compare(usize, String, f64),
    Button(u8),
    State(String),
    Expr(Expression),
    Group(bool, Vec<Condition>),
    Not(Box<Condition>),
    Hold(Box<Condition>, f64, Option<f64>),
    Count(Edge, usize, f64, VecDeque<f64>),
    Sequence(Vec<Edge>, f64, Vec<f64>),
}
impl Condition {
    // Reading the debugger must never advance an edge or expire a gesture.
    fn describe_progress(&self, now: f64, orbits: &[Orbit], hints: &mut Vec<String>) {
        match self {
            Self::Hold(child, ms, since) => {
                if let Some(t) = since {
                    hints.push(format!("持续 {:.0} / {ms} ms", (now - t).clamp(0., *ms)));
                }
                child.describe_progress(now, orbits, hints);
            }
            Self::Count(edge, n, window, hits) => {
                let active = hits.iter().filter(|t| now - **t <= *window).count();
                if active != 0 {
                    hints.push(format!("计数 {active} / {n}"));
                }
                edge.node.describe_progress(now, orbits, hints);
            }
            Self::Sequence(steps, window, starts) => {
                if let Some(last) = starts.iter().rposition(|at| now - at <= *window) {
                    hints.push(format!("顺序 {} / {}", last + 1, steps.len()));
                }
                for step in steps {
                    step.node.describe_progress(now, orbits, hints);
                }
            }
            Self::Event(id) => {
                if let Some(o) = orbits.iter().find(|o| o.event == *id) {
                    let degrees = o.angle(now).abs();
                    if degrees > 0. {
                        hints.push(format!("绕圈 {degrees:.0}° / {}°", o.spec.degrees));
                    }
                }
            }
            Self::Group(_, items) => {
                for item in items {
                    item.describe_progress(now, orbits, hints);
                }
            }
            Self::Not(item) => item.describe_progress(now, orbits, hints),
            _ => (),
        }
    }
    fn pulse(&self) -> bool {
        match self {
            Self::Event(e) => e & LEVELS == 0,
            Self::Count(..) | Self::Sequence(..) => true,
            Self::Group(true, items) => items.iter().any(Self::pulse),
            Self::Group(false, items) => items.iter().all(Self::pulse),
            Self::Expr(e) => e.pulse_only,
            _ => false,
        }
    }
    fn read(&mut self, f: &mut Inputs) -> Match {
        match self {
            Self::Event(e) => {
                if f.events & *e == 0 {
                    Off
                } else if *e & LEVELS == 0 {
                    Pulse
                } else {
                    Level
                }
            }
            Self::Region(ellipse, c, w) => {
                let d = (DVec2::new(f.metrics[9], f.metrics[10]) / f.size + DVec2::splat(0.5) - *c)
                    * 2.
                    / *w;
                level(
                    d.is_finite()
                        && (if *ellipse {
                            d.length_squared()
                        } else {
                            d.abs().max_element()
                        }) <= 1. + 1e-12,
                )
            }
            Self::Compare(i, op, v) => {
                let a = f.metrics[*i];
                let b = *v;
                level(
                    a.is_finite()
                        && match op.as_str() {
                            "==" => a == b,
                            "!=" => a != b,
                            ">=" => a >= b,
                            "<=" => a <= b,
                            ">" => a > b,
                            _ => a < b,
                        },
                )
            }
            Self::Button(b) => level(f.held & *b != 0),
            Self::State(s) => level(s == f.state),
            Self::Expr(e) => match e.read(f) {
                (false, _) => Off,
                (true, true) => Pulse,
                _ => Level,
            },
            Self::Group(all, items) => {
                let (mut off, mut pulse, mut high) = (false, false, false);
                for c in items {
                    match c.read(f) {
                        Off => off = true,
                        Pulse => pulse = true,
                        Level => high = true,
                    }
                }
                match (*all, off, pulse, high) {
                    (true, true, ..) => Off,
                    (false, _, _, true) => Level,
                    (_, _, true, _) => Pulse,
                    _ => level(*all),
                }
            }
            Self::Not(inner) => level(inner.read(f) == Off),
            Self::Hold(node, length, since) => {
                if node.read(f) != Level {
                    *since = None;
                    return Off;
                }
                let due = *since.get_or_insert(f.now) + *length;
                if due <= f.now {
                    Level
                } else {
                    f.due = f.due.min(due);
                    Off
                }
            }
            Self::Count(edge, n, w, hits) => {
                if !edge.hit(f) {
                    return Off;
                }
                while hits.front().is_some_and(|a| f.now - *a > *w) {
                    hits.pop_front();
                }
                hits.push_back(f.now);
                if hits.len() >= *n {
                    hits.clear();
                    Pulse
                } else {
                    Off
                }
            }
            Self::Sequence(steps, w, starts) => {
                let mut triggered = false;
                for i in (0..steps.len()).rev() {
                    if !steps[i].hit(f) {
                        continue;
                    }
                    let first = if i == 0 { f.now } else { starts[i - 1] };
                    if f.now - first <= *w {
                        if i + 1 == steps.len() {
                            triggered = true;
                        } else {
                            starts[i] = first;
                        }
                    }
                }
                if triggered {
                    starts.fill(f64::NEG_INFINITY);
                    Pulse
                } else {
                    Off
                }
            }
        }
    }
}

#[derive(Clone, Copy, Default)]
pub struct Stride {
    pub length: f64,
    pub min: f64,
    pub max: f64,
    pub walk: Option<usize>,
    pub step: f64,
    pub run_at: f64,
    pub walk_at: f64,
}
#[derive(Copy, Clone, Default, PartialEq, Debug)]
pub enum Facing {
    #[default]
    Front,
    Pointer,
    Heading,
    Mirror,
}
#[derive(Copy, Clone, Default, PartialEq, Debug)]
pub enum Interrupt {
    #[default]
    Never,
    Input,
    Move,
    Chase,
}
#[derive(Clone)]
pub struct Rule {
    pub id: String,
    pub priority: f64,
    pub cooldown: f64,
    pub preset: bool,
    pub looping: bool,
    pub clip: Option<usize>,
    pub set_state: Option<String>,
    pub facing: Facing,
    pub hold: bool,
    pub stride: Option<Stride>,
    when: Condition,
    high: bool,
    pub last: f64,
    allowed: bool,
    pub retry: bool,
}
#[derive(Clone)]
pub struct Program {
    pub rules: Vec<Rule>,
    pub trackers: Vec<Orbit>,
    pub needs: u64,
    pub idle: usize,
}
impl Rule {
    pub fn progress(&self, now: f64, orbits: &[Orbit]) -> String {
        let mut hints = vec![];
        let left = self.last + self.cooldown - now;
        if left > 0. {
            hints.push(format!("冷却 {left:.0} ms"));
        }
        self.when.describe_progress(now, orbits, &mut hints);
        if !self.preset && self.high && self.allowed {
            hints.push("条件满足".into());
        }
        hints.join("  ·  ")
    }
}
#[derive(Clone, Copy)]
pub struct Winner {
    pub i: usize,
    pub entered: bool,
    pub persistent: bool,
}
impl Program {
    pub fn evaluate(&mut self, f: &mut Inputs) -> Option<Winner> {
        let mut best = None;
        for (i, item) in self.rules.iter_mut().enumerate() {
            let value = item.when.read(f);
            let entered = value == Pulse || (value == Level && (!item.high || item.retry));
            item.retry = false;
            item.high = value == Level;
            if value == Off {
                item.allowed = false;
                continue;
            }
            if entered {
                item.allowed = f.now - item.last >= item.cooldown;
            }
            if item.allowed && (entered || item.looping) && best.is_none() {
                best = Some(Winner {
                    i,
                    entered,
                    persistent: value == Level,
                });
            }
        }
        best
    }
    fn build(&mut self, c: &V, depth: usize, count: &mut usize) -> Result<Condition> {
        use Condition::*;
        *count += 1;
        if depth > 8 || *count > 320 {
            return Err("条件树最多嵌套 8 层，共 320 个节点".into());
        }
        if let Some(event) = c["event"].as_str() {
            let id = signal(event).ok_or("未知事件")?;
            self.needs |= id;
            return Ok(Event(id));
        }
        if let Some(region) = c.get("region") {
            return Ok(Region(
                region["shape"] == "ellipse",
                DVec2::new(region.num("x", 0.), region.num("y", 0.)),
                DVec2::new(region.num("width", 0.), region.num("height", 0.)),
            ));
        }
        if let Some(name) = c["metric"].as_str() {
            let i = metric(name).ok_or("未知指标")?;
            self.needs |= metric_watch(i);
            return Ok(Compare(i, c.text("op").into(), c.num("value", 0.)));
        }
        if let Some(name) = c["pressed"].as_str() {
            let b = button(name)?;
            self.needs |= button_watch(b);
            return Ok(Button(b));
        }
        if let Some(v) = c["state"].as_str() {
            return Ok(State(v.to_owned()));
        }
        if let Some(v) = c["script"].as_str() {
            return Ok(Expr(Expression::parse(v, &mut self.needs)?));
        }
        if let Some(v) = c.get("orbit") {
            let spec = OrbitSpec::parse(v)?;
            if let Some(s) = self.trackers.iter().find(|s| s.spec == spec) {
                return Ok(Event(s.event));
            }
            if self.trackers.len() >= 16 {
                return Err("独立环绕最多 16 组".into());
            }
            let id = 1 << (28 + self.trackers.len());
            self.trackers.push(Orbit::new(spec, id));
            return Ok(Event(id));
        }
        let mut child = |x: &V| self.build(x, depth + 1, count);
        if let Some(n) = c.get("not") {
            return Ok(Not(Box::new(child(n)?)));
        }
        for key in ["all", "any"] {
            if let Some(xs) = c[key].as_array() {
                return Ok(Group(
                    key == "all",
                    xs.iter().map(child).collect::<Result<_>>()?,
                ));
            }
        }
        if let Some(h) = c.get("hold") {
            let inner = child(&h["when"])?;
            if inner.pulse() {
                return Err("持续时间需要配合持续条件".into());
            }
            return Ok(Hold(Box::new(inner), h.num("ms", 0.), None));
        }
        if let Some(h) = c.get("count") {
            return Ok(Count(
                Edge::new(child(&h["when"])?),
                h.num("times", 0.) as usize,
                h.num("withinMs", 0.),
                VecDeque::new(),
            ));
        }
        if let Some(h) = c.get("sequence") {
            let steps = h
                .items("steps")
                .iter()
                .map(|x| child(x).map(Edge::new))
                .collect::<Result<Vec<_>>>()?;
            let starts = vec![f64::NEG_INFINITY; steps.len()];
            return Ok(Sequence(steps, h.num("withinMs", 0.), starts));
        }
        Err("不支持的条件".into())
    }
    pub fn compile(work: &V, names: &[String]) -> Result<Self> {
        manifest::validate(work, names)?;
        let orbit = OrbitSpec::parse(&work["recognition"]["orbit"])?;
        let mut p = Self {
            rules: Vec::new(),
            trackers: Vec::new(),
            needs: 0,
            idle: 0,
        };
        let mut ids = std::collections::HashSet::new();
        let mut count = 0;
        let index = |name: &str| names.iter().position(|s| s == name);
        let mut all = work.items("rules").to_vec();
        for (i, (key, _)) in EVENTS.iter().enumerate() {
            if let Some(clip) = work["events"][*key].as_str() {
                let bit = 1u64 << i;
                let priority = match bit {
                    IDLE => 0,
                    MOVE => 2,
                    INACTIVE => 3,
                    DRAG => 5,
                    STOP => 10,
                    WAKE => 20,
                    WHEEL | WHEEL_UP | WHEEL_DOWN => 30,
                    _ => 40,
                };
                all.push(json!({"id":key,"clip":clip,"play":if bit&LEVELS!=0{"loop"}else{"once"},"when":{"event":key},"priority":priority,"cooldownMs":if bit==ORBIT{work["recognition"].num("orbitCooldownMs",0.)}else{0.}}));
            }
        }
        for (i, r) in all.iter().enumerate() {
            let preset = i >= work.items("rules").len();
            let id = r.text("id");
            if !preset && (signal(id).is_some() || id.starts_with("orbit#") || !ids.insert(id)) {
                return Err(format!("规则名称冲突「{id}」"));
            }
            let (needs, orbits) = (p.needs, p.trackers.len());
            let when = p
                .build(&r["when"], 0, &mut count)
                .map_err(|e| format!("{id} · {e}"))?;
            let looping = r["play"] == "loop";
            let hold = r.flag("holdPosition");
            let clip = index(r.text("clip"));
            if looping && (hold || when.pulse())
                || clip.is_none() && (looping || hold || r.get("facing").is_some())
            {
                return Err(format!("请检查「{id}」的循环、持续条件和播放方式"));
            }
            if r["enabled"] == false {
                p.needs = needs;
                p.trackers.truncate(orbits);
                continue;
            }
            let facing = match r.text("facing") {
                "pointer" => Facing::Pointer,
                "heading" => Facing::Heading,
                "mirror" => Facing::Mirror,
                _ => Facing::Front,
            };
            let stride = r.get("stride").map(|s| {
                let w = &s["walk"];
                Stride {
                    length: s.num("length", 1.),
                    min: s.num("minRate", 1.),
                    max: s.num("maxRate", 1.),
                    walk: index(w.text("clip")),
                    step: w.num("length", 1.),
                    run_at: w.num("runAt", 0.),
                    walk_at: w.num("walkAt", 0.),
                }
            });
            p.rules.push(Rule {
                id: id.to_owned(),
                priority: r.num("priority", 50.),
                cooldown: r.num("cooldownMs", 0.),
                preset,
                looping,
                clip,
                set_state: r["setState"].as_str().map(str::to_owned),
                facing,
                hold,
                stride,
                when,
                high: false,
                last: f64::NEG_INFINITY,
                allowed: false,
                retry: false,
            });
        }
        p.rules.sort_by(|a, b| b.priority.total_cmp(&a.priority));
        p.idle = p
            .rules
            .iter()
            .position(|r| r.id == "idle")
            .ok_or("请在 manifest.json 的 /events/idle 中指定待机动画")?;
        if p.needs & ORBIT != 0 {
            p.trackers.push(Orbit::new(orbit, ORBIT));
        }
        Ok(p)
    }
}
