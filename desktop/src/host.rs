//! Native display clock. Screen origins remain in OS coordinates; only the
//! pointer's displacement from the chosen monitor is converted into DIP.
use crate::{
    animation::Animator,
    library::{Asset, Prefs},
    player::{Player, Pose, Position},
    render::View,
    rules::*,
    Fields, Result,
};
use glam::DVec2 as Pt;
use serde::Deserialize;

#[derive(Clone, Deserialize, Debug, PartialEq)]
pub struct Screen {
    pub id: i64,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    pub(crate) scale: f64,
    work: Option<[f64; 4]>,
}
impl Screen {
    pub fn layout(json: &str) -> Result<Vec<Self>> {
        let screens: Vec<Screen> = serde_json::from_str(json).map_err(|_| "显示器信息不可用")?;
        if screens.is_empty()
            || screens.iter().any(|d| {
                d.scale <= 0.
                    || d.width < 1.
                    || d.height < 1.
                    || d.work.is_some_and(|[l, t, r, b]| {
                        l >= r
                            || t >= b
                            || l < d.x
                            || t < d.y
                            || r > d.x + d.width
                            || b > d.y + d.height
                    })
            })
        {
            return Err("无法确定屏幕大小。".into());
        }
        Ok(screens)
    }
    pub fn size(&self) -> Pt {
        Pt::new(self.width, self.height) / self.scale
    }
    fn origin(&self) -> Pt {
        Pt::new(self.x, self.y)
    }
    pub(crate) fn work_area(&self) -> (Pt, Pt) {
        if let Some([l, t, r, b]) = self.work {
            (Pt::new(l, t), Pt::new(r, b))
        } else {
            (
                self.origin(),
                self.origin() + Pt::new(self.width, self.height),
            )
        }
    }
    pub(crate) fn nearest(screens: &[Screen], p: Pt) -> usize {
        let mut best = f64::INFINITY;
        let mut index = 0;
        for (i, d) in screens.iter().enumerate() {
            let delta = p - d.origin();
            let score = (-delta)
                .max(delta - Pt::new(d.width, d.height) + Pt::ONE)
                .max(Pt::ZERO)
                .length_squared();
            if score < best {
                best = score;
                index = i;
            }
        }
        index
    }
    pub fn bounds(&self, center: Pt, size: f64) -> Bounds {
        let area = self.size();
        let side = ((size * 0.82).ceil() * 2.).min(area.min_element());
        let pixel = |p: Pt| (p * self.scale + Pt::splat(0.5)).floor() / self.scale;
        let snapped = pixel(center);
        let top = pixel(snapped - Pt::splat(side / 2.)).clamp(Pt::ZERO, area - Pt::splat(side));
        let at = self.origin() + top * self.scale;
        Bounds {
            x: at.x.round() as i32,
            y: at.y.round() as i32,
            side: (side * self.scale).round().max(1.) as i32,
            offset: (snapped - top - Pt::splat(side / 2.)) / side,
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub side: i32,
    pub offset: Pt,
}
impl Bounds {
    pub fn view(self, size: u32, opacity: f32, zoom: f32) -> View {
        View {
            opacity,
            zoom,
            offset: self.offset.as_vec2() * size as f32,
            ..View::new(size, size)
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Sample {
    pub kind: u64,
    pub point: Pt,
    pub buttons: u8,
    pub dy: f64,
    pub stamp: f64,
}
impl Sample {
    fn motion(point: Pt, buttons: u8, stamp: f64) -> Self {
        Self {
            kind: MOTION,
            point,
            buttons,
            dy: 0.,
            stamp,
        }
    }
    pub fn decode(line: &str) -> Option<Self> {
        let mut words = line.split_ascii_whitespace();
        let kind = match words.next()? {
            "1" | "leftDown" => LD,
            "2" | "leftUp" => LU,
            "3" | "rightDown" => RD,
            "4" | "rightUp" => RU,
            "25" | "middleDown" => MD,
            "26" | "middleUp" => MU,
            "22" | "wheel" => WHEEL,
            "wheelX" | "23" => HORIZONTAL,
            "104" | "wheelPrecise" => WHEEL_PRECISE,
            "105" | "wheelPreciseX" => HORIZONTAL_PRECISE,
            "wheelWin" => WHEEL_WIN,
            "wheelWinX" => HORIZONTAL_WIN,
            "100" | "busy" | "systemBusy" => BUSY,
            "103" | "volume" | "volumeChanged" => VOLUME,
            "102" | "volumeInit" => VOLUME_INIT,
            "101" | "typing" => TYPING,
            "5" | "6" | "7" | "27" | "motion" => MOTION,
            "reset" => {
                return Some(Self {
                    kind: 0,
                    ..Self::motion(Pt::ZERO, 0, 0.)
                })
            }
            _ => return None,
        };
        let point = Pt::new(words.next()?.parse().ok()?, words.next()?.parse().ok()?);
        let buttons = words.next()?.parse().ok()?;
        let dy: f64 = words.next()?.parse().ok()?;
        let stamp: f64 = words.next()?.parse().ok()?;
        if words.next().is_some()
            || !point.is_finite()
            || buttons > 7
            || !dy.is_finite()
            || !stamp.is_finite()
        {
            return None;
        }
        Some(Self {
            kind,
            point,
            buttons,
            dy,
            stamp,
        })
    }
}

pub struct Runtime {
    pub player: Player,
    pub screen: usize,
    source: usize,
    last: f64,
    point: Pt,
    buttons: u8,
    clearance: bool,
    display_size: f64,
}
impl Runtime {
    pub fn new(
        screens: &[Screen],
        asset: &Asset,
        prefs: &Prefs,
        cursor: Pt,
        now: f64,
    ) -> Result<Self> {
        Self::seeded(screens, asset, prefs, cursor, now, None, false)
    }
    fn seeded(
        screens: &[Screen],
        asset: &Asset,
        prefs: &Prefs,
        cursor: Pt,
        now: f64,
        seed: Option<u32>,
        trace: bool,
    ) -> Result<Self> {
        if screens.is_empty() {
            return Err("没有可用的显示器".into());
        }
        let source = Screen::nearest(screens, cursor);
        let point = (cursor - screens[source].origin()) / screens[source].scale;
        let pos = Position::from_work(asset.work());
        let screen = if matches!(pos, Position::Fixed(_)) {
            screens
                .iter()
                .position(|d| d.id.to_string() == prefs.screen)
                .unwrap_or(source)
        } else {
            source
        };
        let size = f64::from(prefs.size);
        let origin = pos.initial(screens[screen].size(), point, size);
        let mut player = Player::new(
            asset.work(),
            &asset.model.names,
            &asset.model.durations,
            size,
            origin,
            now,
        )?;
        if trace {
            player.trace = Some(vec![]);
        }
        if let Some(seed) = seed {
            player.seed = seed.max(1)
        }
        player.spawn(point, prefs.fps);
        player.input(MOTION, now, point, 0, 0., source == screen);
        Ok(Self {
            player,
            screen,
            source,
            last: now,
            buttons: 0,
            point: cursor,
            display_size: size,
            clearance: asset.work()["position"].get("clearance").is_some(),
        })
    }
    fn accept(&mut self, screens: &[Screen], sample: Sample, t: f64) {
        if sample.kind & SYSTEM != 0 {
            self.player
                .input(sample.kind, t, Pt::ZERO, 0, sample.dy, true);
            return;
        }
        let source = Screen::nearest(screens, sample.point);
        let d = &screens[source];
        let p = (sample.point - d.origin()) / d.scale;
        if self.source != source {
            self.player.reset(t, true);
            self.source = source;
            if !matches!(self.player.pos, Position::Fixed(_)) {
                self.screen = source;
                self.player.center = if self.clearance && !self.player.trails() {
                    self.player.pos.initial(d.size(), p, self.player.size)
                } else {
                    p
                };
            }
        }
        self.player.input(
            sample.kind,
            t,
            p,
            sample.buttons,
            sample.dy,
            source == self.screen,
        );
        self.point = sample.point;
        self.buttons = sample.buttons;
    }
    pub fn frame(
        &mut self,
        screens: &[Screen],
        cursor: Pt,
        samples: &mut [Sample],
        now: f64,
        fallback: bool,
    ) -> (Pose, Bounds) {
        let now = now.max(self.last);
        if let Some(last) = samples.iter_mut().rev().find(|e| e.kind & SYSTEM == 0) {
            if last.kind == MOTION && self.player.pos.follows() && last.point.fract() == Pt::ZERO {
                last.point = cursor
            }
        } else if fallback && self.point != cursor {
            self.accept(screens, Sample::motion(cursor, self.buttons, now), now)
        }
        // Align the latest sample with this simulation frame. Preserve relative
        // timing within a batch, never rewind the visible character for late input.
        let end = samples.last().map_or(0., |e| e.stamp);
        let mut t = self.last;
        let mut motion = f64::NEG_INFINITY;
        for (i, e) in samples.iter().enumerate() {
            if e.kind == 0 {
                self.player.reset(t, false);
                self.buttons = 0;
                continue;
            }
            t = (now + e.stamp - end).clamp(t, now);
            if e.kind == MOTION {
                if t - motion < 2. && samples.get(i + 1).is_some_and(|n| n.kind == MOTION) {
                    continue;
                }
                motion = t;
            }
            self.accept(screens, *e, t);
        }
        self.last = now;
        let pose = self.player.frame(now);
        let screen = &screens[self.screen];
        let mut bounds = screen.bounds(self.player.center, self.display_size);
        if self.player.elastic() {
            // The window still moves in whole physical pixels, but its
            // transparent surface can carry the fractional remainder.
            let physical = screen.origin() + self.player.center * screen.scale;
            let top = Pt::new(bounds.x as f64, bounds.y as f64);
            bounds.offset = (physical - top) / f64::from(bounds.side) - Pt::splat(0.5);
        }
        (pose, bounds)
    }
}

// Keep timer rounding consistent for the panel and transparent overlay.
pub(crate) fn frame_due(due: f64, now: f64) -> bool {
    now >= due - 1.4
}

pub fn next_frame(due: f64, now: f64, fps: u8) -> f64 {
    let period = 1000. / f64::from(fps);
    (if now - due >= period { now } else { due }) + period
}
#[test]
fn preview_deadlines_follow_the_animation_not_the_poll_rate() {
    for fps in [5, 15, 30] {
        for step in [16., 24., 1000. / 35., 1000. / 60.] {
            let mut due = f64::NEG_INFINITY;
            let mut frames = 0;
            for i in 0..625 {
                let now = (f64::from(i) * step).round();
                if now >= 10000. {
                    break;
                }
                if frame_due(due, now) {
                    frames += 1;
                    due = next_frame(due, now, fps);
                }
            }
            assert_eq!(frames, 10 * i32::from(fps), "{fps} fps, {step} ms timer");
            let resumed = next_frame(due, 65000., fps);
            assert!(
                !frame_due(resumed, 65001.),
                "no catch-up burst after hiding"
            );
        }
    }
}

pub struct Frame {
    pub pose: Pose,
    pub bounds: Bounds,
    pub draw: bool,
    pub rest: bool,
    pub audio: Option<Vec<u8>>,
    pub opacity: f32,
    pub zoom: f32,
}
pub struct Stage {
    pub asset: Asset,
    pub animator: Animator,
    pub run: Option<Runtime>,
    pub seed: Option<u32>,
    pub trace: bool,
    pub prop: crate::prop::Prop,
    zoom: f64,
    fade: f64,
    samples: Vec<Sample>,
    cursor: Pt,
    last_input: f64,
    active: f64,
    due: f64,
    cues: crate::audio::Cues,
    covered: bool,
    dirty: bool,
}
impl Stage {
    pub fn new(asset: Asset) -> Self {
        let animator = asset.animator();
        Self {
            asset,
            animator,
            run: None,
            seed: None,
            trace: false,
            prop: Default::default(),
            zoom: 1.,
            fade: 1.,
            samples: Vec::new(),
            cursor: Pt::NAN,
            last_input: f64::NEG_INFINITY,
            active: f64::NEG_INFINITY,
            due: f64::NEG_INFINITY,
            cues: Default::default(),
            covered: false,
            dirty: false,
        }
    }
    pub fn toggle_prop(&mut self) {
        if self.asset.work().get("prop").is_some() {
            self.prop.show(!self.prop.shown());
        }
    }
    pub fn rebase(&mut self) {
        self.prop.show(false);
        self.zoom = 1.;
        self.fade = 1.;
        self.run = None;
        self.cues.clear();
        self.animator.clear();
        self.cursor = Pt::NAN;
        self.due = f64::NEG_INFINITY;
    }
    pub fn covered(&self) -> bool {
        self.covered
    }
    pub fn cover(&mut self, on: bool) {
        if self.covered == on {
            return;
        }
        self.covered = on;
        if on {
            self.prop.show(false);
        }
        self.dirty = true;
        self.cues.clear();
        self.due = f64::NEG_INFINITY;
    }
    pub fn tick(
        &mut self,
        layout: &[Screen],
        prefs: &Prefs,
        context: u8,
        now: f64,
        packet: &str,
    ) -> Result<Frame> {
        let mut lines = packet.lines();
        let mut head = lines.next().ok_or("缺少鼠标坐标")?.split_ascii_whitespace();
        let mut number = || {
            head.next()
                .and_then(|s| s.parse::<f64>().ok())
                .filter(|n| n.is_finite())
                .ok_or("鼠标坐标无效")
        };
        let cursor = Pt::new(number()?, number()?);
        let moved = cursor != self.cursor;
        self.cursor = cursor;
        if self.run.is_none() {
            self.run = Some(Runtime::seeded(
                layout,
                &self.asset,
                prefs,
                cursor,
                now,
                self.seed,
                self.trace,
            )?);
        }
        self.samples.clear();
        if self.dirty {
            self.samples.push(Sample {
                kind: 0,
                ..Sample::motion(cursor, 0, now)
            });
            self.samples.push(Sample::motion(cursor, 0, now));
            self.dirty = false;
        }
        if !self.covered {
            for sample in lines.filter_map(Sample::decode) {
                if self.samples.len() >= 512 {
                    self.samples.clear();
                    self.samples.push(Sample { kind: 0, ..sample });
                }
                self.samples.push(sample);
                if sample.kind & SYSTEM == 0 {
                    self.last_input = now;
                }
            }
        }
        let active = moved || !self.samples.is_empty();
        if active {
            self.active = now
        }
        let run = self.run.as_mut().unwrap();
        let w = self.asset.work();
        run.player.prop = self
            .prop
            .advance(w, layout, cursor, &self.samples, now, self.seed);
        let ctx = &w["motion"]["context"];
        let dt = crate::motion::interval(((now - run.last) * 0.001).clamp(0., 1.));
        let approach = |value: f64, goal: f64, rate: f64| {
            if rate == 0. {
                goal
            } else {
                // Snapping the last fraction of a pixel also stops the
                // direction leash. Keep the continuous response as authored.
                value + (goal - value) * (1. - (-rate * dt).exp())
            }
        };
        self.zoom = approach(
            self.zoom,
            if context == 2 {
                ctx.num("menuScale", 0.55)
            } else {
                1.
            },
            ctx.num("menuResponse", 0.),
        );
        let target = match context {
            1 => ctx.num("typingOpacity", 0.12),
            2 => ctx.num("menuOpacity", 0.28),
            _ => 1.,
        };
        self.fade = approach(self.fade, target, ctx.num("fadeResponse", 0.));
        run.player.resize(run.display_size, self.zoom);
        let (pose, bounds) = run.frame(
            layout,
            cursor,
            &mut self.samples,
            now,
            self.covered || now - self.last_input > 50.,
        );
        let top = pose.top();
        let (change, audio) = if self.covered {
            (false, None)
        } else {
            self.cues.observe(
                &self.asset,
                pose,
                now,
                if context == 0 { prefs.volume } else { 0 },
            )
        };
        // Preserve the phase of the display clock across early timer wakes.
        // One-shot reactions can draw immediately between scheduled frames.
        let scheduled = frame_due(self.due, now);
        let draw = !self.covered && (scheduled || change);
        if draw {
            if scheduled {
                self.due = next_frame(self.due, now, prefs.fps);
            }
            self.animator
                .animate(&self.asset.model, &self.asset.layers, pose, now);
            self.animator.project(
                &self.asset.model,
                pose,
                &self.asset.anchors,
                &mut run.player.anchors,
            );
        }
        let resting = if self.covered {
            !active
        } else {
            now - self.active >= 2000.
                && !self.prop.moving()
                && (self.fade - target).abs() < 0.001
                && top.looping
                && pose.layers.iter().all(Option::is_none)
                && run.player.program.rules[top.rule].rest
        };
        let opacity = f32::from(prefs.opacity) / 100. * self.fade as f32;
        Ok(Frame {
            pose,
            bounds,
            draw,
            rest: prefs.save_energy && resting,
            audio,
            opacity,
            zoom: self.zoom as f32,
        })
    }
}
