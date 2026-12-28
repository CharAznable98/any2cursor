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
    pub work: Value,
    // Pre-native libraries hashed the file with its original JSON key order.
    // Only an unmodified import can match that digest.
    source_manifest: Option<String>,
    pub layers: Vec<Vec<bool>>,
    pub(crate) rig: Arc<crate::rig::Plan>,
}
impl Asset {
    /// Each consumer has independent animation history, sharing only the
    /// immutable model and its precompiled work configuration.
    pub fn animator(&self) -> crate::animation::Animator {
        crate::animation::Animator::configured(&self.model, &self.rig)
    }
    pub fn load(bytes: Vec<u8>, json: Option<&[u8]>, name: &str) -> Result<Self> {
        let manifest = json.map(manifest::decode).transpose()?;
        let model = Model::load(&bytes)?;
        let w = manifest.unwrap_or_else(|| manifest::blank(name, &model.names[0]));
        let layers = Self::check(&model, &w)?;
        let rig = crate::rig::Plan::compile(&model, &w)?;
        Ok(Self {
            id: hash(&bytes),
            source_manifest: json.map(hash),
            bytes: Arc::new(bytes),
            model: Arc::new(model),
            work: w,
            layers,
            rig,
        })
    }
    fn check(model: &Model, w: &Value) -> Result<Vec<Vec<bool>>> {
        manifest::encode(w)?;
        Program::compile(w, &model.names)?;
        model.layers(w)
    }
    pub fn edited(&self, w: Value) -> Result<Self> {
        let layers = Self::check(&self.model, &w)?;
        let rig = crate::rig::Plan::compile(&self.model, &w)?;
        Ok(Self {
            bytes: self.bytes.clone(),
            id: self.id.clone(),
            source_manifest: None,
            model: self.model.clone(),
            work: w,
            layers,
            rig,
        })
    }
    pub fn from_zip(data: &[u8]) -> Result<Self> {
        let (bytes, json) = archive::unpack(data)?;
        Self::load(bytes, Some(&json), "")
    }
    pub fn import(paths: &[PathBuf]) -> Result<Self> {
        let find = |ext: &str| {
            paths
                .iter()
                .find(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case(ext)))
        };
        if paths.len() == 1 {
            if let Some(path) = find("zip") {
                return Self::from_zip(&read(path, MAX_ZIP)?);
            }
            if paths[0].is_dir() {
                directory(&paths[0])?;
                return Self::import(&[paths[0].join("model.glb"), paths[0].join("manifest.json")]);
            }
        }
        if let Some(p) = find("glb") {
            let json = find("json");
            if paths.len() == 1 + usize::from(json.is_some()) {
                let meta = json.map(|path| read(path, MAX_MANIFEST)).transpose()?;
                return Self::load(
                    read(p, MAX_MODEL)?,
                    meta.as_deref(),
                    p.file_stem().and_then(|s| s.to_str()).unwrap_or(""),
                );
            }
        }
        Err("请选择一个作品 ZIP，或一个 GLB 和可选的 JSON 清单。".into())
    }
    pub fn export(&self, path: &Path, kind: &str) -> Result<PathBuf> {
        let json = manifest::encode(&self.work)?;
        match kind {
            "zip" => write(path, &archive::pack(&self.bytes, &json)?)?,
            "json" => write(path, &json)?,
            "glb" => write(path, &self.bytes)?,
            "folder" => {
                directory(path)?;
                for i in 1..10000 {
                    let dir = path.join(if i == 1 {
                        "Any2Cursor".to_owned()
                    } else {
                        format!("Any2Cursor-{i}")
                    });
                    match fs::create_dir(&dir) {
                        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                        Err(e) => return Err(error(e)),
                        _ => (),
                    }
                    let glb = dir.join("model.glb");
                    if let Err(e) = write(&glb, &self.bytes)
                        .and_then(|_| write(&dir.join("manifest.json"), &json))
                    {
                        let _ = fs::remove_file(glb);
                        let _ = fs::remove_dir(dir);
                        return Err(e);
                    }
                    return Ok(dir);
                }
                return Err("请在其他文件夹中导出。".into());
            }
            _ => return Err("未知导出格式。".into()),
        }
        Ok(path.to_owned())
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
        Asset::load(bytes, Some(&json), "")
    }
    fn commit(&mut self, next: Index) -> Result<()> {
        next.check()?;
        let data = serde_json::to_vec(&next).map_err(|_| INVALID)?;
        if data.len() > LIMIT {
            return Err("作品库已满，请先导出并移除不常用的作品。".into());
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
    pub fn save(&mut self, asset: &Asset, id: Option<&str>, prefs: Prefs) -> Result<()> {
        let json = manifest::encode(&asset.work)?;
        let manifest = hash(&json);
        let mut next = self.index.clone();
        let old = match id {
            Some(key) => Some(
                next.entries
                    .iter()
                    .position(|e| e.key == key && e.model == asset.id)
                    .ok_or(MISSING)?,
            ),
            None => next
                .entries
                .iter()
                .position(|e| e.model == asset.id && e.manifest == manifest)
                .or_else(|| {
                    let original = asset.source_manifest.as_ref()?;
                    next.entries
                        .iter()
                        .position(|e| e.model == asset.id && e.manifest == *original)
                }),
        };
        let key = old.map_or_else(uuid, |i| next.entries[i].key.clone());
        let entry = Entry::new(key.clone(), asset.id.clone(), &json, &asset.work);
        self.prepare()?;
        if id.is_none() {
            if hash(&asset.bytes) != asset.id {
                return Err("模型数据发生变化。".into());
            }
            write(&self.model(&asset.id), &asset.bytes)?;
        }
        if id.is_none() || old.is_none_or(|i| next.entries[i].manifest != manifest) {
            write(&self.manifest(&manifest), &json)?
        }
        if let Some(i) = old {
            next.entries[i] = entry
        } else {
            next.entries.push(entry)
        }
        next.active = Some(key);
        next.prefs = prefs;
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
