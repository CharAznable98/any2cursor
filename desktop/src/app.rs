//! UI state for the read-only player. The stage owns the loaded work.
//! Only playback preferences can be changed by panel actions.
use crate::{
    host::{Screen, Stage},
    library::{Asset, Library, Prefs},
    preview::Preview,
    Result,
};
use glam::DVec2 as Pt;
use serde_json::{json, Value as V};
use std::{
    collections::VecDeque,
    path::PathBuf,
    sync::mpsc::{self, Receiver, TryRecvError},
};

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Page {
    Home,
    Guide,
    Library,
    Daily,
}
#[derive(Clone, Debug, PartialEq)]
pub enum Action {
    Page(Page),
    Import,
    Files(Vec<PathBuf>),
    Pause,
    Restore,
    Quit,
    Login,
    Switch(String),
    Remove(String),
    ConfirmRemove(String),
    ApplyPrefs,
    Revert,
    Play(usize),
    Restart,
    PreviewRange,
    Front,
    Set(&'static str, V),
    Choose(&'static str),
    Prompt(&'static str, String),
}
use Action::*;

#[derive(Default)]
pub struct Effect {
    pub op: i32,
    pub a: i32,
    pub b: i32,
    pub title: String,
    pub text: String,
    pub data: Vec<u8>,
}
impl Effect {
    fn new(op: i32) -> Self {
        Self {
            op,
            ..Default::default()
        }
    }
    pub fn sound(data: Vec<u8>) -> Self {
        Self {
            data,
            ..Self::new(10)
        }
    }
}
#[derive(Clone)]
enum Pending {
    Pick,
    Menu(Vec<Action>),
    Confirm(Action),
    Input(&'static str, String),
}
struct Loaded {
    asset: Asset,
    key: Option<String>,
}

pub struct App {
    pub lib: Library,
    pub stage: Option<Stage>,
    pub preview: Option<Preview>,
    pub prefs: Prefs,
    pub screens: Vec<Screen>,
    pub context: u8,
    pub login: i32,
    pub input: String,
    pub pointer: String,
    pub hotkey: bool,
    pub software: bool,
    pub page: Page,
    pub status: String,
    pub error: bool,
    pub now: f64,
    pub effects: VecDeque<Effect>,
    pub revision: u64,
    pub dirty: bool,
    pub reset_device: bool,
    pending: Option<Pending>,
    job: Option<Receiver<Result<Loaded>>>,
    preview_queue: Option<crate::preview::Queue>,
    preview_due: f64,
    cursor_clip: Option<usize>,
}
impl App {
    pub fn new(path: PathBuf, screens: Vec<Screen>, now: f64) -> Self {
        let mut lib = Library::new(path);
        let loaded = lib.open();
        let prefs = lib.index.prefs.clone();
        let mut s = Self {
            lib,
            stage: None,
            preview: None,
            prefs,
            screens,
            context: 0,
            login: 0,
            input: String::new(),
            pointer: String::new(),
            hotkey: true,
            software: false,
            page: Page::Home,
            status: String::new(),
            error: false,
            now,
            effects: VecDeque::new(),
            revision: 0,
            dirty: true,
            preview_queue: None,
            reset_device: false,
            pending: None,
            job: None,
            preview_due: f64::NEG_INFINITY,
            cursor_clip: None,
        };
        match loaded {
            Ok(Some(a)) => s.activate(a),
            Ok(None) => s.configure(),
            Err(e) => {
                s.fail(e);
                s.configure()
            }
        }
        s
    }
    pub fn busy(&self) -> bool {
        self.job.is_some()
    }
    pub fn changed(&self) -> bool {
        self.prefs != self.lib.index.prefs
    }
    pub fn note(&mut self, line: impl Into<String>) {
        self.status = line.into();
        self.error = false;
        self.dirty = true
    }
    pub fn fail(&mut self, line: impl Into<String>) {
        self.status = line.into();
        self.error = true;
        self.dirty = true
    }
    pub fn update_pointer(&mut self, pose: crate::player::Pose) {
        if self.lib.index.prefs.pointer != "work" {
            return;
        }
        let Some(stage) = &self.stage else { return };
        let asset = &stage.asset;
        let next = std::iter::once(pose.base)
            .chain(pose.overlay)
            .chain(pose.layers.into_iter().flatten())
            .rev()
            .find(|t| {
                asset.work()["clipOptions"][&asset.model.names[t.clip]]
                    .get("cursor")
                    .is_some()
            })
            .map(|t| t.clip);
        if self.cursor_clip != next {
            self.cursor_clip = next;
            self.send_config(true);
        }
    }
    pub fn configure(&mut self) {
        self.send_config(false);
    }
    fn send_config(&mut self, style_only: bool) {
        let p = &self.lib.index.prefs;
        let (code, data) = self.stage.as_ref().map_or_else(Default::default, |s| {
            s.asset.cursor_config(p, self.cursor_clip)
        });
        let flags = (self.stage.is_some() as i32) | ((p.paused as i32) << 1) | (code << 2);
        self.effects.push_back(Effect {
            a: i32::from(p.flags())
                | (i32::from(style_only) << 10)
                | self.stage.as_ref().map_or(0, |s| s.asset.native_flags()),
            data,
            b: flags,
            title: self
                .stage
                .as_ref()
                .and_then(|s| s.asset.work()["prop"]["label"].as_str())
                .unwrap_or_default()
                .into(),
            text: p.excluded.join("|"),
            ..Effect::new(1)
        });
        self.dirty = true;
    }
    fn stop_audio(&mut self) {
        self.effects.push_back(Effect::sound(vec![]));
    }
    fn activate(&mut self, a: Asset) {
        self.reset_device = true;
        self.cursor_clip = None;
        // Coverage belongs to the window. The shell reports only changes,
        // so a replacement stage must inherit it until the panel is left.
        let mut stage = Stage::new(a);
        stage.cover(self.stage.as_ref().is_some_and(Stage::covered));
        self.stage = Some(stage);
        self.prefs = self.lib.index.prefs.clone();
        self.page(Page::Home);
        self.configure();
    }
    fn page(&mut self, page: Page) {
        self.page = page;
        self.status.clear();
        self.error = false;
        self.revision += 1;
        self.dirty = true;
        self.preview = None;
        self.stop_audio();
    }
    pub fn asset(&self) -> Result<&Asset> {
        self.stage
            .as_ref()
            .map(|s| &s.asset)
            .ok_or_else(|| "请先导入作品。".into())
    }
    pub fn refresh(&mut self, area: Option<Pt>) -> bool {
        if let Some(job) = &self.job {
            let result = match job.try_recv() {
                Ok(v) => Some(v),
                Err(TryRecvError::Empty) => None,
                Err(_) => Some(Err("无法处理文件。".into())),
            };
            if let Some(result) = result {
                self.job = None;
                if let Err(e) = result.and_then(|job| self.complete(job)) {
                    self.fail(e);
                }
            }
        }
        if let (Some(area), Some(stage)) = (area, &self.stage) {
            let a = &stage.asset;
            if self.preview.as_ref().is_none_or(|p| p.area != area) {
                self.preview = if self.page == Page::Guide {
                    Preview::playfield(a, self.now, area, f64::from(self.prefs.size), false)
                } else {
                    Preview::new(a, self.now, area)
                }
                .ok();
                self.preview_due = f64::NEG_INFINITY;
            }
            if let Some(p) = &mut self.preview {
                let queue = self.preview_queue.get_or_insert_with(Default::default);
                self.dirty |= queue.collect(&p.scene, &mut p.picture);
                if crate::host::frame_due(self.preview_due, self.now) {
                    use crate::preview::Submission;
                    let interactive = self.page == Page::Guide;
                    let fps = if interactive || p.manual.is_some() {
                        30
                    } else {
                        15
                    };
                    let view = p.frame(a, self.now, self.prefs.volume, interactive);
                    let result = queue.submit(&p.scene, p.pose, view, self.now, &mut p.picture);
                    if result != Submission::Busy {
                        // Keep the cadence across late OS timer ticks. Asynchronous
                        // frames invalidate the panel when collected, not on submission.
                        self.preview_due = crate::host::next_frame(self.preview_due, self.now, fps);
                        self.dirty |= result == Submission::Rendered;
                    }
                    if let Some(wav) = p.audio.take() {
                        self.effects.push_back(Effect::sound(wav));
                    }
                }
            }
        } else {
            // Closing the window also releases the worker and its buffers.
            self.preview_queue = None;
            if self.page == Page::Guide && self.preview.take().is_some() {
                self.stop_audio();
            }
        }
        std::mem::take(&mut self.dirty)
    }
    fn spawn(&mut self, task: impl FnOnce() -> Result<Loaded> + Send + 'static) -> Result<()> {
        if self.job.is_some() {
            return Err("请等待当前文件处理完成。".into());
        }
        let (tx, rx) = mpsc::channel();
        std::thread::Builder::new()
            .name("work-loader".into())
            .stack_size(4 * 1024 * 1024)
            .spawn(move || {
                let _ = tx.send(task());
            })
            .map_err(|e| e.to_string())?;
        self.job = Some(rx);
        self.dirty = true;
        Ok(())
    }
    fn complete(&mut self, loaded: Loaded) -> Result<()> {
        if let Some(key) = loaded.key {
            self.lib.select(&key)?;
        } else {
            self.lib.add(&loaded.asset)?;
        }
        self.activate(loaded.asset);
        self.note("");
        Ok(())
    }
    fn request(&mut self, op: i32, title: &str, text: &str, pending: Pending) {
        self.pending = Some(pending);
        self.effects.push_back(Effect {
            title: title.into(),
            text: text.into(),
            ..Effect::new(op)
        })
    }
    fn menu(&mut self, title: &str, items: Vec<(String, Action)>) {
        let (names, actions): (Vec<_>, Vec<_>) = items
            .into_iter()
            .map(|(k, v)| (k.replace(['\n', '\r', '\0'], " "), v))
            .unzip();
        self.request(6, title, &names.join("\n"), Pending::Menu(actions));
    }
    fn confirm(&mut self, title: &str, body: &str, action: Action) {
        self.request(7, title, body, Pending::Confirm(action))
    }
    fn prompt(&mut self, key: &'static str, title: String, text: &str) {
        self.request(
            if key == "excluded" { 5 } else { 4 },
            &title,
            text,
            Pending::Input(key, title.clone()),
        )
    }
    pub fn reply(&mut self, value: Option<&str>) {
        let Some(pending) = self.pending.take() else {
            return;
        };
        let Some(v) = value else {
            self.dirty = true;
            return;
        };
        if let Err(e) = self.respond(pending.clone(), v) {
            if let Pending::Input(t, title) = pending {
                self.effects.push_back(Effect {
                    title: "请检查输入".into(),
                    text: e.clone(),
                    ..Effect::new(11)
                });
                self.prompt(t, title, v);
            }
            self.fail(e)
        }
    }
    fn respond(&mut self, pending: Pending, v: &str) -> Result<()> {
        match pending {
            Pending::Confirm(action) => {
                if v == "1" {
                    self.perform(action, true)?
                }
            }
            Pending::Menu(list) => {
                if let Some(i) = v.parse::<usize>().ok().and_then(|i| list.get(i)) {
                    self.perform(i.clone(), false)?
                }
            }
            Pending::Pick => self.perform(Files(v.lines().map(PathBuf::from).collect()), true)?,
            Pending::Input(key, _) => {
                let value = if key == "excluded" {
                    json!(v
                        .lines()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>())
                } else {
                    json!(v.trim().parse::<u16>().map_err(|_| "请输入整数。")?)
                };
                self.set(key, value)?;
            }
        }
        Ok(())
    }
    pub fn action(&mut self, action: Action) {
        if let Err(e) = self.perform(action, false) {
            self.fail(e)
        }
    }
    fn set(&mut self, key: &str, value: V) -> Result<()> {
        let mut v = serde_json::to_value(&self.prefs).map_err(|e| e.to_string())?;
        *v.get_mut(key).ok_or("未知的播放偏好。")? = value;
        let prefs: Prefs = serde_json::from_value(v).map_err(|_| "请检查选项的取值范围。")?;
        prefs.check()?;
        self.prefs = prefs;
        self.note(if self.changed() {
            "偏好尚未保存。"
        } else {
            ""
        });
        Ok(())
    }
    pub fn value(&self, key: &str) -> V {
        serde_json::to_value(&self.prefs).unwrap_or_default()[key].clone()
    }
    fn choose(&mut self, key: &'static str) -> Result<()> {
        let mut options: Vec<(String, String)> = Vec::new();
        match key {
            "pointer" => {
                for (id, name) in [
                    ("system", "系统默认"),
                    ("work", "跟随作品"),
                    ("amber", "琥珀"),
                    ("crosshair", "十字"),
                ] {
                    options.push((name.into(), id.into()));
                }
            }
            "screen" => {
                options.push(("启动时指针所在的屏幕".into(), "auto".into()));
                for (i, screen) in self.screens.iter().enumerate() {
                    options.push((
                        format!(
                            "屏幕 {} · {} × {}",
                            i + 1,
                            screen.size().x.round(),
                            screen.size().y.round()
                        ),
                        screen.id.to_string(),
                    ));
                }
            }
            _ => return Err("未知的播放偏好。".into()),
        }
        let selected = self.value(key);
        self.menu(
            "选择",
            options
                .into_iter()
                .map(|(name, value)| {
                    let text = if selected == value {
                        format!("✓  {name}")
                    } else {
                        name
                    };
                    (text, Set(key, json!(value)))
                })
                .collect(),
        );
        Ok(())
    }
    fn perform(&mut self, action: Action, confirmed: bool) -> Result<()> {
        self.dirty = true;
        if self.busy() && !matches!(action, Pause | Restore | Quit | Play(_) | Restart) {
            return Err("正在处理文件，请稍候。".into());
        }
        if !confirmed
            && self.changed()
            && matches!(action, Import | Files(_) | Switch(_) | Quit | Revert)
        {
            self.confirm(
                "放弃尚未保存的偏好？",
                "仍会使用上次保存的播放设置。",
                action,
            );
            return Ok(());
        }
        match action {
            Page(p) => self.page(p),
            Import => self.request(2, "导入作品", "work", Pending::Pick),
            Files(files) => {
                self.note("正在读取作品…");
                self.spawn(move || {
                    Ok(Loaded {
                        asset: Asset::import(&files)?,
                        key: None,
                    })
                })?;
            }
            Pause | Restore => {
                let mut p = self.lib.index.prefs.clone();
                if matches!(action, Pause) {
                    p.paused = !p.paused;
                } else {
                    p.pointer = "system".into();
                }
                let changed = p.pointer != self.lib.index.prefs.pointer;
                let paused = p.paused;
                self.lib.prefs(p)?;
                self.prefs.paused = paused;
                if changed || matches!(action, Restore) {
                    self.prefs.pointer = "system".into()
                }
                self.stop_audio();
                self.configure();
                self.note(if matches!(action, Restore) {
                    "已恢复系统指针。"
                } else if paused {
                    "已暂停显示，鼠标监听已停止。"
                } else {
                    "已继续显示。"
                });
            }
            Quit => self.effects.push_back(Effect::new(8)),
            Login => self.effects.push_back(Effect {
                a: (self.login == 0) as i32,
                ..Effect::new(9)
            }),
            Switch(key) => {
                if self.lib.index.active.as_ref() == Some(&key) && self.stage.is_some() {
                    self.prefs = self.lib.index.prefs.clone();
                    self.page(Page::Home);
                    self.note("");
                } else {
                    let local = self.lib.clone();
                    self.note("正在打开作品…");
                    self.spawn(move || {
                        Ok(Loaded {
                            asset: local.load(&key)?,
                            key: Some(key),
                        })
                    })?;
                }
            }
            Remove(id) => self.confirm(
                "从作品库移除？",
                if self.changed() && self.lib.index.active.as_ref() == Some(&id) {
                    "移除当前作品会放弃尚未保存的偏好。原始文件会保留。"
                } else {
                    "只移除本机作品库中的副本，原始文件会保留。"
                },
                ConfirmRemove(id),
            ),
            ConfirmRemove(id) => {
                let active = self.lib.index.active.as_ref() == Some(&id);
                self.lib.remove(&id)?;
                if active {
                    self.prefs = self.lib.index.prefs.clone();
                    self.preview = None;
                    self.stage = None;
                    self.stop_audio();
                    self.reset_device = true;
                    self.configure();
                }
                if self.lib.index.entries.is_empty() {
                    self.page(Page::Home);
                }
                self.note("已从作品库移除。")
            }
            ApplyPrefs => {
                let rebase = self.lib.index.prefs.screen != self.prefs.screen
                    || self.lib.index.prefs.size != self.prefs.size;
                let mute = self.lib.index.prefs.volume != 0 && self.prefs.volume == 0;
                self.lib.prefs(self.prefs.clone())?;
                if mute {
                    self.stop_audio();
                }
                if rebase {
                    if let Some(s) = &mut self.stage {
                        s.rebase()
                    }
                }
                self.configure();
                self.note("偏好已保存。")
            }
            Revert => {
                self.prefs = self.lib.index.prefs.clone();
                self.note("已还原播放偏好。");
            }
            Play(i) => {
                if self.page == Page::Guide && i < self.asset()?.model.names.len() {
                    if let Some(p) = &mut self.preview {
                        p.play(i, self.now);
                        self.preview_due = f64::NEG_INFINITY;
                    }
                }
            }
            Front => self.turn_preview(None),
            PreviewRange => {
                if let Some(p) = &self.preview {
                    self.preview = Some(Preview::playfield(
                        self.asset()?,
                        self.now,
                        p.area,
                        p.size,
                        p.scale == 1.,
                    )?);
                    self.stop_audio();
                    self.preview_due = f64::NEG_INFINITY;
                }
            }
            Restart => {
                if let Some(p) = &mut self.preview {
                    p.restart(self.now);
                    self.preview_due = f64::NEG_INFINITY;
                }
            }
            Set(t, v) => self.set(t, v)?,
            Choose(t) => self.choose(t)?,
            Prompt(key, title) => {
                let text = if key == "excluded" {
                    self.prefs.excluded.join("\n")
                } else {
                    self.value(key).to_string()
                };
                self.prompt(key, title, &text)
            }
        }
        Ok(())
    }
    pub fn turn_preview(&mut self, delta: Option<f64>) {
        if let Some(p) = &mut self.preview {
            p.turn = delta.map_or(0., |d| (p.turn + d) % std::f64::consts::TAU);
            self.preview_due = f64::NEG_INFINITY;
            self.dirty = true;
        }
    }
}
