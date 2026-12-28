//! Shared camera, materials and CPU fallback for small transparent surfaces.
//! The native GPU adapters consume the same attributes and bone palettes.
use crate::{
    animation::Animator,
    model::{xyz, Material, Model, Texture},
    player::Pose,
    Result,
};
use glam::{Mat4, Vec2, Vec3, Vec4};
use std::{f32::consts::PI, io::Write};
#[derive(Clone, Copy)]
pub struct View {
    pub width: u32,
    pub height: u32,
    pub extent: f32,
    pub offset: Vec2,
    pub opacity: f32,
    pub tilt: f32,
    pub zoom: f32,
}
impl View {
    pub fn new(w: u32, h: u32) -> Self {
        Self {
            width: w,
            height: h,
            extent: 1.64,
            offset: Vec2::ZERO,
            opacity: 1.,
            tilt: 0.29f32.atan2(4.),
            zoom: 1.,
        }
    }
    pub fn preview(w: u32, h: u32) -> Self {
        Self {
            extent: 1.234,
            ..Self::new(w, h)
        }
    }
    pub fn transform(self, m: &Model, p: Pose) -> Mat4 {
        let sign = if p.top().mirror { -1. } else { 1. };
        let camera = p.motion.view;
        Mat4::from_rotation_x(camera.tilt.unwrap_or(self.tilt))
            * Mat4::from_rotation_y(p.yaw as f32)
            * Mat4::from_scale(Vec3::new(sign, 1., 1.) / camera.size.unwrap_or(m.size))
            * Mat4::from_translation(-camera.center.unwrap_or(m.center))
    }
    pub fn clip(self) -> [f32; 4] {
        let (w, h) = (self.width as f32, self.height as f32);
        let scale = self.zoom * 2. / self.extent;
        [
            scale * h / w,
            scale,
            self.offset.x * 2. / w,
            -self.offset.y * 2. / h,
        ]
    }
}
#[derive(Clone, Copy)]
#[repr(C)]
pub struct Constants {
    pub view: [f32; 16],
    pub clip: [f32; 4],
    pub base: [f32; 4],
    pub emission: [f32; 4],
    pub pbr: [f32; 4],
    pub options: [f32; 4],
}
impl Constants {
    pub fn from(view: View, model: &Model, pose: Pose, mat: &Material) -> Self {
        let flags = mat
            .maps
            .iter()
            .enumerate()
            .fold(0u32, |mask, (i, t)| mask | ((t.is_some() as u32) << i));
        Self {
            view: view.transform(model, pose).to_cols_array(),
            clip: view.clip(),
            base: mat.base.into(),
            emission: mat.emission.extend(mat.alpha).into(),
            pbr: [mat.metallic, mat.roughness, mat.normal_scale, mat.occlusion],
            options: [
                flags as f32,
                view.opacity,
                if mat.double_sided { 1. } else { 0. },
                if pose.top().mirror { -1. } else { 1. },
            ],
        }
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
fn tex(model: &Model, t: Texture, uv: Vec2) -> Vec4 {
    let image = &model.images[t.image];
    let w = image.width as i32;
    let h = image.height as i32;
    let p = uv.clamp(Vec2::splat(-100000.), Vec2::splat(100000.)) * Vec2::new(w as f32, h as f32)
        - Vec2::splat(0.5);
    let get = |x, y| {
        let i = 4 * (wrap(y, h, t.wrap[1]) * w + wrap(x, w, t.wrap[0])) as usize;
        let a = &image.rgba[i..i + 4];
        Vec4::new(a[0] as f32, a[1] as f32, a[2] as f32, a[3] as f32) * (1. / 255.)
    };
    if t.nearest {
        return get(p.x.round() as i32, p.y.round() as i32);
    }
    let f = p.floor();
    let d = p - f;
    let (x, y) = (f.x as i32, f.y as i32);
    get(x, y)
        .lerp(get(x + 1, y), d.x)
        .lerp(get(x, y + 1).lerp(get(x + 1, y + 1), d.x), d.y)
}
#[derive(Clone, Copy, Default)]
struct Out {
    screen: Vec3,
    normal: Vec3,
    tangent: Vec4,
    uv: Vec4,
    aux: Vec4,
    eu: Vec2,
    color: Vec4,
}
impl Out {
    #[inline]
    fn interpolate(v: &[Self], tri: &[u32], y: f32, z: f32, depth: f32) -> Self {
        let (a, b, c) = (
            &v[tri[0] as usize],
            &v[tri[1] as usize],
            &v[tri[2] as usize],
        );
        let x = 1. - y - z;
        macro_rules! blend {
            ($key:ident) => {
                a.$key * x + b.$key * y + c.$key * z
            };
        }
        Self {
            screen: Vec3::new(0., 0., depth),
            normal: blend!(normal),
            tangent: blend!(tangent),
            uv: blend!(uv),
            aux: blend!(aux),
            eu: blend!(eu),
            color: blend!(color),
        }
    }
}
#[derive(Clone, Copy, Default)]
struct Hit {
    mesh: u16,
    back: bool,
    triangle: u32,
    y: f32,
    z: f32,
}
#[inline]
fn opaque(pixel: &mut [u8], color: Vec4) {
    pixel.copy_from_slice(&[
        (color.x * 255. + 0.5) as u8,
        (color.y * 255. + 0.5) as u8,
        (color.z * 255. + 0.5) as u8,
        255,
    ]);
}
fn linear(s: Vec3) -> Vec3 {
    let f = |v: f32| {
        if v < 0.04045 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    Vec3::new(f(s.x), f(s.y), f(s.z))
}
fn srgb(s: Vec3) -> Vec3 {
    let f = |v: f32| {
        if v < 0.0031308 {
            12.92 * v
        } else {
            1.055 * v.powf(1. / 2.4) - 0.055
        }
    };
    Vec3::new(f(s.x), f(s.y), f(s.z)).clamp(Vec3::ZERO, Vec3::ONE)
}
struct Light {
    dir: Vec3,
    h: Vec3,
    radiance: Vec3,
    f: f32,
}
struct Studio {
    lights: [Light; 3],
    sky: Vec3,
    ground: Vec3,
    up: Vec3,
}
impl Studio {
    fn new(tilt: f32) -> Self {
        let view = Mat4::from_rotation_x(tilt);
        let color = |n: u32| {
            linear(Vec3::new((n >> 16) as f32, ((n >> 8) & 255) as f32, (n & 255) as f32) / 255.)
        };
        let key = |x, y, z, hex, intensity| {
            let dir = view.transform_vector3(Vec3::new(x, y, z).normalize());
            let h = (dir + Vec3::Z).normalize();
            Light {
                dir,
                h,
                radiance: color(hex) * intensity,
                f: (1. - h.z).powi(5),
            }
        };
        Self {
            lights: [
                key(-2.1, 2.8, 2.7, 0xfff2de, 1.84),
                key(2., 0.6, 2.25, 0xe7f1ff, 0.85),
                key(1., 2., -1.7, 0xfff5dc, 1.85),
            ],
            sky: color(0xfffbf8) * 1.92,
            ground: color(0xffe3dd) * 1.92,
            up: view.transform_vector3(Vec3::Y),
        }
    }
    fn shade(&self, m: &Model, mat: &Material, p: Out, back: bool) -> Option<Vec4> {
        let uv = p.uv;
        let mut albedo = p.color * mat.base;
        if let Some(t) = mat.maps[0] {
            let c = tex(m, t, Vec2::new(uv.x, uv.y));
            albedo *= linear(c.truncate()).extend(c.w);
        }
        if mat.alpha >= 0. && albedo.w < mat.alpha {
            return None;
        }
        let mut n = p.normal.normalize_or_zero();
        if let Some(t) = mat.maps[1] {
            let v = tex(m, t, Vec2::new(uv.z, uv.w)).truncate() * 2. - Vec3::ONE;
            let x = p.tangent.truncate().normalize_or_zero();
            let y = n.cross(x) * p.tangent.w;
            n = (n * v.z + (x * v.x + y * v.y) * mat.normal_scale).normalize_or_zero();
        }
        if back {
            n = -n;
        }
        if n == Vec3::ZERO {
            n = Vec3::Z;
        }
        let mut metal = mat.metallic;
        let mut rough = mat.roughness;
        if let Some(t) = mat.maps[2] {
            let a = tex(m, t, Vec2::new(p.aux.x, p.aux.y));
            metal *= a.z;
            rough *= a.y;
        }
        let mut light = self.ground.lerp(self.sky, 0.5 + 0.5 * n.dot(self.up));
        if let Some(t) = mat.maps[3] {
            light *= 1. + mat.occlusion * (tex(m, t, Vec2::new(p.aux.z, p.aux.w)).x - 1.);
        }
        let base = albedo.truncate();
        let diffuse = base * ((1. - metal) / PI);
        let f0 = Vec3::splat(0.04).lerp(base, metal);
        let a = rough.max(0.0525).powi(4);
        let nv = n.z.max(0.);
        let mut specular = Vec3::ZERO;
        for l in &self.lights {
            let nl = n.dot(l.dir).max(0.);
            if nl == 0. {
                continue;
            }
            let nh = n.dot(l.h).max(0.);
            let d = a / (PI * (1. + nh * nh * (a - 1.)).powi(2)).max(1e-8);
            let g = 0.5
                / (nl * (nv * nv * (1. - a) + a).sqrt() + nv * (nl * nl * (1. - a) + a).sqrt())
                    .max(1e-6);
            let li = l.radiance * nl;
            light += li;
            specular += li * f0.lerp(Vec3::ONE, l.f) * (d * g);
        }
        let mut lit = mat.emission;
        if let Some(t) = mat.maps[4] {
            lit *= linear(tex(m, t, p.eu).truncate());
        }
        let color = srgb(diffuse * light + specular + lit);
        Some(color.extend(if mat.alpha == -1. {
            albedo.w.clamp(0., 1.)
        } else {
            1.
        }))
    }
}
/// Straight sRGB RGBA for PNG files. The platform presentation helpers convert
/// to premultiplied BGRA only when a native fallback surface is actually needed.
#[derive(Default)]
pub struct Raster {
    pub width: usize,
    pub height: usize,
    pub pixels: Vec<u8>,
    depth: Vec<f32>,
    vertices: Vec<Out>,
    transforms: Vec<Mat4>,
    hits: Vec<Hit>,
    offsets: Vec<usize>,
}
impl Raster {
    pub fn draw(&mut self, m: &Model, a: &Animator, pose: Pose, view: View) {
        let (w, h) = (view.width as usize, view.height as usize);
        if w == 0 || h == 0 || w > 4096 || h > 4096 {
            return;
        }
        self.width = w;
        self.height = h;
        self.pixels.resize(w * h * 4, 0);
        self.pixels.fill(0);
        self.depth.resize(w * h, 0.);
        self.depth.fill(f32::NEG_INFINITY);
        let view_mat = view.transform(m, pose);
        let s = h as f32 * view.zoom / view.extent;
        let ctr = Vec3::new(
            w as f32 * 0.5 + view.offset.x,
            h as f32 * 0.5 + view.offset.y,
            0.,
        );
        let light = Studio::new(view.tilt);
        // Opaque triangles can settle depth before sampling textures and
        // evaluating lighting. Bound the auxiliary storage, and preserve the
        // exact draw order for alpha tests, blending, lines and points.
        let n: usize = m.meshes.iter().map(|p| p.vertices.len()).sum();
        let defer = w * h <= 512 * 512
            && n <= 65536
            && m.meshes
                .iter()
                .all(|p| p.material.alpha == -2. && p.topology == 2);
        self.vertices.clear();
        self.offsets.clear();
        if defer {
            self.hits.resize(w * h, Hit::default());
            self.vertices.reserve(n);
        }
        for (k, mesh) in m.meshes.iter().enumerate() {
            let v = a.vertices(k, mesh);
            if !defer {
                self.vertices.clear();
            }
            let offset = self.vertices.len();
            self.offsets.push(offset);
            self.vertices.reserve(v.len());
            self.transforms.clear();
            self.transforms
                .extend(a.palette(mesh).iter().map(|bone| view_mat * *bone));
            for item in v {
                let mat = if item.weights == [1., 0., 0., 0.] {
                    self.transforms[item.joints[0] as usize]
                } else {
                    view_mat * a.skin(mesh, item)
                };
                let pos = mat.transform_point3(xyz(item.p));
                self.vertices.push(Out {
                    screen: pos * Vec3::new(s, -s, 1.) + ctr,
                    normal: mat.transform_vector3(xyz(item.n)).normalize_or_zero(),
                    tangent: mat
                        .transform_vector3(xyz(item.t))
                        .normalize_or_zero()
                        .extend(item.t[3]),
                    uv: item.uv.into(),
                    aux: item.aux.into(),
                    eu: Vec2::new(item.p[3], item.n[3]),
                    color: item.color.into(),
                });
            }
            let mat = &mesh.material;
            let write = |i: usize, p: Out, back: bool, z: &mut [f32], pixels: &mut [u8]| {
                if p.screen.z < z[i] {
                    return;
                }
                let Some(val) = light.shade(m, mat, p, back) else {
                    return;
                };
                if val.w <= 0. {
                    return;
                }
                let pixel = &mut pixels[i * 4..i * 4 + 4];
                if val.w == 1. && mat.alpha != -1. {
                    opaque(pixel, val);
                    z[i] = p.screen.z;
                    return;
                }
                let alpha = val.w;
                let old = (1. - alpha) * pixel[3] as f32 / 255.;
                let total = alpha + old;
                for j in 0..3 {
                    pixel[j] =
                        ((255. * val[j] * alpha + old * pixel[j] as f32) / total + 0.5) as u8;
                }
                pixel[3] = (total * 255. + 0.5) as u8;
                if mat.alpha != -1. {
                    z[i] = p.screen.z;
                }
            };
            if mesh.topology != 2 {
                for pair in mesh.indices.chunks(mesh.topology as usize + 1) {
                    let p = self.vertices[pair[0] as usize];
                    let d = self.vertices[*pair.last().unwrap() as usize].screen - p.screen;
                    let len = (d.truncate().length().ceil() as usize).clamp(1, 8192);
                    for k in 0..=len {
                        let q = p.screen + d * (k as f32 / len as f32);
                        if q.x >= 0. && q.y >= 0. && q.x < w as f32 && q.y < h as f32 {
                            write(
                                q.y as usize * w + q.x as usize,
                                Out { screen: q, ..p },
                                false,
                                &mut self.depth,
                                &mut self.pixels,
                            );
                        }
                    }
                }
                continue;
            }
            let vertices = &self.vertices[offset..];
            for (index, tri) in mesh.indices.chunks_exact(3).enumerate() {
                let [a, b, c] = [
                    &vertices[tri[0] as usize],
                    &vertices[tri[1] as usize],
                    &vertices[tri[2] as usize],
                ];
                let (p, q, r) = (
                    a.screen.truncate(),
                    b.screen.truncate(),
                    c.screen.truncate(),
                );
                let edge = q - p;
                let side = r - p;
                let area = edge.perp_dot(side);
                let back = (area > 0.) != pose.top().mirror;
                if !area.is_finite() || area.abs() < 1e-7 || back && !mat.double_sided {
                    continue;
                }
                let min = p.min(q).min(r).ceil() - Vec2::ONE;
                let max = p.max(q).max(r).ceil();
                let x0 = min.x as usize;
                let x1 = (max.x as usize).min(w);
                let y1 = (max.y as usize).min(h);
                if x0 >= x1 {
                    continue;
                }
                let inv = 1. / area;
                for y in min.y as usize..y1 {
                    for x in x0..x1 {
                        let o = Vec2::new(x as f32 + 0.5, y as f32 + 0.5) - p;
                        let v = o.perp_dot(side) * inv;
                        let z = edge.perp_dot(o) * inv;
                        let u = 1. - v - z;
                        if u < -1e-5 || v < -1e-5 || z < -1e-5 {
                            continue;
                        }
                        let i = y * w + x;
                        let depth = a.screen.z * u + b.screen.z * v + c.screen.z * z;
                        if depth < self.depth[i] {
                            continue;
                        }
                        if defer {
                            self.depth[i] = depth;
                            self.hits[i] = Hit {
                                mesh: k as u16,
                                back,
                                triangle: (index * 3) as u32,
                                y: v,
                                z,
                            };
                            continue;
                        }
                        let point = Out::interpolate(vertices, tri, v, z, depth);
                        write(i, point, back, &mut self.depth, &mut self.pixels);
                    }
                }
            }
        }
        if defer {
            for (i, &depth) in self.depth.iter().enumerate() {
                if depth == f32::NEG_INFINITY {
                    continue;
                }
                let hit = self.hits[i];
                let index = hit.mesh as usize;
                let mesh = &m.meshes[index];
                let point = Out::interpolate(
                    &self.vertices[self.offsets[index]..],
                    &mesh.indices[hit.triangle as usize..],
                    hit.y,
                    hit.z,
                    depth,
                );
                if let Some(color) = light.shade(m, &mesh.material, point, hit.back) {
                    opaque(&mut self.pixels[i * 4..i * 4 + 4], color);
                }
            }
        }
        if view.opacity < 1. {
            for a in self.pixels.iter_mut().skip(3).step_by(4) {
                *a = (*a as f32 * view.opacity).round() as u8;
            }
        }
    }
    pub fn png(&self, file: impl Write) -> Result<()> {
        let mut enc = png::Encoder::new(file, self.width as u32, self.height as u32);
        enc.set_color(png::ColorType::Rgba);
        enc.set_depth(png::BitDepth::Eight);
        enc.write_header()
            .and_then(|mut f| f.write_image_data(&self.pixels))
            .map_err(|e| e.to_string())
    }
}
