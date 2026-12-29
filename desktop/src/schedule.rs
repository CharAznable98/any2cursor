//! Finite, replayable time windows. No host clock, eval or callbacks in a work.
//! Only clock changes advance a schedule. A window cannot retrigger each frame.
use crate::{
    rules::{metric, Inputs},
    Fields, Result,
};
use serde_json::Value;

pub(crate) fn seed() -> u32 {
    // Replay uses a fixed seed unless overridden. The native process varies
    // per playback session without giving a work access to the system clock.
    if cfg!(feature = "native") {
        if let Ok(dt) = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) {
            return (dt.as_nanos() as u32).max(1);
        }
    }
    0x9e3779b9
}

pub(crate) fn choose(seed: &mut u32, n: usize) -> usize {
    let mut x = (*seed).max(1);
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    *seed = x;
    ((u64::from(x) * n as u64) >> 32) as usize
}
#[derive(Clone, Copy)]
struct Interval(usize, usize);
impl Interval {
    fn draw(self, rng: &mut u32) -> f64 {
        let n = self.1 - self.0;
        (self.0 + if n == 0 { 0 } else { choose(rng, n + 1) }) as f64
    }
}
#[derive(Clone)]
pub(crate) struct Schedule {
    clock: usize,
    first: Option<f64>,
    wait: Interval,
    width: Option<Interval>,
    initial_width: Option<f64>,
    defer: bool,
    pub(crate) blocked_by: u64,
    offered: bool,
    repeat: Option<Interval>,
    origin: f64,
    next: f64,
    end: f64,
}
impl Schedule {
    pub fn new(s: &Value) -> Result<Self> {
        let range = |key: &str| -> Result<Interval> {
            let r = s.items(key);
            let a = r.first().and_then(Value::as_f64).ok_or("缺少时间下界")? as usize;
            let b = r.get(1).and_then(Value::as_f64).ok_or("缺少时间上界")? as usize;
            if a > b {
                return Err(format!("schedule/{key} · 时间下界不能大于上界"));
            }
            Ok(Interval(a, b))
        };
        if s.get("initialDurationMs").is_some() && s.get("durationMs").is_none()
            || s.flag("defer") && s.get("durationMs").is_some()
        {
            return Err("initialDurationMs 需要 durationMs，defer 只用于单次触发".into());
        }
        let mut blocked_by = 0;
        for event in s.items("blockedBy") {
            let bit = crate::rules::signal(event.as_str().unwrap_or(""))
                .filter(|bit| bit & crate::rules::LEVELS != 0)
                .ok_or("schedule/blockedBy 只接受持续信号")?;
            blocked_by |= bit;
        }
        Ok(Self {
            clock: metric(s.text("clock")).ok_or("无效的时间来源")?,
            first: s["initialMs"].as_f64(),
            wait: range("afterMs")?,
            initial_width: s["initialDurationMs"].as_f64(),
            defer: s.flag("defer"),
            blocked_by,
            offered: false,
            width: s
                .get("durationMs")
                .map(|_| range("durationMs"))
                .transpose()?,
            repeat: s.get("repeatMs").map(|_| range("repeatMs")).transpose()?,
            origin: f64::NAN,
            next: f64::INFINITY,
            end: f64::NEG_INFINITY,
        })
    }
    pub fn pulse(&self) -> bool {
        self.width.is_none()
    }
    pub fn accept(&mut self, t: f64, seed: &mut u32) {
        if self.offered && t - self.origin >= self.next {
            self.offered = false;
            self.next = self
                .repeat
                .map_or(f64::INFINITY, |r| t - self.origin + r.draw(seed));
        }
    }
    pub fn read(&mut self, f: &mut Inputs) -> bool {
        let elapsed = f.metrics[self.clock];
        let origin = f.now - elapsed;
        if !self.origin.is_finite() || (origin - self.origin).abs() > 1e-4 {
            if self.origin.is_finite() {
                self.initial_width = None;
            }
            self.next = if self.origin.is_nan() {
                self.first.unwrap_or_else(|| self.wait.draw(f.seed))
            } else {
                self.wait.draw(f.seed)
            };
            self.origin = origin;
            self.end = f64::NEG_INFINITY;
        }
        self.offered = false;
        if f.events & self.blocked_by != 0 {
            return false;
        }
        // A blocked window still ages. If it expired during the block, the
        // original repeat delay starts on the first available sample. Never
        // catch up by drawing a new window every frame while unavailable.
        if self.blocked_by != 0 && self.end.is_finite() && elapsed >= self.end {
            self.next = elapsed + (self.next - self.end);
            self.end = f64::NEG_INFINITY;
        }
        if elapsed >= self.next {
            if self.defer {
                self.offered = true;
                return true;
            }
            let start = self.next;
            self.end = start
                + self
                    .initial_width
                    .take()
                    .unwrap_or_else(|| self.width.map_or(0., |r| r.draw(f.seed)));
            self.next = self
                .repeat
                .map_or(f64::INFINITY, |r| self.end.max(elapsed) + r.draw(f.seed));
            let active = self.width.is_none() || elapsed < self.end;
            if self.width.is_none() || !active {
                self.end = f64::NEG_INFINITY;
            }
            return active;
        }
        elapsed < self.end
    }
}
