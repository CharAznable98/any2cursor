//! Bounded binary glTF import. All resources come from the single supplied BIN
//! chunk. Offsets are checked before decoding; node order is never assumed.
use crate::{
    manifest::{self, MAX_MODEL},
    Fields, Result,
};
use glam::{Mat4, Quat, Vec2, Vec3, Vec4};
use serde_json::Value as V;
use std::{collections::HashSet, io::Cursor};
use zune_jpeg::{
    zune_core::{bytestream::ZCursor, colorspace::ColorSpace, options::DecoderOptions},
    JpegDecoder,
};

pub const BAD: &str = "模型结构无效，请重新导出 GLB 2.0";
const LIMIT: &str = "请精简模型的网格、贴图、关节或关键帧";
const TEXTURE: &str = "贴图须为内嵌 PNG 或 JPEG，单边不超过 4096 像素";
pub use crate::texture::{Image, Mip, Texture};
#[derive(Clone, Copy, Debug)]
pub struct Trs {
    pub t: Vec3,
    pub q: Quat,
    pub s: Vec3,
}
impl Trs {
    pub fn matrix(self) -> Mat4 {
        Mat4::from_scale_rotation_translation(self.s, self.q, self.t)
    }
    pub fn blend(self, b: Self, t: f32) -> Self {
        Self {
            t: self.t.lerp(b.t, t),
            q: self.q.slerp(b.q, t),
            s: self.s.lerp(b.s, t),
        }
    }
}
pub struct Node {
    pub parent: Option<usize>,
    pub name: String,
    pub joint: bool,
    pub rest: Trs,
    pub weights: Vec<f32>,
}
pub struct Skin {
    pub joints: Vec<usize>,
    pub inverse: Vec<Mat4>,
}
#[derive(Clone, Copy, PartialEq)]
pub enum Interpolation {
    Step,
    Linear,
    Cubic,
}
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Property {
    Translation,
    Rotation,
    Scale,
    Weights,
}
pub struct Channel {
    pub node: usize,
    pub property: Property,
    pub method: Interpolation,
    pub times: Vec<f32>,
    pub data: Vec<f32>,
    pub width: usize,
}
pub struct Clip {
    pub duration: f64,
    pub channels: Vec<Channel>,
}
#[derive(Clone)]
pub struct Material {
    pub base: Vec4,
    pub emission: Vec3,
    pub metallic: f32,
    pub roughness: f32,
    pub normal_scale: f32,
    pub occlusion: f32,
    pub alpha: f32,
    pub double_sided: bool,
    pub maps: [Option<Texture>; 5],
}
/// Matches the packed vertex stream consumed by both native backends.
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct Vertex {
    pub p: [f32; 4],
    pub n: [f32; 4],
    pub t: [f32; 4],
    pub uv: [f32; 4],
    pub aux: [f32; 4],
    pub color: [f32; 4],
    pub joints: [f32; 4],
    pub weights: [f32; 4],
}
pub struct Morph {
    pub p: Vec<Vec3>,
    pub n: Vec<Vec3>,
    pub t: Vec<Vec3>,
}
pub struct Mesh {
    pub node: usize,
    pub skin: Option<usize>,
    pub vertices: Vec<Vertex>,
    pub indices: Vec<u32>,
    pub morphs: Vec<Morph>,
    pub material: Material,
    pub topology: u32,
}
pub struct Model {
    pub nodes: Vec<Node>,
    pub order: Vec<usize>,
    pub skins: Vec<Skin>,
    pub meshes: Vec<Mesh>,
    pub images: Vec<Image>,
    pub names: Vec<String>,
    pub durations: Vec<f64>,
    pub clips: Vec<Clip>,
    pub center: Vec3,
    pub size: f32,
}
fn idx(v: &V) -> Result<usize> {
    v.as_u64()
        .filter(|n| *n <= u32::MAX as u64)
        .map(|n| n as usize)
        .ok_or_else(|| BAD.into())
}
fn optional(v: &V) -> Result<Option<usize>> {
    if v.is_null() {
        Ok(None)
    } else {
        idx(v).map(Some)
    }
}
fn us(v: &V) -> Result<usize> {
    Ok(optional(v)?.unwrap_or_default())
}
fn num(v: &V) -> Result<f32> {
    v.as_f64()
        .map(|x| x as f32)
        .filter(|x| x.is_finite())
        .ok_or_else(|| BAD.into())
}
fn vecn<const N: usize>(v: &V, mut default: [f32; N]) -> Result<[f32; N]> {
    if !v.is_null() {
        let a = v.as_array().ok_or(BAD)?;
        if a.len() != N {
            return Err(BAD.into());
        }
        for (f, s) in default.iter_mut().zip(a) {
            *f = num(s)?;
        }
    }
    Ok(default)
}
fn safe(v: &V) -> bool {
    match v {
        V::Object(m) => !m.contains_key("extensions") && m.values().all(safe),
        V::Array(a) => a.iter().all(safe),
        _ => true,
    }
}
fn u32le(b: &[u8], i: usize) -> Result<usize> {
    Ok(u32::from_le_bytes(b.get(i..i + 4).ok_or(BAD)?.try_into().unwrap()) as usize)
}
struct Access<'a> {
    bytes: &'a [u8],
    stride: usize,
    count: usize,
    width: usize,
    kind: usize,
    normalized: bool,
}
impl Access<'_> {
    fn row<const N: usize>(&self, i: usize, mut v: [f32; N]) -> Result<[f32; N]> {
        if i >= self.count || self.width > N {
            return Err(BAD.into());
        }
        let data = &self.bytes[i * self.stride..];
        for (k, x) in v.iter_mut().enumerate().take(self.width) {
            let n = self.normalized;
            *x = match self.kind {
                5120 => {
                    let f = data[k] as i8 as f32;
                    if n {
                        (f / 127.).max(-1.)
                    } else {
                        f
                    }
                }
                5121 => data[k] as f32 / if n { 255. } else { 1. },
                5122 => {
                    let f = i16::from_le_bytes(data[2 * k..2 * k + 2].try_into().unwrap()) as f32;
                    if n {
                        (f / 32767.).max(-1.)
                    } else {
                        f
                    }
                }
                5123 => {
                    u16::from_le_bytes(data[2 * k..2 * k + 2].try_into().unwrap()) as f32
                        / if n { 65535. } else { 1. }
                }
                5125 => u32::from_le_bytes(data[4 * k..4 * k + 4].try_into().unwrap()) as f32,
                _ => f32::from_le_bytes(data[4 * k..4 * k + 4].try_into().unwrap()),
            };
            if !x.is_finite() {
                return Err("模型包含非有限数值".into());
            }
        }
        Ok(v)
    }
    fn flat(&self) -> Result<Vec<f32>> {
        let mut data = Vec::with_capacity(self.count * self.width);
        for i in 0..self.count {
            data.extend_from_slice(&self.row(i, [0.; 4])?[..self.width]);
        }
        Ok(data)
    }
}
struct Source<'a> {
    doc: V,
    views: Vec<&'a [u8]>,
    access: Vec<Access<'a>>,
}
pub(crate) fn container(b: &[u8]) -> Result<(V, &[u8])> {
    if b.len() > MAX_MODEL
        || b.len() < 28
        || &b[..4] != b"glTF"
        || u32le(b, 4)? != 2
        || u32le(b, 8)? != b.len()
        || &b[16..20] != b"JSON"
    {
        return Err(BAD.into());
    }
    let n = u32le(b, 12)?;
    if n > 4 * 1024 * 1024
        || n % 4 != 0
        || n + 28 > b.len()
        || &b[n + 24..n + 28] != b"BIN\0"
        || u32le(b, n + 20)? != b.len() - n - 28
    {
        return Err(BAD.into());
    }
    let doc = manifest::parse(&b[20..20 + n], 4 * 1024 * 1024, 48)?;
    let bin = &b[n + 28..];
    if !safe(&doc)
        || doc["asset"]["version"] != "2.0"
        || doc.items("buffers").len() != 1
        || doc["buffers"][0].get("uri").is_some()
        || !doc.items("extensionsUsed").is_empty()
        || !doc.items("extensionsRequired").is_empty()
        || doc.items("scenes").len() != 1
        || doc.items("meshes").is_empty()
    {
        return Err("需要单场景、无扩展、无外部资源的 GLB 2.0".into());
    }
    let length = idx(&doc["buffers"][0]["byteLength"])?;
    if length > bin.len() || bin.len() - length > 3 || bin.len() % 4 != 0 {
        return Err(BAD.into());
    }
    Ok((doc, bin))
}
impl<'a> Source<'a> {
    fn load(b: &'a [u8]) -> Result<Self> {
        let (doc, bin) = container(b)?;
        let length = idx(&doc["buffers"][0]["byteLength"])?;
        if !(1..=64).contains(&doc.items("animations").len()) {
            return Err("请随模型导出 1–64 段动画，至少需要一段待机动作。".into());
        }
        if length > bin.len()
            || bin.len() - length > 3
            || doc.items("nodes").len() > 512
            || doc.items("images").len() > 8
            || doc.items("accessors").len() > 4096
            || doc.items("bufferViews").len() > 8192
            || doc
                .items("skins")
                .iter()
                .any(|v| v.items("joints").len() > 128)
        {
            return Err(LIMIT.into());
        }
        let views = doc
            .items("bufferViews")
            .iter()
            .map(|v| {
                let start = us(&v["byteOffset"])?;
                let len = idx(&v["byteLength"])?;
                if len == 0 || idx(&v["buffer"])? != 0 || start + len > length {
                    return Err(BAD.to_string());
                }
                Ok(&bin[start..start + len])
            })
            .collect::<Result<Vec<_>>>()?;
        let mut total = 0;
        let mut access = Vec::new();
        for a in doc.items("accessors") {
            let view = idx(&a["bufferView"])?;
            let bytes = *views.get(view).ok_or(BAD)?;
            let start = us(&a["byteOffset"])?;
            let count = idx(&a["count"])?;
            total += count;
            if count == 0 || count > 500000 || total > 2500000 || a.get("sparse").is_some() {
                return Err(LIMIT.into());
            }
            let kind = idx(&a["componentType"])?;
            let sz = match kind {
                5120 | 5121 => 1,
                5122 | 5123 => 2,
                5125 | 5126 => 4,
                _ => return Err(BAD.into()),
            };
            let width = match a.text("type") {
                "SCALAR" => 1,
                "VEC2" => 2,
                "VEC3" => 3,
                "VEC4" | "MAT2" => 4,
                "MAT3" => 9,
                "MAT4" => 16,
                _ => return Err(BAD.into()),
            };
            let stride = optional(&doc["bufferViews"][view]["byteStride"])?.unwrap_or(sz * width);
            if stride < sz * width
                || stride > 252
                || stride % sz != 0
                || start % sz != 0
                || start + (count - 1) * stride + sz * width > bytes.len()
                || a.flag("normalized") && kind >= 5125
            {
                return Err(BAD.into());
            }
            access.push(Access {
                bytes: &bytes[start..],
                count,
                stride,
                width,
                kind,
                normalized: a.flag("normalized"),
            });
        }
        // Validate the typed document without copying BIN or resolving a URI.
        // The mesh validator reads POSITION bounds before checking its index.
        // Preflight every primitive, including meshes outside the default scene.
        use gltf_json::validation::{Checked, Validate};
        let root = gltf_json::Root::from_slice(&b[20..20 + u32le(b, 12)?]).map_err(|_| BAD)?;
        let position = Checked::Valid(gltf_json::mesh::Semantic::Positions);
        for mesh in &root.meshes {
            for part in &mesh.primitives {
                if part
                    .attributes
                    .get(&position)
                    .is_none_or(|i| i.value() >= root.accessors.len())
                {
                    return Err(BAD.into());
                }
            }
        }
        let mut valid = true;
        root.validate(&root, gltf_json::Path::new, &mut |_, _| valid = false);
        if !valid {
            return Err("glTF 校验未通过".into());
        }
        Ok(Self { doc, views, access })
    }
    fn get(&self, v: &V) -> Result<&Access<'a>> {
        self.access.get(idx(v)?).ok_or_else(|| BAD.into())
    }
    fn image(&self, v: &V, budget: &mut usize) -> Result<Image> {
        if v.get("uri").is_some() {
            return Err(TEXTURE.into());
        }
        let data = *self.views.get(idx(&v["bufferView"])?).ok_or(BAD)?;
        let mut charge = |w: u32, h: u32| -> Result<()> {
            if w == 0 || h == 0 || w > 4096 || h > 4096 {
                return Err(TEXTURE.into());
            }
            *budget = budget.checked_sub((w * h) as usize).ok_or(TEXTURE)?;
            Ok(())
        };
        match v.text("mimeType") {
            "image/png" => {
                let mut d = png::Decoder::new(Cursor::new(data));
                d.set_limits(png::Limits {
                    bytes: 96 * 1024 * 1024,
                });
                d.set_transformations(png::Transformations::normalize_to_color8());
                let mut rd = d.read_info().map_err(|_| TEXTURE)?;
                let (width, height) = (rd.info().width, rd.info().height);
                charge(width, height)?;
                let mut bytes = vec![0; rd.output_buffer_size().ok_or(TEXTURE)?];
                let o = rd.next_frame(&mut bytes).map_err(|_| TEXTURE)?;
                if o.width != width || o.height != height {
                    return Err(TEXTURE.into());
                }
                let rgba = match o.color_type {
                    png::ColorType::Rgba => bytes,
                    png::ColorType::Rgb => bytes
                        .chunks_exact(3)
                        .flat_map(|p| [p[0], p[1], p[2], 255])
                        .collect(),
                    png::ColorType::Grayscale => {
                        bytes.iter().flat_map(|&x| [x, x, x, 255]).collect()
                    }
                    png::ColorType::GrayscaleAlpha => bytes
                        .chunks_exact(2)
                        .flat_map(|p| [p[0], p[0], p[0], p[1]])
                        .collect(),
                    _ => return Err(TEXTURE.into()),
                };
                Ok(Image::new(width, height, rgba))
            }
            "image/jpeg" => {
                let opts = DecoderOptions::default()
                    .set_max_height(4096)
                    .set_max_width(4096)
                    .jpeg_set_out_colorspace(ColorSpace::RGBA);
                let mut d = JpegDecoder::new_with_options(ZCursor::new(data), opts);
                d.decode_headers().map_err(|_| TEXTURE)?;
                let i = d.info().ok_or(TEXTURE)?;
                let (width, height) = (u32::from(i.width), u32::from(i.height));
                charge(width, height)?;
                let rgba = d.decode().map_err(|_| TEXTURE)?;
                if rgba.len() != (width * height * 4) as usize {
                    return Err(TEXTURE.into());
                }
                Ok(Image::new(width, height, rgba))
            }
            _ => Err(TEXTURE.into()),
        }
    }
    fn texture(&self, v: &V) -> Result<Option<Texture>> {
        if v.is_null() {
            return Ok(None);
        }
        let t = self
            .doc
            .items("textures")
            .get(idx(&v["index"])?)
            .ok_or(BAD)?;
        let image = idx(&t["source"])?;
        if image >= self.doc.items("images").len() {
            return Err(TEXTURE.into());
        }
        let s = if let Some(i) = optional(&t["sampler"])? {
            self.doc.items("samplers").get(i).ok_or(BAD)?
        } else {
            &V::Null
        };
        let mag = s.num("magFilter", 9729.) as u32;
        let min = s.num("minFilter", if mag == 9728 { 9728. } else { 9987. }) as u32;
        Ok(Some(Texture::new(
            image,
            us(&v["texCoord"])?,
            [s.num("wrapS", 10497.) as u32, s.num("wrapT", 10497.) as u32],
            mag,
            min,
        )))
    }
    fn material(&self, id: &V) -> Result<Material> {
        let m = if id.is_null() {
            &V::Null
        } else {
            self.doc.items("materials").get(idx(id)?).ok_or(BAD)?
        };
        let p = &m["pbrMetallicRoughness"];
        Ok(Material {
            base: vecn(&p["baseColorFactor"], [1.; 4])?.into(),
            metallic: p.num("metallicFactor", 1.) as f32,
            roughness: p.num("roughnessFactor", 1.) as f32,
            emission: vecn(&m["emissiveFactor"], [0.; 3])?.into(),
            normal_scale: m["normalTexture"].num("scale", 1.) as f32,
            occlusion: m["occlusionTexture"].num("strength", 1.) as f32,
            alpha: match m.text("alphaMode") {
                "BLEND" => -1.,
                "MASK" => m.num("alphaCutoff", 0.5) as f32,
                _ => -2.,
            },
            double_sided: m.flag("doubleSided"),
            maps: [
                self.texture(&p["baseColorTexture"])?,
                self.texture(&m["normalTexture"])?,
                self.texture(&p["metallicRoughnessTexture"])?,
                self.texture(&m["occlusionTexture"])?,
                self.texture(&m["emissiveTexture"])?,
            ],
        })
    }

    fn mesh(
        &self,
        node: usize,
        skin: Option<usize>,
        skins: &[Skin],
        part: &V,
        limits: &mut [usize; 2],
    ) -> Result<Mesh> {
        let attrs = &part["attributes"];
        let positions = self.get(&attrs["POSITION"])?;
        let count = positions.count;
        let targets = part.items("targets");
        if targets.len() > 32 || positions.width != 3 || positions.kind != 5126 {
            return Err(BAD.into());
        }
        limits[0] = limits[0]
            .checked_sub(count * (targets.len() + 1))
            .ok_or(LIMIT)?;
        let mode = optional(&part["mode"])?.unwrap_or(4);
        let mut indices = if part.get("indices").is_none() {
            (0..count as u32).collect::<Vec<_>>()
        } else {
            let a = self.get(&part["indices"])?;
            if a.width != 1 || a.normalized || !matches!(a.kind, 5121 | 5123 | 5125) {
                return Err(BAD.into());
            }
            (0..a.count)
                .map(|i| a.row(i, [0.]).map(|v| v[0] as u32))
                .collect::<Result<Vec<_>>>()?
        };
        if indices.iter().any(|x| *x as usize >= count) {
            return Err(BAD.into());
        }
        limits[1] = limits[1].checked_sub(indices.len()).ok_or(LIMIT)?;
        let topology = match mode {
            0 => 0,
            1 if indices.len() % 2 == 0 => 1,
            2 | 3 if indices.len() >= 2 => {
                if mode == 2 {
                    indices.push(indices[0]);
                }
                indices = indices.windows(2).flatten().copied().collect();
                1
            }
            4 if indices.len() % 3 == 0 => 2,
            5 | 6 if indices.len() >= 3 => {
                indices = (2..indices.len())
                    .flat_map(|i| {
                        let (a, b) = if mode == 6 {
                            (0, i - 1)
                        } else if i % 2 == 0 {
                            (i - 2, i - 1)
                        } else {
                            (i - 1, i - 2)
                        };
                        [indices[a], indices[b], indices[i]]
                    })
                    .collect();
                2
            }
            _ => return Err("网格索引不完整".into()),
        };
        let material = self.material(&part["material"])?;
        let attr = |key: &str, width: usize| -> Result<Option<&Access>> {
            let Some(v) = attrs.get(key) else {
                return Ok(None);
            };
            let a = self.get(v)?;
            if a.count != count || a.width != width && !(key == "COLOR_0" && a.width == 3) {
                return Err(BAD.into());
            }
            Ok(Some(a))
        };
        let normal = attr("NORMAL", 3)?;
        let tangent = attr("TANGENT", 4)?;
        let color = attr("COLOR_0", 4)?;
        let joints = attr("JOINTS_0", 4)?;
        let weights = attr("WEIGHTS_0", 4)?;
        if skin.is_some() && (joints.is_none() || weights.is_none()) {
            return Err("蒙皮缺少关节或权重".into());
        }
        let mut uv = [None; 5];
        for (part, map) in material.maps.iter().enumerate() {
            if let Some(tex) = map {
                uv[part] =
                    Some(attr(&format!("TEXCOORD_{}", tex.coord), 2)?.ok_or("贴图缺少 UV 坐标")?);
            }
        }
        let mut vertices = Vec::with_capacity(count);
        for i in 0..count {
            let uv_at = |k: usize| uv[k].map_or(Ok([0.; 2]), |a| a.row(i, [0.; 2]));
            let (a, b, c, d, e) = (uv_at(0)?, uv_at(1)?, uv_at(2)?, uv_at(3)?, uv_at(4)?);
            let mut v = Vertex {
                p: positions.row(i, [0., 0., 0., 1.])?,
                n: normal.map_or(Ok([0.; 4]), |a| a.row(i, [0.; 4]))?,
                t: tangent.map_or(Ok([0., 0., 0., 1.]), |a| a.row(i, [0.; 4]))?,
                color: color.map_or(Ok([1.; 4]), |a| a.row(i, [1.; 4]))?,
                uv: [a[0], a[1], b[0], b[1]],
                aux: [c[0], c[1], d[0], d[1]],
                joints: [0.; 4],
                weights: [1., 0., 0., 0.],
            };
            // Pass the emissive UV through the two unused scalar lanes.
            v.p[3] = e[0];
            v.n[3] = e[1];
            if let Some(skin) = skin {
                v.joints = joints.unwrap().row(i, [0.; 4])?;
                v.weights = weights.unwrap().row(i, [0.; 4])?;
                if v.joints
                    .iter()
                    .any(|x| *x < 0. || x.fract() != 0. || *x as usize >= skins[skin].joints.len())
                    || v.weights.iter().any(|x| *x < 0.)
                {
                    return Err("蒙皮关节或权重越界".into());
                }
                let sum: f32 = v.weights.iter().sum();
                if !sum.is_finite() || sum <= 0. {
                    return Err("蒙皮权重无效".into());
                }
                for w in &mut v.weights {
                    *w /= sum;
                }
            }
            vertices.push(v);
        }
        if topology == 2 && (normal.is_none() || tangent.is_none() && uv[1].is_some()) {
            generate_basis(&mut vertices, &indices, normal.is_none(), tangent.is_none());
        }
        let mut morphs = Vec::new();
        for target in targets {
            let vec = |key: &str| -> Result<Vec<Vec3>> {
                let Some(v) = target.get(key) else {
                    return Ok(vec![]);
                };
                let a = self.get(v)?;
                if a.width != 3 || a.count != count {
                    return Err(BAD.into());
                }
                (0..count)
                    .map(|i| a.row(i, [0.; 3]).map(Vec3::from))
                    .collect()
            };
            morphs.push(Morph {
                p: vec("POSITION")?,
                n: vec("NORMAL")?,
                t: vec("TANGENT")?,
            });
        }
        Ok(Mesh {
            node,
            skin,
            vertices,
            indices,
            material,
            morphs,
            topology,
        })
    }
    fn clips(&self, nodes: &[Node], order: &[usize]) -> Result<(Vec<String>, Vec<Clip>)> {
        let list = self.doc.items("animations");
        let mut names = vec![];
        let mut clips = vec![];
        let mut tracks = 0;
        let mut expanded = 0;
        for (i, clip) in list.iter().enumerate() {
            let name = clip.text("name");
            names.push(
                if name.trim().is_empty()
                    || name.starts_with('@')
                    || name.chars().count() > 96
                    || name.chars().any(|c| c < ' ' || c == '\x7f')
                    || list.iter().filter(|v| v["name"] == name).count() != 1
                {
                    format!("@{i}")
                } else {
                    name.to_owned()
                },
            );
            let mut channels = Vec::new();
            let mut duration = 0f64;
            let mut seen = HashSet::new();
            for c in clip.items("channels") {
                let node = idx(&c["target"]["node"])?;
                if !order.contains(&node) {
                    return Err("动画引用场景以外的节点".into());
                }
                let (property, width) = match c["target"].text("path") {
                    "translation" => (Property::Translation, 3),
                    "scale" => (Property::Scale, 3),
                    "rotation" => (Property::Rotation, 4),
                    "weights" => (Property::Weights, nodes[node].weights.len()),
                    _ => return Err(BAD.into()),
                };
                if width == 0 || !seen.insert((node, property)) {
                    return Err("重复或空的动画通道".into());
                }
                let sampler = clip.items("samplers").get(idx(&c["sampler"])?).ok_or(BAD)?;
                let method = match sampler.text("interpolation") {
                    "STEP" => Interpolation::Step,
                    "CUBICSPLINE" => Interpolation::Cubic,
                    "" | "LINEAR" => Interpolation::Linear,
                    _ => return Err(BAD.into()),
                };
                let input = self.get(&sampler["input"])?;
                let output = self.get(&sampler["output"])?;
                tracks += 1;
                expanded += output.count;
                if tracks > 4096 || expanded > 2500000 {
                    return Err(LIMIT.into());
                }
                if input.width != 1
                    || input.kind != 5126
                    || output.width
                        != if property == Property::Weights {
                            1
                        } else {
                            width
                        }
                    || output.count * output.width
                        != input.count * width * if method == Interpolation::Cubic { 3 } else { 1 }
                {
                    return Err("动画键值数量不匹配".into());
                }
                let times = input.flat()?;
                if times[0] < 0. || times.windows(2).any(|v| v[1] <= v[0]) {
                    return Err("关键帧时间必须递增".into());
                }
                duration = duration.max(*times.last().unwrap() as f64 * 1000.);
                let data = output.flat()?;
                if property == Property::Rotation
                    && data.chunks_exact(4).enumerate().any(|(i, q)| {
                        (method != Interpolation::Cubic || i % 3 == 1)
                            && (Quat::from_slice(q).length() - 1.).abs() > 0.002
                    })
                {
                    return Err("无效旋转关键帧".into());
                }
                channels.push(Channel {
                    node,
                    property,
                    method,
                    times,
                    data,
                    width,
                });
            }
            if !(duration > 0. && duration <= 30000.) {
                return Err("每段动画时长应大于 0 且不超过 30 秒".into());
            }
            clips.push(Clip { duration, channels });
        }
        Ok((names, clips))
    }
}
pub fn xyz(v: [f32; 4]) -> Vec3 {
    Vec3::new(v[0], v[1], v[2])
}
fn generate_basis(v: &mut [Vertex], indices: &[u32], normal: bool, tangent: bool) {
    for tri in indices.chunks_exact(3) {
        let [a, b, c] = [v[tri[0] as usize], v[tri[1] as usize], v[tri[2] as usize]];
        let x = xyz(b.p) - xyz(a.p);
        let y = xyz(c.p) - xyz(a.p);
        let uv = |p: Vertex| Vec2::new(p.uv[2], p.uv[3]);
        let u = uv(b) - uv(a);
        let w = uv(c) - uv(a);
        let n = x.cross(y);
        let t = (x * w.y - y * u.y) * u.perp_dot(w).signum();
        for i in tri {
            let pt = &mut v[*i as usize];
            if normal {
                pt.n = (xyz(pt.n) + n).extend(pt.n[3]).into();
            }
            if tangent {
                pt.t = (xyz(pt.t) + t).extend(1.).into();
            }
        }
    }
    for pt in v {
        if normal {
            pt.n = xyz(pt.n).normalize_or_zero().extend(pt.n[3]).into();
        }
        if tangent {
            pt.t = xyz(pt.t).normalize_or_zero().extend(1.).into();
        }
    }
}

impl Model {
    pub fn load(bytes: &[u8]) -> Result<Self> {
        let source = Source::load(bytes)?;
        let doc = &source.doc;
        let count = doc.items("nodes").len();
        let mut parents = vec![None; count];
        for (i, n) in doc.items("nodes").iter().enumerate() {
            for v in n.items("children") {
                let j = idx(v)?;
                if j >= count || j == i || parents[j].replace(i).is_some() {
                    return Err("无效的节点层级".into());
                }
            }
        }
        // Check every node, including unreachable subgraphs, before walking parents.
        for i in 0..count {
            let mut j = Some(i);
            for _ in 0..count {
                if let Some(a) = j {
                    j = parents[a]
                } else {
                    break;
                }
            }
            if j.is_some() {
                return Err("节点层级循环".into());
            }
        }
        let roots = doc["scenes"][0].items("nodes");
        let mut stack = roots.iter().map(idx).collect::<Result<Vec<_>>>()?;
        let mut order = vec![];
        if stack.iter().any(|x| *x >= count || parents[*x].is_some()) {
            return Err(BAD.into());
        }
        while let Some(i) = stack.pop() {
            if order.contains(&i) {
                return Err(BAD.into());
            }
            order.push(i);
            for v in doc["nodes"][i].items("children") {
                stack.push(idx(v)?);
            }
        }
        let mut nodes = Vec::new();
        for (i, n) in doc.items("nodes").iter().enumerate() {
            let rest = if !n["matrix"].is_null() {
                let matrix = Mat4::from_cols_array(&vecn(&n["matrix"], [0.; 16])?);
                let (s, q, t) = matrix.to_scale_rotation_translation();
                Trs { t, q, s }
            } else {
                Trs {
                    t: vecn(&n["translation"], [0.; 3])?.into(),
                    q: Quat::from_array(vecn(&n["rotation"], [0., 0., 0., 1.])?),
                    s: vecn(&n["scale"], [1.; 3])?.into(),
                }
            };
            if !rest.q.is_finite()
                || (rest.q.length() - 1.).abs() > 0.002
                || !rest.matrix().is_finite()
            {
                return Err("节点变换无效".into());
            }
            let mut weights = vec![];
            if let Some(mesh) = optional(&n["mesh"])? {
                let m = doc.items("meshes").get(mesh).ok_or(BAD)?;
                let width = m["primitives"][0].items("targets").len();
                if width > 32 {
                    return Err(LIMIT.into());
                }
                let ws = if n.get("weights").is_some() {
                    n.items("weights")
                } else {
                    m.items("weights")
                };
                weights = if ws.is_empty() {
                    vec![0.; width]
                } else {
                    ws.iter().map(num).collect::<Result<_>>()?
                };
                if weights.len() != width {
                    return Err(BAD.into());
                }
            }
            nodes.push(Node {
                parent: parents[i],
                name: n.text("name").to_owned(),
                joint: false,
                rest,
                weights,
            });
        }
        let mut skins = vec![];
        for s in doc.items("skins") {
            let joints = s
                .items("joints")
                .iter()
                .map(idx)
                .collect::<Result<Vec<_>>>()?;
            if joints.is_empty()
                || joints.len() > 128
                || joints.iter().collect::<HashSet<_>>().len() != joints.len()
            {
                return Err(BAD.into());
            }
            for &j in &joints {
                nodes.get_mut(j).ok_or(BAD)?.joint = true;
            }
            let inverse = if let Some(key) = s.get("inverseBindMatrices") {
                let a = source.get(key)?;
                if a.width != 16 || a.count < joints.len() || a.kind != 5126 {
                    return Err(BAD.into());
                }
                (0..joints.len())
                    .map(|i| a.row(i, [0.; 16]).map(|mat| Mat4::from_cols_array(&mat)))
                    .collect::<Result<_>>()?
            } else {
                vec![Mat4::IDENTITY; joints.len()]
            };
            skins.push(Skin { joints, inverse });
        }
        let mut meshes = vec![];
        let mut budget = [2_000_000, 1_200_000];
        for &i in &order {
            let n = &doc["nodes"][i];
            let skin = optional(&n["skin"])?;
            if let Some(id) = skin {
                if !skins
                    .get(id)
                    .is_some_and(|s| s.joints.iter().all(|j| order.contains(j)))
                {
                    return Err(BAD.into());
                }
            }
            if let Some(m) = optional(&n["mesh"])? {
                for part in doc["meshes"][m].items("primitives") {
                    if meshes.len() >= 512 || part.items("targets").len() != nodes[i].weights.len()
                    {
                        return Err(LIMIT.into());
                    }
                    meshes.push(source.mesh(i, skin, &skins, part, &mut budget)?);
                }
            }
        }
        if meshes.is_empty() {
            return Err("场景缺少网格".into());
        }
        meshes.sort_by_key(|m| m.material.alpha == -1.);
        let (names, clips) = source.clips(&nodes, &order)?;
        let durations = clips.iter().map(|c| c.duration).collect();
        let mut pixels = 24 * 1024 * 1024;
        let mut images: Vec<Image> = doc
            .items("images")
            .iter()
            .map(|i| source.image(i, &mut pixels))
            .collect::<Result<_>>()?;
        for texture in meshes.iter().flat_map(|m| m.material.maps.iter().flatten()) {
            if texture.mip != Mip::Off {
                images[texture.image].build_mips();
            }
        }
        let mut model = Self {
            nodes,
            order,
            meshes,
            skins,
            images,
            names,
            durations,
            clips,
            size: 1.,
            center: Vec3::ZERO,
        };
        let pose = crate::animation::Animator::new(&model);
        let mut lo = Vec3::splat(f32::INFINITY);
        let mut hi = -lo;
        for (i, mesh) in model.meshes.iter().enumerate() {
            for v in pose.vertices(i, mesh) {
                let p = pose.skin(mesh, v).transform_point3(xyz(v.p));
                if !p.is_finite() {
                    return Err(BAD.into());
                }
                lo = lo.min(p);
                hi = hi.max(p);
            }
        }
        model.center = (lo + hi) * 0.5;
        model.size = ((hi - lo) * Vec3::new(1., 1., 0.85)).max_element();
        if model.size <= 0. || !model.size.is_finite() || !model.center.is_finite() {
            return Err("模型可见尺寸无效".into());
        }
        Ok(model)
    }
    pub fn roots(&self, clip: usize) -> Vec<&str> {
        self.mask_roots(clip, true)
    }
    pub fn node_roots(&self, clip: usize) -> Vec<&str> {
        self.mask_roots(clip, false)
    }
    fn mask_roots(&self, clip: usize, bones: bool) -> Vec<&str> {
        let mut roots = vec![false; self.nodes.len()];
        for ch in &self.clips[clip].channels {
            if bones && (!self.nodes[ch.node].joint || ch.property == Property::Weights) {
                continue;
            }
            let mut node = Some(ch.node);
            while let Some(i) = node {
                if roots[i] {
                    break;
                }
                roots[i] = true;
                node = self.nodes[i].parent;
            }
        }
        self.nodes
            .iter()
            .enumerate()
            .filter(|(i, n)| {
                roots[*i]
                    && (!bones || n.joint)
                    && !n.name.is_empty()
                    && self
                        .nodes
                        .iter()
                        .filter(|k| (!bones || k.joint) && k.name == n.name)
                        .count()
                        == 1
            })
            .map(|(_, n)| n.name.as_str())
            .collect()
    }
    pub fn layers(&self, w: &V) -> Result<Vec<Vec<bool>>> {
        let mut result = Vec::new();
        for (i, name) in self.names.iter().enumerate() {
            let config = &w["clipOptions"][name];
            let bones = config.get("nodes").is_none();
            let selected = config.items(if bones { "bones" } else { "nodes" });
            if selected.is_empty() {
                result.push(vec![]);
                continue;
            }
            let valid = self.mask_roots(i, bones);
            for id in selected {
                if !valid.contains(&id.as_str().unwrap_or("")) {
                    return Err(format!("动作「{name}」没有可用的节点或骨骼分支 {id}"));
                }
            }
            let mut mask = vec![false; self.nodes.len()];
            for &j in &self.order {
                let n = &self.nodes[j];
                mask[j] = n.parent.is_some_and(|p| mask[p])
                    || (!bones || n.joint) && selected.iter().any(|k| *k == n.name);
            }
            result.push(mask);
        }
        Ok(result)
    }
}
