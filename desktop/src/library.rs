//! Compatible with both generations of desktop.json. Blobs are immutable.
//! Prepare and validate a complete candidate before replacing the index.
use crate::{
    archive,
    manifest::{self, MAX_MANIFEST, MAX_MODEL, MAX_ZIP},
    model::Model,
    rules::Program,
    Fields, Result,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
};
const LIMIT: usize = 1024 * 1024;
const INDEX: &str = "desktop.json";
const INVALID: &str = "本地作品索引无效。原文件将在下次保存时备份。";
const MISSING: &str = "找不到该作品，请重新导入。";
const UNSAFE: &str = "请选择普通文件或文件夹，不支持链接。";
fn error(e: std::io::Error) -> String {
    format!("文件读写失败，{e}")
}
pub fn hash(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))
}
fn uuid() -> String {
    use std::hash::{BuildHasher, RandomState};
    static SERIAL: AtomicU64 = AtomicU64::new(0);
    let seed = (
        std::time::SystemTime::now(),
        std::process::id(),
        SERIAL.fetch_add(1, Ordering::Relaxed),
    );
    let a = RandomState::new().hash_one(seed);
    let b = RandomState::new().hash_one(seed);
    format!(
        "{:08x}-{:04x}-4{:03x}-{:04x}-{:012x}",
        a >> 32,
        (a >> 16) & 65535,
        a & 4095,
        (b >> 48) & 16383 | 32768,
        b & 0xffffffffffff
    )
}
fn digest(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
fn key(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit() && !b.is_ascii_uppercase()
            }
        })
}
fn plain(m: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if m.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    !m.is_symlink()
}
fn directory(path: &Path) -> Result<()> {
    let m = path.symlink_metadata().map_err(error)?;
    if plain(&m) && m.is_dir() {
        Ok(())
    } else {
        Err(UNSAFE.into())
    }
}
pub fn read(path: &Path, limit: usize) -> Result<Vec<u8>> {
    let m = path.symlink_metadata().map_err(error)?;
    if !plain(&m) || !m.is_file() {
        return Err(UNSAFE.into());
    }
    let file = File::open(path).map_err(error)?;
    let m = file.metadata().map_err(error)?;
    if !m.is_file() || m.len() == 0 || m.len() > limit as u64 {
        return Err(
            "文件为空或过大。作品 ZIP 最大 33 MiB，模型最大 32 MiB，清单最大 64 KiB。".into(),
        );
    }
    let mut data = Vec::with_capacity(m.len() as usize);
    file.take(limit as u64 + 1)
        .read_to_end(&mut data)
        .map_err(error)?;
    if data.len() != m.len() as usize {
        return Err("文件在读取期间发生了变化。".into());
    }
    Ok(data)
}
pub fn write(path: &Path, bytes: &[u8]) -> Result<()> {
    let dir = path.parent().ok_or(UNSAFE)?;
    let dir = if dir.as_os_str().is_empty() {
        Path::new(".")
    } else {
        dir
    };
    directory(dir)?;
    if let Ok(m) = path.symlink_metadata() {
        if !plain(&m) || !m.is_file() {
            return Err(UNSAFE.into());
        }
    }
    let tmp = dir.join(format!(".a2c-{}.tmp", uuid()));
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&tmp)
        .map_err(error)?;
    let wrote = file.write_all(bytes).and_then(|_| file.sync_all());
    drop(file);
    let result = wrote.and_then(|_| fs::rename(&tmp, path));
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result.map_err(error)
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Prefs {
    pub size: u16,
    pub fps: u8,
    pub pointer: String,
    pub screen: String,
    pub paused: bool,
    pub opacity: u8,
    pub volume: u8,
    pub avoid_typing: bool,
    pub avoid_menu: bool,
    pub pause_fullscreen: bool,
    pub shortcut: bool,
    pub save_energy: bool,
    pub excluded: Vec<String>,
}
impl Default for Prefs {
    fn default() -> Self {
        Self {
            size: 96,
            fps: 60,
            pointer: "system".into(),
            screen: "auto".into(),
            paused: false,
            opacity: 100,
            volume: 0,
            avoid_typing: true,
            avoid_menu: true,
            pause_fullscreen: true,
            shortcut: true,
            save_energy: true,
            excluded: vec![],
        }
    }
}
impl Prefs {
    pub fn check(&self) -> Result<()> {
        let id = self.screen.strip_prefix('-').unwrap_or(&self.screen);
        if !(72..=260).contains(&self.size)
            || !matches!(self.fps, 30 | 60 | 120)
            || !(15..=100).contains(&self.opacity)
            || self.volume > 100
            || !matches!(
                self.pointer.as_str(),
                "system" | "work" | "amber" | "crosshair"
            )
            || self.screen != "auto"
                && (!(1..=16).contains(&id.len()) || !id.bytes().all(|b| b.is_ascii_digit()))
        {
            return Err("请检查桌面显示选项。".into());
        }
        if self.excluded.len() > 16
            || self.excluded.iter().any(|s| {
                s.trim() != s
                    || s.is_empty()
                    || s.encode_utf16().count() > 128
                    || s.contains(|c: char| c.is_control() || "|\\/:*?\"<>".contains(c))
            })
        {
            return Err("最多填写 16 个应用名，每个名称限 128 个字符。请勿填写路径。".into());
        }
        Ok(())
    }
    pub fn flags(&self) -> u8 {
        u8::from(self.avoid_typing)
            + 2 * u8::from(self.avoid_menu)
            + 4 * u8::from(self.pause_fullscreen)
            + 8 * u8::from(self.shortcut)
    }
    pub fn cursor(&self, work: &Value) -> &'static str {
        match if self.pointer == "work" {
            work.text("cursor")
        } else {
            &self.pointer
        } {
            "amber" => "amber",
            "crosshair" => "crosshair",
            _ => "system",
        }
    }
}

#[derive(Clone)]
pub struct Asset {
    pub bytes: Arc<Vec<u8>>,
    pub id: String,
    pub model: Arc<Model>,
    pub media: Arc<crate::media::Media>,
    work: Value,
    // Preserve the author's bytes, including whitespace, numeric precision
    // and pre-native key order. Only the in-memory view is migrated.
    source_manifest: Arc<[u8]>,
    pub layers: Vec<Vec<bool>>,
    pub anchors: Vec<usize>,
    pub needs: u64,
    pub(crate) rig: Arc<crate::rig::Plan>,
}
impl Asset {
    /// Each consumer has independent animation history, sharing only the
    /// immutable model and its precompiled work configuration.
    pub fn cursor_config(&self, p: &Prefs, clip: Option<usize>) -> (i32, Vec<u8>) {
        let work = &self.work;
        let cursor = clip
            .and_then(|i| self.model.names.get(i))
            .and_then(|k| work["clipOptions"][k].get("cursor"))
            .unwrap_or(&work["cursor"]);
        if p.pointer == "work" {
            if let Some(pointer) = self.media.pointers.get(cursor.text("file")) {
                let mut data = Vec::with_capacity(4098);
                for i in 0..2 {
                    data.push(cursor["hotspot"][i].as_u64().unwrap_or(16) as u8);
                }
                data.extend(&pointer.bgra);
                return (3, data);
            }
        }
        let style = if p.pointer == "work" {
            cursor.as_str().unwrap_or("system")
        } else {
            &p.pointer
        };
        (
            match style {
                "amber" => 1,
                "crosshair" => 2,
                _ => 0,
            },
            Vec::new(),
        )
    }
    pub fn native_flags(&self) -> i32 {
        use crate::rules::{BUSY, TYPING, VOLUME};
        let rec = &self.work["recognition"];
        16 * i32::from(self.needs & BUSY != 0)
            + 32 * i32::from(self.needs & VOLUME != 0)
            + 64 * i32::from(self.needs & TYPING != 0)
            + 256 * i32::from(rec["wheelAxis"] == "x")
    }
    pub fn animator(&self) -> crate::animation::Animator {
        crate::animation::Animator::configured(&self.model, &self.rig)
    }
    pub fn load(bytes: Vec<u8>, json: &[u8]) -> Result<Self> {
        Self::resolve(bytes, json, None)
    }
    fn resolve(mut bytes: Vec<u8>, json: &[u8], dir: Option<&Path>) -> Result<Self> {
        let work = manifest::decode(json)?;
        let media = Arc::new(crate::media::Media::prepare(&mut bytes, &work, dir)?);
        let model = Model::load(&bytes)?;
        let program = Program::compile(&work, &model.names)?;
        let mut anchors = Vec::with_capacity(program.anchors.len());
        for key in &program.anchors {
            let mut found = model
                .order
                .iter()
                .copied()
                .filter(|&i| model.nodes[i].name == *key);
            match (found.next(), found.next()) {
                (Some(node), None) => anchors.push(node),
                _ => return Err(format!("region/node · 需要场景内唯一的节点「{key}」")),
            }
        }
        let layers = model.layers(&work)?;
        let rig = crate::rig::Plan::compile(&model, &work)?;
        Ok(Self {
            id: hash(&bytes),
            media,
            anchors,
            needs: program.needs,
            source_manifest: json.into(),
            bytes: Arc::new(bytes),
            model: Arc::new(model),
            work,
            layers,
            rig,
        })
    }
    /// This validated view and the animation plan must describe the same file.
    /// A different configuration is loaded as another asset.
    pub fn sound(&self, clip: usize, volume: u8, elapsed: f64) -> Vec<u8> {
        let s = &self.work["clipOptions"][&self.model.names[clip]]["sound"];
        if let Some(sample) = self.media.samples.get(s.text("file")) {
            sample.play(s, volume, elapsed)
        } else {
            crate::audio::chime(s, volume, elapsed)
        }
    }
    pub fn work(&self) -> &Value {
        &self.work
    }
    pub fn manifest_bytes(&self) -> &[u8] {
        &self.source_manifest
    }
    pub fn from_zip(data: &[u8]) -> Result<Self> {
        let (bytes, json) = archive::unpack(data)?;
        Self::load(bytes, &json)
    }
    pub fn import(paths: &[PathBuf]) -> Result<Self> {
        const PAIR: &str = "请导入作品 ZIP，或同时选择 GLB 模型和 manifest.json。";
        fn extension(path: &Path, ext: &str) -> bool {
            path.extension()
                .is_some_and(|s| s.eq_ignore_ascii_case(ext))
        }
        fn pair(model: &Path, manifest: &Path) -> Result<Asset> {
            if !manifest.try_exists().map_err(error)? || !model.try_exists().map_err(error)? {
                return Err(
                    "作品缺少文件，请将 model.glb 和 manifest.json 放在同一文件夹。".into(),
                );
            }
            let json = read(manifest, MAX_MANIFEST)?;
            Asset::resolve(read(model, MAX_MODEL)?, &json, manifest.parent())
        }
        match paths {
            [one] if one.is_dir() => {
                directory(one)?;
                pair(&one.join("model.glb"), &one.join("manifest.json"))
            }
            [one] if extension(one, "zip") => Self::from_zip(&read(one, MAX_ZIP)?),
            // Resolve only the standard filenames in the selected directory.
            // A manifest can never choose a filesystem path for the player.
            [one]
                if one
                    .file_name()
                    .is_some_and(|s| s.eq_ignore_ascii_case("manifest.json")) =>
            {
                pair(&one.with_file_name("model.glb"), one)
            }
            [one]
                if one
                    .file_name()
                    .is_some_and(|s| s.eq_ignore_ascii_case("model.glb")) =>
            {
                pair(one, &one.with_file_name("manifest.json"))
            }
            [a, b] if extension(a, "glb") && extension(b, "json") => pair(a, b),
            [a, b] if extension(b, "glb") && extension(a, "json") => pair(b, a),
            _ => Err(PAIR.into()),
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Entry {
    pub key: String,
    pub title: String,
    pub model: String,
    pub manifest: String,
    #[serde(default)]
    pub mode: String,
    #[serde(default)]
    pub bindings: usize,
    #[serde(default)]
    pub rules: usize,
}
impl Entry {
    fn new(id: String, model: String, bytes: &[u8], work: &Value) -> Self {
        Self {
            key: id,
            model,
            title: work.text("title").to_owned(),
            manifest: hash(bytes),
            mode: work["position"].text("mode").to_owned(),
            bindings: work["events"].as_object().map_or(0, |m| m.len()),
            rules: work.items("rules").len(),
        }
    }
}
#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Index {
    #[serde(default)]
    pub prefs: Prefs,
    pub entries: Vec<Entry>,
    pub active: Option<String>,
}
impl Index {
    fn check(&self) -> Result<()> {
        self.prefs.check()?;
        let mut keys = HashSet::new();
        for e in &self.entries {
            if !key(&e.key)
                || !digest(&e.model)
                || !digest(&e.manifest)
                || e.title.trim().is_empty()
                || e.title.encode_utf16().count() > 192
                || !keys.insert(&e.key)
            {
                return Err(INVALID.into());
            }
        }
        if self.active.as_ref().is_some_and(|a| !keys.contains(a)) {
            return Err(INVALID.into());
        }
        Ok(())
    }
}
#[derive(Clone)]
pub struct Library {
    pub path: PathBuf,
    pub index: Index,
    legacy: Option<Vec<u8>>,
    damaged: bool,
}
impl Library {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            index: Index::default(),
            legacy: None,
            damaged: false,
        }
    }
    fn prepare(&self) -> Result<()> {
        for path in [
            &self.path,
            &self.path.join("models"),
            &self.path.join("manifests"),
        ] {
            fs::create_dir_all(path).map_err(error)?;
            directory(path)?;
        }
        Ok(())
    }
    fn model(&self, id: &str) -> PathBuf {
        self.path.join("models").join(format!("{id}.glb"))
    }
    fn manifest(&self, id: &str) -> PathBuf {
        self.path.join("manifests").join(format!("{id}.json"))
    }
    pub fn open(&mut self) -> Result<Option<Asset>> {
        self.prepare()?;
        let file = self.path.join(INDEX);
        if !file.try_exists().map_err(error)? {
            return Ok(None);
        }
        self.damaged = true;
        let state = manifest::parse(&read(&file, LIMIT)?, LIMIT, 32).map_err(|_| INVALID)?;
        let index = if state.get("entries").is_none() && digest(state.text("model")) {
            let bytes = state.text("json").as_bytes();
            let work = manifest::decode(bytes)?;
            let entry = Entry::new(uuid(), state.text("model").into(), bytes, &work);
            self.legacy = Some(bytes.to_vec());
            Index {
                prefs: serde_json::from_value(state["prefs"].clone()).map_err(|_| INVALID)?,
                active: Some(entry.key.clone()),
                entries: vec![entry],
            }
        } else {
            serde_json::from_value(state).map_err(|_| INVALID)?
        };
        index.check()?;
        self.index = index;
        self.damaged = false;
        self.index
            .active
            .as_ref()
            .map(|key| self.load(key))
            .transpose()
    }
    pub fn load(&self, id: &str) -> Result<Asset> {
        let e = self
            .index
            .entries
            .iter()
            .find(|e| e.key == id)
            .ok_or(MISSING)?;
        self.prepare()?;
        let json = if let Some(data) = &self.legacy {
            data.clone()
        } else {
            read(&self.manifest(&e.manifest), MAX_MANIFEST)?
        };
        if hash(&json) != e.manifest {
            return Err("本地清单不完整，请重新导入。".into());
        }
        let bytes = read(&self.model(&e.model), MAX_MODEL)?;
        if hash(&bytes) != e.model {
            return Err("本地模型不完整，请重新导入。".into());
        }
        Asset::load(bytes, &json)
    }
    fn commit(&mut self, next: Index) -> Result<()> {
        next.check()?;
        let data = serde_json::to_vec(&next).map_err(|_| INVALID)?;
        if data.len() > LIMIT {
            return Err("作品库已满，请先移除不常用的作品。".into());
        }
        self.prepare()?;
        let index = self.path.join(INDEX);
        if self.damaged {
            let backup = self.path.join(format!("desktop-backup-{}.json", uuid()));
            if !plain(&index.symlink_metadata().map_err(error)?) {
                return Err(UNSAFE.into());
            }
            fs::copy(&index, backup).map_err(error)?;
        }
        if let Some(data) = &self.legacy {
            let id = hash(data);
            if next.entries.iter().any(|e| e.manifest == id) {
                write(&self.manifest(&id), data)?;
            }
        }
        write(&index, &data)?;
        let old = std::mem::replace(&mut self.index, next);
        self.legacy = None;
        self.damaged = false;
        for e in old.entries {
            if !self.index.entries.iter().any(|x| x.model == e.model) {
                let _ = fs::remove_file(self.model(&e.model));
            }
            if !self.index.entries.iter().any(|x| x.manifest == e.manifest) {
                let _ = fs::remove_file(self.manifest(&e.manifest));
            }
        }
        Ok(())
    }
    pub fn prefs(&mut self, prefs: Prefs) -> Result<()> {
        if self.index.prefs == prefs {
            return Ok(());
        }
        self.commit(Index {
            prefs,
            ..self.index.clone()
        })
    }
    /// Selecting a work changes only the index. Playback never writes to a
    /// model or serializes a manifest, even when loading a legacy library.
    pub fn select(&mut self, key: &str) -> Result<()> {
        if self.index.active.as_deref() == Some(key) {
            return Ok(());
        }
        if !self.index.entries.iter().any(|entry| entry.key == key) {
            return Err(MISSING.into());
        }
        self.commit(Index {
            active: Some(key.to_owned()),
            ..self.index.clone()
        })
    }

    pub fn add(&mut self, asset: &Asset) -> Result<()> {
        if hash(&asset.bytes) != asset.id {
            return Err("模型数据发生变化。".into());
        }
        let json = asset.manifest_bytes();
        let digest = hash(json);
        let mut next = self.index.clone();
        // Earlier native players stored reserialized JSON. Re-importing the
        // original work should keep its key, not duplicate the entry.
        let canonical = manifest::encode(&asset.work).ok().map(|v| hash(&v));
        let same = next
            .entries
            .iter()
            .position(|e| e.model == asset.id && e.manifest == digest)
            .or_else(|| {
                next.entries
                    .iter()
                    .position(|e| e.model == asset.id && Some(&e.manifest) == canonical.as_ref())
            });
        let key = same.map_or_else(uuid, |i| next.entries[i].key.clone());
        let entry = Entry::new(key.clone(), asset.id.clone(), json, &asset.work);
        self.prepare()?;
        write(&self.model(&asset.id), &asset.bytes)?;
        write(&self.manifest(&digest), json)?;
        if let Some(i) = same {
            next.entries[i] = entry
        } else {
            next.entries.push(entry)
        }
        next.active = Some(key);
        self.commit(next)
    }
    pub fn remove(&mut self, id: &str) -> Result<()> {
        let mut next = self.index.clone();
        next.entries.retain(|e| e.key != id);
        if next.entries.len() == self.index.entries.len() {
            return Err(MISSING.into());
        }
        if next.active.as_deref() == Some(id) {
            next.active = None
        }
        self.commit(next)
    }
}
