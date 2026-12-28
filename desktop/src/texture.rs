//! The preview, fallback renderer and native GPUs use the same immutable
//! texture levels. A level is generated only once, when the work is loaded.
use glam::{Vec2, Vec4};

pub struct Image {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
    smaller: Vec<Vec<u8>>,
}

impl Image {
    pub(crate) fn new(width: u32, height: u32, rgba: Vec<u8>) -> Self {
        Self {
            width,
            height,
            rgba,
            smaller: vec![],
        }
    }

    pub(crate) fn levels(&self) -> usize {
        1 + self.smaller.len()
    }

    pub(crate) fn level(&self, i: usize) -> (u32, u32, &[u8]) {
        if i == 0 {
            (self.width, self.height, &self.rgba)
        } else {
            (
                (self.width >> i).max(1),
                (self.height >> i).max(1),
                &self.smaller[i - 1],
            )
        }
    }

    pub(crate) fn build_mips(&mut self) {
        loop {
            let (w, h, data) = self.level(self.smaller.len());
            if (w, h) == (1, 1) {
                return;
            }
            let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
            let mut next = Vec::with_capacity((nw * nh * 4) as usize);
            if w % 2 == 0 && h % 2 == 0 {
                // The usual 2x2 box filter needs no per-texel division or
                // area calculation, even for non-power-of-two texture sizes.
                let stride = 4 * w as usize;
                for rows in data.chunks_exact(2 * stride) {
                    let (a, b) = rows.split_at(stride);
                    for (a, b) in a.chunks_exact(8).zip(b.chunks_exact(8)) {
                        for k in 0..4 {
                            let sum = a[k] as u16 + a[k + 4] as u16 + b[k] as u16 + b[k + 4] as u16;
                            next.push(((sum + 2) / 4) as u8);
                        }
                    }
                }
                self.smaller.push(next);
                continue;
            }
            // Area weighting keeps the last row/column and the correct average
            // on odd and one-dimensional textures. w,h are bounded by 4096.
            for y in 0..nh {
                let top = y * h;
                let bottom = top + h;
                for x in 0..nw {
                    let left = x * w;
                    let right = left + w;
                    let mut sum = [0u32; 4];
                    for j in top / nh..bottom.div_ceil(nh) {
                        let dy = bottom.min((j + 1) * nh) - top.max(j * nh);
                        for i in left / nw..right.div_ceil(nw) {
                            let dx = right.min((i + 1) * nw) - left.max(i * nw);
                            let pos = (4 * (j * w + i)) as usize;
                            for k in 0..4 {
                                sum[k] += u32::from(data[pos + k]) * dx * dy;
                            }
                        }
                    }
                    let area = w * h;
                    next.extend(sum.map(|v| ((v + area / 2) / area) as u8));
                }
            }
            self.smaller.push(next);
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Mip {
    Off,
    Nearest,
    Linear,
}

#[derive(Clone, Copy)]
pub struct Texture {
    pub image: usize,
    pub coord: usize,
    pub wrap: [u32; 2],
    pub mag_nearest: bool,
    pub min_nearest: bool,
    pub mip: Mip,
}

impl Texture {
    pub(crate) fn new(image: usize, coord: usize, wrap: [u32; 2], mag: u32, min: u32) -> Self {
        let mip = match min {
            9728 | 9729 => Mip::Off,
            9984 | 9985 => Mip::Nearest,
            _ => Mip::Linear,
        };
        Self {
            image,
            coord,
            wrap,
            mag_nearest: mag == 9728,
            min_nearest: matches!(min, 9728 | 9984 | 9986),
            mip,
        }
    }

    pub(crate) fn sample(self, image: &Image, uv: Vec2, lod: f32) -> Vec4 {
        let nearest = if lod <= 0. {
            self.mag_nearest
        } else {
            self.min_nearest
        };
        let fetch = |level| sample_level(image.level(level), self.wrap, uv, nearest);
        if lod <= 0. || self.mip == Mip::Off {
            return fetch(0);
        }
        let last = image.levels() - 1;
        let lod = lod.min(last as f32);
        if self.mip == Mip::Nearest {
            return fetch(lod.round() as usize);
        }
        let lower = lod as usize;
        if lower == last {
            return fetch(last);
        }
        fetch(lower).lerp(fetch(lower + 1), lod - lower as f32)
    }
}

fn wrap(i: i32, n: i32, mode: u32) -> i32 {
    if (0..n).contains(&i) {
        return i;
    }
    match mode {
        33071 => i.clamp(0, n - 1),
        33648 => {
            let a = i.rem_euclid(2 * n);
            if a < n {
                a
            } else {
                2 * n - a - 1
            }
        }
        _ => i.rem_euclid(n),
    }
}

#[inline]
fn sample_level(level: (u32, u32, &[u8]), modes: [u32; 2], uv: Vec2, nearest: bool) -> Vec4 {
    let (w, h, bytes) = (level.0 as i32, level.1 as i32, level.2);
    let p = uv.clamp(Vec2::splat(-100000.), Vec2::splat(100000.)) * Vec2::new(w as f32, h as f32);
    let get = |x: i32, y: i32| {
        let i = 4 * (y * w + x) as usize;
        let a = &bytes[i..i + 4];
        Vec4::new(a[0] as f32, a[1] as f32, a[2] as f32, a[3] as f32) * (1. / 255.)
    };
    if nearest || (w == 1 && h == 1) {
        return get(
            wrap(p.x.floor() as i32, w, modes[0]),
            wrap(p.y.floor() as i32, h, modes[1]),
        );
    }
    let p = p - Vec2::splat(0.5);
    let f = p.floor();
    let d = p - f;
    let (x, y) = (f.x as i32, f.y as i32);
    let (x0, x1) = (wrap(x, w, modes[0]), wrap(x + 1, w, modes[0]));
    let (y0, y1) = (wrap(y, h, modes[1]), wrap(y + 1, h, modes[1]));
    get(x0, y0)
        .lerp(get(x1, y0), d.x)
        .lerp(get(x0, y1).lerp(get(x1, y1), d.x), d.y)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn strip(width: u32, height: u32, values: &[u8]) -> Image {
        let mut image = Image::new(
            width,
            height,
            values.iter().flat_map(|&v| [v, 0, 0, 255]).collect(),
        );
        image.build_mips();
        image
    }
    #[test]
    fn even_reduction_rounds_each_channel_and_continues_with_odd_sizes() {
        let mut image = Image::new(
            2,
            2,
            vec![0, 2, 3, 253, 1, 2, 3, 254, 1, 2, 3, 255, 0, 2, 4, 255],
        );
        image.build_mips();
        assert_eq!(image.level(1).2, &[1, 2, 3, 254]);
        let image = strip(6, 2, &[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 252, 252]);
        assert_eq!(image.level(1).0, 3);
        assert_eq!(image.level(2).2, &[42, 0, 0, 255]);
    }

    #[test]
    fn odd_and_thin_images_preserve_all_texels() {
        // The middle texel contributes half to each side in a 5-to-2 reduction.
        let mut image = strip(5, 1, &[0, 0, 100, 200, 200]);
        assert_eq!(image.level(1), (2, 1, &[20, 0, 0, 255, 180, 0, 0, 255][..]));
        assert_eq!(image.level(2), (1, 1, &[100, 0, 0, 255][..]));
        image.build_mips();
        assert_eq!(image.levels(), 3);
        assert_eq!(strip(1, 3, &[0, 0, 255]).level(1).2, &[85, 0, 0, 255]);
        assert_eq!(
            strip(3, 3, &[0, 0, 0, 0, 0, 0, 0, 0, 252]).level(1).2,
            &[28, 0, 0, 255]
        );
        assert_eq!(strip(1, 1, &[7]).levels(), 1);
    }

    #[test]
    fn minification_uses_the_selected_gltf_filter_and_magnification_is_independent() {
        let image = strip(2, 1, &[0, 254]);
        // texel 0 with nearest sampling, one quarter of texel 1 with bilinear.
        let uv = Vec2::new(0.375, 0.5);
        for (min, at_quarter, at_one) in [
            (9728, 0., 0.),
            (9729, 63.5, 63.5),
            (9984, 0., 127.),
            (9985, 63.5, 127.),
            (9986, 31.75, 127.),
            (9987, 79.375, 127.),
        ] {
            let t = Texture::new(0, 0, [10497; 2], 9728, min);
            for (lod, expected) in [(0., 0.), (0.25, at_quarter), (1., at_one), (100., at_one)] {
                let c = t.sample(&image, uv, lod);
                assert!(
                    (c.x * 255. - expected).abs() < 1e-4,
                    "min={min},lod={lod},c={c:?}"
                );
                assert_eq!(c.w, 1.);
            }
        }
    }

    #[test]
    fn texel_centres_and_wrap_modes_hold_on_both_sides_of_the_seam() {
        let image = strip(2, 1, &[0, 255]);
        for (mode, before, after, border) in [
            (10497, 1., 0., 0.5),
            (33071, 0., 1., 0.),
            (33648, 0., 1., 0.),
        ] {
            let t = Texture::new(0, 0, [mode; 2], 9729, 9987);
            let at = |u| t.sample(&image, Vec2::new(u, 0.5), 0.).x;
            assert_eq!([at(-0.25), at(1.25), at(0.)], [before, after, border]);
            assert_eq!([at(0.25), at(0.75)], [0., 1.]);
        }
    }
}
