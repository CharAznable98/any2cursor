//! Local, bounded media. A work stays a two-file snapshot. Loose WAV and PNG
//! files are embedded in named glTF buffer views on import, never hot-linked.
//! No extractor, path from a ZIP or untrusted codec reaches a native player.
use crate::{audio, manifest, model, Fields, Result};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::Cursor,
    path::Path,
};

pub const MAX_FILE: usize = 1024 * 1024;
const PREFIX: &str = "any2cursor:";
#[derive(Default)]
pub struct Media {
    pub samples: BTreeMap<String, audio::Sample>,
    pub pointers: BTreeMap<String, Pointer>,
    pub sprites: BTreeMap<String, Pointer>,
}
pub struct Pointer {
    // Premultiplied BGRA, 32² for native pointers and 128² for sprites.
    pub bgra: Vec<u8>,
}
pub fn valid_name(name: &str) -> bool {
    name.len() <= 48
        && name.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && name
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-' || c == b'.')
        && name.matches('.').count() == 1
        && (name.ends_with(".wav") || name.ends_with(".png"))
        && !matches!(
            name.split('.').next().unwrap_or(""),
            "con"
                | "nul"
                | "prn"
                | "aux"
                | "com1"
                | "com2"
                | "com3"
                | "com4"
                | "com5"
                | "com6"
                | "com7"
                | "com8"
                | "com9"
                | "lpt1"
                | "lpt2"
                | "lpt3"
                | "lpt4"
                | "lpt5"
                | "lpt6"
                | "lpt7"
                | "lpt8"
                | "lpt9"
        )
}
fn names(w: &Value) -> Result<BTreeSet<&str>> {
    let mut files = BTreeSet::new();
    for (clip, v) in std::iter::once((None, w)).chain(
        w["clipOptions"]
            .as_object()
            .into_iter()
            .flat_map(|m| m.iter().map(|(k, v)| (Some(k), v))),
    ) {
        for (key, ext) in [("sound", ".wav"), ("cursor", ".png")] {
            if let Some(name) = v
                .get(key)
                .and_then(|s| s.get("file"))
                .and_then(Value::as_str)
            {
                if !valid_name(name) || !name.ends_with(ext) {
                    let path = clip.map_or_else(String::new, |k| {
                        format!("/clipOptions/{}", crate::manifest::pointer(k))
                    });
                    return Err(format!("{path}/{key}/file · 请使用安全的小写 {ext} 文件名"));
                }
                files.insert(name);
            }
        }
    }
    for field in ["file", "backdrop"] {
        if let Some(name) = w["prop"][field].as_str() {
            if !valid_name(name) || !name.ends_with(".png") {
                return Err(format!(
                    "/prop/{field} · 文件名应为小写英文、数字、连字符及 .png 后缀"
                ));
            }
            files.insert(name);
        }
    }
    if files.len() > 32 {
        return Err("同一作品最多 32 个媒体文件".into());
    }
    Ok(files)
}
impl Media {
    pub fn prepare(bytes: &mut Vec<u8>, w: &Value, dir: Option<&Path>) -> Result<Self> {
        let names = names(w)?;
        let mut media = Self::default();
        if names.is_empty() {
            return Ok(media);
        }
        let (mut doc, bin) = model::container(bytes)?;
        let mut extra = Vec::new();
        for name in names {
            let label = format!("{PREFIX}{name}");
            let mut views = doc
                .items("bufferViews")
                .iter()
                .filter(|v| v.text("name") == label);
            let loaded;
            let data = if let Some(v) = views.next() {
                let start = v["byteOffset"].as_u64().unwrap_or(0);
                let n = v["byteLength"].as_u64().unwrap_or(0);
                if views.next().is_some()
                    || n == 0
                    || n > MAX_FILE as u64
                    || start > bin.len() as u64
                    || start + n > bin.len() as u64
                {
                    return Err(format!("媒体数据无效或重名「{name}」"));
                }
                &bin[start as usize..(start + n) as usize]
            } else {
                let path = dir
                    .ok_or_else(|| format!("作品缺少媒体文件「{name}」"))?
                    .join(name);
                loaded =
                    crate::library::read(&path, MAX_FILE).map_err(|e| format!("{name} · {e}"))?;
                let offset = bin.len() + extra.len();
                if offset + loaded.len() > manifest::MAX_MODEL {
                    return Err("打包媒体后 GLB 超出大小限制".into());
                }
                doc["bufferViews"].as_array_mut().ok_or("缺少 GLB 视图")?
                    .push(json!({"buffer":0,"name":label,"byteOffset":offset,"byteLength":loaded.len()}));
                extra.extend(&loaded);
                extra.resize(extra.len().next_multiple_of(4), 0);
                &loaded
            };
            if name.ends_with(".wav") {
                media.samples.insert(
                    name.into(),
                    audio::Sample::read(data).map_err(|e| format!("{name} · {e}"))?,
                );
            } else {
                let image = |side| {
                    Pointer::read(data, side)
                        .ok_or_else(|| format!("{name} · 需要可见的正方形 PNG（16–128 像素）"))
                };
                if w["prop"]["file"] == name || w["prop"]["backdrop"] == name {
                    media
                        .sprites
                        .insert(name.into(), image(crate::prop::TEXELS)?);
                }
                if std::iter::once(w)
                    .chain(
                        w["clipOptions"]
                            .as_object()
                            .into_iter()
                            .flat_map(|m| m.values()),
                    )
                    .any(|o| o["cursor"]["file"] == name)
                {
                    media.pointers.insert(name.into(), image(32)?);
                }
            }
        }
        if !extra.is_empty() {
            let count = bin.len() + extra.len();
            doc["buffers"][0]["byteLength"] = json!(count);
            let mut j = serde_json::to_vec(&doc).map_err(|e| e.to_string())?;
            j.resize(j.len().next_multiple_of(4), b' ');
            let size = 28 + j.len() + count;
            if size > manifest::MAX_MODEL {
                return Err("打包媒体后 GLB 超出大小限制".into());
            }
            let mut packed = Vec::with_capacity(size);
            packed.extend_from_slice(&bytes[..8]);
            packed.extend((size as u32).to_le_bytes());
            packed.extend((j.len() as u32).to_le_bytes());
            packed.extend(b"JSON");
            packed.extend(j);
            packed.extend((count as u32).to_le_bytes());
            packed.extend(b"BIN\0");
            packed.extend(bin);
            packed.extend(extra);
            *bytes = packed;
        }
        Ok(media)
    }
}
impl Pointer {
    fn read(bytes: &[u8], side: usize) -> Option<Self> {
        let mut dec = png::Decoder::new(Cursor::new(bytes));
        dec.set_limits(png::Limits {
            bytes: 2 * 1024 * 1024,
        });
        dec.set_transformations(png::Transformations::normalize_to_color8());
        let mut r = dec.read_info().ok()?;
        let w = r.info().width as usize;
        if w != r.info().height as usize
            || !(16..=128).contains(&w)
            || r.info().animation_control.is_some()
        {
            return None;
        }
        let mut src = vec![0; r.output_buffer_size()?];
        let frame = r.next_frame(&mut src).ok()?;
        let channels = frame.color_type.samples();
        let mut pixels = Vec::with_capacity(side * side * 4);
        let mut visible = 0;
        for y in 0..side {
            for x in 0..side {
                let mut totals = [0u32; 4];
                for i in 0..4 {
                    for j in 0..4 {
                        let k = (((y * 4 + j) * w / (4 * side)) * w
                            + ((x * 4 + i) * w / (4 * side)))
                            * channels;
                        let (r, g, b, a) = match src.get(k..k + channels)? {
                            [v] => (*v, *v, *v, 255),
                            [v, a] => (*v, *v, *v, *a),
                            [r, g, b] => (*r, *g, *b, 255),
                            [r, g, b, a] => (*r, *g, *b, *a),
                            _ => return None,
                        };
                        for (dst, value) in totals.iter_mut().zip([b, g, r, 255]) {
                            *dst += value as u32 * a as u32
                        }
                    }
                }
                if totals[3] >= 16 * 255 * 96 {
                    visible += 1
                }
                pixels.extend(totals.map(|v| ((v + 2040) / 4080) as u8));
            }
        }
        (visible >= 10).then_some(Self { bgra: pixels })
    }
}
