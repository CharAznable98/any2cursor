//! Shared camera, materials and CPU fallback for small transparent surfaces.
//! The native GPU adapters consume the same attributes and bone palettes.
use crate::{
    animation::Animator,
    model::{xyz, Material, Mip, Model},
    player::Pose,
    Result,
};
use glam::{Mat4, UVec4, Vec2, Vec3, Vec4};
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
    fn coords(self, map: usize) -> Vec2 {
        match map {
            0 => self.uv.truncate().truncate(),
            1 => Vec2::new(self.uv.z, self.uv.w),
            2 => self.aux.truncate().truncate(),
            3 => Vec2::new(self.aux.z, self.aux.w),
            _ => self.eu,
        }
    }
    // The camera is orthographic, so UV derivatives are constant over a
    // triangle. Compute them once, in texels per physical screen pixel.
    fn lod(m: &Model, mat: &Material, v: [&Self; 3], edge: Vec2, side: Vec2, inv: f32) -> [f32; 5] {
        let mut levels = [0.; 5];
        for (i, map) in mat.maps.iter().enumerate() {
            let Some(t) = map else { continue };
            if t.mip == Mip::Off && t.mag_nearest == t.min_nearest {
                continue;
            }
            let img = &m.images[t.image];
            let dims = Vec2::new(img.width as f32, img.height as f32);
            let origin = v[0].coords(i);
            let b = (v[1].coords(i) - origin) * dims;
            let c = (v[2].coords(i) - origin) * dims;
            let dx = (b * side.y - c * edge.y) * inv;
            let dy = (c * edge.x - b * side.x) * inv;
            let rho2 = dx.length_squared().max(dy.length_squared());
            if rho2 > 1. {
                levels[i] = 0.5 * rho2.log2();
            }
        }
        levels
    }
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
// A rotated four-sample grid, matching the coverage pattern used by D3D.
// Keep only the winning primitive per sample. Equal IDs share one shading
// evaluation at their centroid, so interior pixels still cost one texture lookup.
const SX: Vec4 = Vec4::new(0.375, 0.875, 0.125, 0.625);
const SY: Vec4 = Vec4::new(0.125, 0.375, 0.625, 0.875);
#[derive(Clone, Copy)]
struct Coverage {
    depth: Vec4,
    faces: UVec4,
}
impl Coverage {
    const EMPTY: Self = Self {
        depth: Vec4::NEG_INFINITY,
        faces: UVec4::ZERO,
    };
    // A loaded work has <=512 primitives and <=1,200,000 triangles
    // per primitive, including expanded strips. Zero denotes background.
    fn key(mesh: usize, triangle: usize) -> u32 {
        ((mesh as u32) << 22) | (triangle as u32 + 1)
    }
    fn unpack(key: u32) -> (usize, usize) {
        ((key >> 22) as usize, (key & ((1 << 22) - 1)) as usize - 1)
    }
    #[inline]
    fn test(&mut self, face: u32, v: Vec4, z: Vec4, depth: Vec3) {
        let u = Vec4::ONE - v - z;
        let inside = u.min(v).min(z).cmpge(Vec4::splat(-1e-5));
        if !inside.any() {
            return;
        }
        let d = u * depth.x + v * depth.y + z * depth.z;
        let visible = inside & d.cmpge(self.depth);
        if !visible.any() {
            return;
        }
        self.depth = Vec4::select(visible, d, self.depth);
        self.faces = UVec4::select(
            <[bool; 4]>::from(visible).into(),
            UVec4::splat(face),
            self.faces,
        );
    }
    fn resolve(self, corner: Vec2, mut shade: impl FnMut(usize, usize, Vec2) -> Vec3) -> [u8; 4] {
        if self.faces == UVec4::splat(self.faces.x) {
            let (mesh, tri) = Self::unpack(self.faces.x);
            let c = shade(mesh, tri, corner + Vec2::splat(0.5)) * 255. + Vec3::splat(0.5);
            return [c.x as u8, c.y as u8, c.z as u8, 255];
        }
        let mut rgb = Vec3::ZERO;
        let mut count = 0;
        let mut todo = self.faces.cmpne(UVec4::ZERO).bitmask();
        while todo != 0 {
            let key = self.faces[todo.trailing_zeros() as usize];
            let (mesh, tri) = Self::unpack(key);
            let same = self.faces.cmpeq(UVec4::splat(key));
            todo &= !same.bitmask();
            let n = same.bitmask().count_ones();
            let mask = Vec4::select(<[bool; 4]>::from(same).into(), Vec4::ONE, Vec4::ZERO);
            let centroid = Vec2::new(SX.dot(mask), SY.dot(mask)) / n as f32;
            rgb += shade(mesh, tri, corner + centroid) * n as f32;
            count += n;
        }
        if count == 0 {
            return [0; 4];
        }
        rgb *= 255. / count as f32;
        [
            (rgb.x + 0.5) as u8,
            (rgb.y + 0.5) as u8,
            (rgb.z + 0.5) as u8,
            ((count * 255 + 2) / 4) as u8,
        ]
    }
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
// Piecewise-linear sRGB conversion. 1024 intervals put roundoff below
// one 8-bit step while avoiding six powf calls per shaded fragment.
struct Transfer {
    linear: [f32; 1025],
    srgb: [f32; 1025],
}
impl Transfer {
    fn get() -> &'static Transfer {
        static TABLE: std::sync::OnceLock<Transfer> = std::sync::OnceLock::new();
        TABLE.get_or_init(|| Transfer {
            linear: std::array::from_fn(|i| {
                let x = i as f32 / 1024.;
                if x < 0.04045 {
                    x / 12.92
                } else {
                    ((x + 0.055) / 1.055).powf(2.4)
                }
            }),
            srgb: std::array::from_fn(|i| {
                let x = i as f32 / 1024.;
                if x < 0.0031308 {
                    x * 12.92
                } else {
                    1.055 * x.powf(1. / 2.4) - 0.055
                }
            }),
        })
    }
    #[inline(always)]
    fn apply(table: &[f32; 1025], v: Vec3) -> Vec3 {
        let s = v.clamp(Vec3::ZERO, Vec3::ONE) * 1024.;
        let f = |x: f32| {
            let i = (x as usize).min(1023);
            table[i] + (table[i + 1] - table[i]) * (x - i as f32)
        };
        Vec3::new(f(s.x), f(s.y), f(s.z))
    }
}
struct Light {
    dir: Vec3,
    h: Vec3,
    radiance: Vec3,
    f: f32,
}
struct Studio {
    transfer: &'static Transfer,
    lights: [Light; 3],
    sky: Vec3,
    ground: Vec3,
    up: Vec3,
}
impl Studio {
    fn new(tilt: f32) -> Self {
        let view = Mat4::from_rotation_x(tilt);
        let transfer = Transfer::get();
        let color = |n: u32| {
            Transfer::apply(
                &transfer.linear,
                Vec3::new((n >> 16) as f32, ((n >> 8) & 255) as f32, (n & 255) as f32) / 255.,
            )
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
            transfer,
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
    fn shade(&self, m: &Model, mat: &Material, p: Out, back: bool, lod: [f32; 5]) -> Option<Vec4> {
        let tex =
            |i: usize, t: crate::model::Texture| t.sample(&m.images[t.image], p.coords(i), lod[i]);
        let mut albedo = p.color * mat.base;
        if let Some(t) = mat.maps[0] {
            let c = tex(0, t);
            albedo *= Transfer::apply(&self.transfer.linear, c.truncate()).extend(c.w);
        }
        if mat.alpha >= 0. && albedo.w < mat.alpha {
            return None;
        }
        let mut n = p.normal.normalize_or_zero();
        if let Some(t) = mat.maps[1] {
            let v = tex(1, t).truncate() * 2. - Vec3::ONE;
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
            let a = tex(2, t);
            metal *= a.z;
            rough *= a.y;
        }
        let mut light = self.ground.lerp(self.sky, 0.5 + 0.5 * n.dot(self.up));
        if let Some(t) = mat.maps[3] {
            light *= 1. + mat.occlusion * (tex(3, t).x - 1.);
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
            lit *= Transfer::apply(&self.transfer.linear, tex(4, t).truncate());
        }
        let color = Transfer::apply(&self.transfer.srgb, diffuse * light + specular + lit);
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
    coverage: Vec<Coverage>,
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
            && m.meshes.iter().all(|p| {
                let mat = &p.material;
                p.topology == 2
                    && (mat.alpha == -2.
                        || (mat.alpha >= 0.
                            && mat.maps[0].is_none()
                            && p.vertices
                                .iter()
                                .all(|v| v.color[3] * mat.base.w > mat.alpha)))
            });
        self.vertices.clear();
        self.offsets.clear();
        if defer {
            self.coverage.resize(w * h, Coverage::EMPTY);
            self.coverage.fill(Coverage::EMPTY);
            self.vertices.reserve(n);
        } else {
            self.depth.resize(w * h, 0.);
            self.depth.fill(f32::NEG_INFINITY);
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
            let write =
                |i: usize, p: Out, back: bool, lod: [f32; 5], z: &mut [f32], pixels: &mut [u8]| {
                    if p.screen.z < z[i] {
                        return;
                    }
                    let Some(val) = light.shade(m, mat, p, back, lod) else {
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
                                [0.; 5],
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
                if defer {
                    let face = Coverage::key(k, index);
                    let depth = Vec3::new(a.screen.z, b.screen.z, c.screen.z);
                    for y in min.y as usize..y1 {
                        let dy = SY + (y as f32 - p.y);
                        for x in x0..x1 {
                            let dx = SX + (x as f32 - p.x);
                            let v = (dx * side.y - dy * side.x) * inv;
                            let z = (dy * edge.x - dx * edge.y) * inv;
                            self.coverage[y * w + x].test(face, v, z, depth);
                        }
                    }
                    continue;
                }
                let mut levels = None;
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
                        let lod = *levels
                            .get_or_insert_with(|| Out::lod(m, mat, [a, b, c], edge, side, inv));
                        let point = Out::interpolate(vertices, tri, v, z, depth);
                        write(i, point, back, lod, &mut self.depth, &mut self.pixels);
                    }
                }
            }
        }
        if defer {
            let mirror = pose.top().mirror;
            for (i, &coverage) in self.coverage.iter().enumerate() {
                if coverage.faces == UVec4::ZERO {
                    continue;
                }
                let corner = Vec2::new((i % w) as f32, (i / w) as f32);
                let color = coverage.resolve(corner, |index, triangle, sample| {
                    let mesh = &m.meshes[index];
                    let vertices = &self.vertices[self.offsets[index]..];
                    let tri = &mesh.indices[3 * triangle..];
                    let a = &vertices[tri[0] as usize];
                    let b = &vertices[tri[1] as usize];
                    let c = &vertices[tri[2] as usize];
                    let origin = a.screen.truncate();
                    let edge = b.screen.truncate() - origin;
                    let side = c.screen.truncate() - origin;
                    let area = edge.perp_dot(side);
                    let inv = 1. / area;
                    let back = (area > 0.) != mirror;
                    let o = sample - origin;
                    let v = o.perp_dot(side) * inv;
                    let z = edge.perp_dot(o) * inv;
                    let lod = Out::lod(m, &mesh.material, [a, b, c], edge, side, inv);
                    let point = Out::interpolate(vertices, tri, v, z, 0.);
                    light
                        .shade(m, &mesh.material, point, back, lod)
                        .unwrap_or_default()
                        .truncate()
                });
                self.pixels[i * 4..i * 4 + 4].copy_from_slice(&color);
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
