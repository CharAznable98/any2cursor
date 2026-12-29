//! Optional desktop prop. All distances and rates in the manifest are logical
//! pixels. The independent surface uses native desktop coordinates, including
//! negative monitor origins. No work can spawn a window without a tray action.
use crate::{
    host::{Sample, Screen},
    library::Asset,
    rules::{button, LD, LU, MD, MU, RD, RU, SYSTEM},
    schedule, Fields, Result,
};
use glam::DVec2 as Pt;
use serde_json::Value;

pub const TEXELS: usize = 128;

pub(crate) fn validate(p: &Value) -> Result<()> {
    if p.is_null() {
        return Ok(());
    }
    if p.num("radius", 0.) * 2. > p.num("size", 0.) {
        return Err("/prop/radius · 半径不能超过道具尺寸的一半".into());
    }
    if p["grabButton"].as_str().unwrap_or("left") == p["dismissButton"].as_str().unwrap_or("right")
    {
        return Err("/prop/grabButton · 抓取和收起不能共用一个按键".into());
    }
    for k in ["launchX", "launchY"] {
        if p[k][0].as_f64() > p[k][1].as_f64() {
            return Err(format!("/prop/{k} · 初速度下界不能大于上界"));
        }
    }
    Ok(())
}

#[derive(Clone, Copy, Debug)]
pub struct Reading {
    pub held: bool,
    pub distance: f64,
    pub speed: f64,
}

#[derive(Debug)]
pub struct Body {
    pub center: Pt,
    pub velocity: Pt,
    pub held: bool,
    pub spin: f64,
    pub scale: f64,
    pointer: Pt,
    launched_at: f64,
    last: f64,
    pressed: bool,
}
impl Body {
    fn launch(p: &Value, point: Pt, scale: f64, now: f64, seed: &mut u32) -> Self {
        let mut draw = |k: &str, a: f64, b: f64| {
            let min = p[k][0].as_f64().unwrap_or(a);
            let max = p[k][1].as_f64().unwrap_or(b);
            min + (max - min) * schedule::choose(seed, 1 << 24) as f64 / 16777216.
        };
        let speed = Pt::new(draw("launchX", 120., 320.), draw("launchY", -120., 120.));
        let direction = if schedule::choose(seed, 2) == 0 {
            1.
        } else {
            -1.
        };
        Self {
            center: point,
            velocity: speed * Pt::new(direction, 1.) * scale,
            held: false,
            spin: 0.,
            scale,
            pointer: point,
            launched_at: now,
            last: now,
            pressed: false,
        }
    }
    pub fn moving(&self) -> bool {
        self.held || self.velocity != Pt::ZERO
    }
    pub fn reading(&self) -> Reading {
        Reading {
            held: self.held,
            speed: self.velocity.length() / self.scale,
            distance: self.center.distance(self.pointer) / self.scale,
        }
    }
    fn update(
        &mut self,
        p: &Value,
        screens: &[Screen],
        point: Pt,
        samples: &[Sample],
        now: f64,
    ) -> bool {
        let s = self.scale;
        let r = p.num("radius", 1.) * s;
        let mask = button(p.text("grabButton")).unwrap_or(1);
        let dismiss = button(p.text("dismissButton")).unwrap_or(2);
        let down = |key| match key {
            1 => LD,
            2 => RD,
            _ => MD,
        };
        let up = match mask {
            1 => LU,
            2 => RU,
            _ => MU,
        };
        let mut released = false;
        for e in samples.iter().filter(|e| e.kind & SYSTEM == 0) {
            if e.kind == 0 {
                self.held = false;
                self.pressed = false;
                self.pointer = point;
                continue;
            }
            // The input helper can deliver a menu click after the first draw.
            // Compare capture time, not delivery time. No grace period: a
            // genuine grab immediately after launch must still work.
            if e.stamp <= self.launched_at {
                continue;
            }
            self.pressed = e.buttons & mask != 0;
            if self.center.distance(e.point) <= r {
                if e.kind == down(dismiss) {
                    return false;
                }
                if e.kind == down(mask) {
                    self.held = true;
                    self.velocity = Pt::ZERO;
                    self.pointer = e.point;
                }
            }
            if self.held && (e.kind == up || !self.pressed) {
                self.held = false;
                released = true
            }
        }
        let dt = ((now - self.last) * 0.001).clamp(0., 0.1);
        self.last = now;
        let pointer_velocity = if dt > 0. {
            (point - self.pointer) / dt
        } else {
            Pt::ZERO
        };
        self.pointer = point;
        let rolling = p.num("spinFactor", 1.) / r;
        if self.held {
            if dt > 0. {
                self.velocity = self.velocity.lerp(pointer_velocity, p.num("dragGain", 0.5))
            }
            self.spin += (point.x - self.center.x) * rolling;
            self.center = point;
        } else if released {
            self.velocity = self.velocity.clamp_length_max(p.num("maxSpeed", 1200.) * s);
        } else {
            let offset = self.center - point;
            let speed = pointer_velocity.length();
            let distance = offset.length();
            if !self.pressed
                && distance < r + p.num("hitMargin", 0.) * s
                && speed > p.num("hitSpeed", 300.) * s
            {
                let push = (p.num("hitLimit", 800.) * s).min(speed * p.num("hitGain", 0.));
                if push > 0. {
                    self.velocity = (offset / distance.max(1.) * p.num("hitBias", 0.)
                        + pointer_velocity / speed)
                        * push;
                }
            }
            self.center += self.velocity * dt;
            self.spin += self.velocity.x * dt * rolling;
            self.velocity *= (-p.num("damping", 2.) * dt).exp();
            if self.velocity.length() < p.num("stopSpeed", 2.) * s {
                self.velocity = Pt::ZERO
            }
            let (lo, hi) = screens[Screen::nearest(screens, self.center)].work_area();
            let radius = Pt::splat(r).min((hi - lo) * 0.5);
            let edge = self.center.clamp(lo + radius, hi - radius);
            for i in 0..2 {
                if edge[i] != self.center[i] {
                    self.velocity[i] = self.velocity[i].abs().copysign(edge[i] - self.center[i])
                        * p.num("bounce", 0.5);
                }
            }
            self.center = edge;
        }
        true
    }
}

#[derive(Default)]
pub struct Prop {
    pub body: Option<Body>,
    launch: bool,
    seed: u32,
    cached: Option<(usize, f64)>,
    pixels: Vec<u8>,
}

pub struct Surface<'a> {
    pub x: i32,
    pub y: i32,
    pub side: i32,
    pub pixels: usize,
    pub interactive: bool,
    pub changed: bool,
    pub bgra: &'a [u8],
}
impl Prop {
    pub fn shown(&self) -> bool {
        self.launch || self.body.is_some()
    }
    pub fn show(&mut self, on: bool) {
        if !on {
            self.body = None;
            self.cached = None
        }
        self.launch = on && self.body.is_none();
    }
    pub fn moving(&self) -> bool {
        self.body.as_ref().is_some_and(Body::moving)
    }
    pub(crate) fn advance(
        &mut self,
        work: &Value,
        screens: &[Screen],
        point: Pt,
        samples: &[Sample],
        now: f64,
        seed: Option<u32>,
    ) -> Option<Reading> {
        let p = work.get("prop")?;
        if self.launch {
            self.launch = false;
            if self.seed == 0 {
                self.seed = seed.unwrap_or_else(schedule::seed).max(1)
            }
            let scale = screens[Screen::nearest(screens, point)].scale;
            let body = Body::launch(p, point, scale, now, &mut self.seed);
            // This batch predates the new surface. The click that chose the
            // tray item must not grab or dismiss a just-launched prop.
            return Some(self.body.insert(body).reading());
        }
        let body = self.body.as_mut()?;
        if !body.update(p, screens, point, samples, now) {
            self.show(false);
            return None;
        }
        Some(body.reading())
    }

    pub fn surface(&mut self, asset: &Asset, density: usize) -> Option<Surface<'_>> {
        let body = self.body.as_ref()?;
        let p = &asset.work()["prop"];
        let side = (p.num("size", 0.) * body.scale).round().clamp(1., 512.) as usize;
        let pixels = (side * density.clamp(1, 2)).min(512);
        let changed = self.cached != Some((pixels, body.spin));
        if changed {
            let sprites = &asset.media.sprites;
            let image = &sprites.get(p.text("file"))?.bgra;
            let back = sprites.get(p.text("backdrop")).map(|s| s.bgra.as_slice());
            self.pixels.resize(pixels * pixels * 4, 0);
            paint(&mut self.pixels, pixels, image, back, body.spin);
            self.cached = Some((pixels, body.spin));
        }
        let origin = (body.center - Pt::splat(side as f64 * 0.5)).round();
        Some(Surface {
            changed,
            x: origin.x as i32,
            y: origin.y as i32,
            side: side as i32,
            pixels,
            interactive: body.held || body.reading().distance <= p.num("radius", 0.),
            bgra: &self.pixels,
        })
    }
}

// Interpolate premultiplied color and alpha together. Unrotated decorations
// (a contact shadow, for example) stay registered with the prop's center.
fn paint(out: &mut [u8], side: usize, image: &[u8], back: Option<&[u8]>, spin: f64) {
    use glam::Vec4;
    let (sn, cs) = (spin as f32).sin_cos();
    let sample = |data: &[u8], x: f32, y: f32| {
        let max = (TEXELS - 1) as f32;
        let (x, y) = (x + 0.5 * max, y + 0.5 * max);
        if x < 0. || y < 0. || x > max || y > max {
            return Vec4::ZERO;
        }
        let at = |i: usize, j: usize| {
            let k = 4 * (j * TEXELS + i);
            Vec4::new(
                data[k] as f32,
                data[k + 1] as f32,
                data[k + 2] as f32,
                data[k + 3] as f32,
            )
        };
        let (i, j) = (x as usize, y as usize);
        let next = (i + 1).min(TEXELS - 1);
        let row = |j| at(i, j).lerp(at(next, j), x - i as f32);
        row(j).lerp(row((j + 1).min(TEXELS - 1)), y - j as f32)
    };
    let offset = |i: usize| ((i as f32 + 0.5) / side as f32 - 0.5) * TEXELS as f32;
    for (k, px) in out.chunks_exact_mut(4).enumerate() {
        let (x, y) = (offset(k % side), offset(k / side));
        let mut col = sample(image, x * cs + y * sn, y * cs - x * sn);
        if let Some(b) = back {
            col += sample(b, x, y) * (1. - col.w / 255.);
        }
        px.copy_from_slice(&col.to_array().map(|v| v.round() as u8));
    }
}
