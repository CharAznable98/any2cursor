//! One UI-thread application. Modal dialogs and other OS requests leave the
//! borrow scope via an effect queue. Decoding and export never run inside a
//! window procedure or on the input-monitor thread.
use crate::{
    editor::{self, Field, Preview, Quick},
    host::{Screen, Stage},
    library::{self, Asset, Library, Prefs},
    manifest, Fields, Result,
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
    Events,
    Clips,
    Clip(usize),
    Rules,
    Rule(usize),
    Condition(usize),
    Timing,
    Motion,
    Quick,
    Inspect,
}
impl Page {
    pub fn editor(self) -> bool {
        !matches!(self, Self::Home | Self::Guide | Self::Library | Self::Daily)
    }
}
#[derive(Clone, Debug, PartialEq)]
pub enum Target {
    Work(Field),
    Preference(&'static str),
    Quick(usize),
    Wait,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Format {
    Text,
    Code,
    Notes,
    Lines,
    Json,
    Number,
}
#[derive(Clone, Debug, PartialEq)]
pub enum Action {
    Page(Page),
    Import,
    ImportJson,
    Files(Vec<PathBuf>),
    Export,
    SaveAs(&'static str),
    Pause,
    Restore,
    Quit,
    Login,
    Switch(String),
    Remove(String),
    ConfirmRemove(String),
    Apply,
    ApplyPrefs,
    Revert,
    Undo,
    Play(usize),
    Restart,
    Set(Target, V),
    Choose(Target),
    Edit(Target, String, Format),
    Move(&'static str),
    AddRule,
    Template(usize),
    DeleteRule(usize),
    Shift(usize, bool),
    CopyRule(usize),
    QuickBuild,
    Bone(usize),
    BoneToggle(usize, String),
    Visit(usize, String),
    ConditionType,
    Paint(bool),
    Front,
    ClearTiming,
    PickNode(&'static str),
    AddMotion(&'static str, String),
    RemoveMotion(&'static str, usize),
}
use Action::*;
use Target::*;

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
    Pick(bool),
    Save(&'static str),
    Menu(Vec<Action>),
    Confirm(Action),
    Input(Target, String, Format),
}
enum Job {
    Load(Box<Asset>, Option<String>, Page),
    Export(PathBuf),
    Manifest(V),
}

pub struct App {
    pub lib: Library,
    pub stage: Option<Stage>,
    pub draft: Option<Asset>,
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
    pub branch: String,
    pub quick: Quick,
    pub history: Vec<V>,
    pub status: String,
    pub error: bool,
    pub now: f64,
    pub effects: VecDeque<Effect>,
    pub revision: u64,
    pub dirty: bool,
    pub reset_device: bool,
    pub ellipse: bool,
    pending: Option<Pending>,
    job: Option<Receiver<Result<Job>>>,
    preview_queue: Option<crate::preview::Queue>,
    preview_due: f64,
}
impl App {
    pub fn new(path: PathBuf, screens: Vec<Screen>, now: f64) -> Self {
        let mut lib = Library::new(path);
        let loaded = lib.open();
        let prefs = lib.index.prefs.clone();
        let mut s = Self {
            lib,
            stage: None,
            draft: None,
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
            branch: String::new(),
            quick: Quick::new(),
            history: vec![],
            status: String::new(),
            error: false,
            now,
            effects: VecDeque::new(),
            revision: 0,
            dirty: true,
            preview_queue: None,
            reset_device: false,
            ellipse: true,
            pending: None,
            job: None,
            preview_due: f64::NEG_INFINITY,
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
        self.stage
            .as_ref()
            .zip(self.draft.as_ref())
            .is_some_and(|(s, d)| s.asset.work != d.work)
            || self.prefs != self.lib.index.prefs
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
    pub fn configure(&mut self) {
        let p = &self.lib.index.prefs;
        let cursor = self
            .stage
            .as_ref()
            .map_or("system", |s| p.cursor(&s.asset.work));
        let code = match cursor {
            "crosshair" => 2,
            "amber" => 1,
            _ => 0,
        };
        let flags = (self.stage.is_some() as i32) | ((p.paused as i32) << 1) | (code << 2);
        self.effects.push_back(Effect {
            a: p.flags() as i32,
            b: flags,
            text: p.excluded.join("|"),
            ..Effect::new(1)
        });
        self.dirty = true;
    }
    fn stop_audio(&mut self) {
        self.effects.push_back(Effect::sound(vec![]));
    }
    fn activate(&mut self, a: Asset) {
        self.stop_audio();
        self.reset_device = true;
        self.stage = Some(Stage::new(a.clone()));
        self.draft = Some(a);
        self.history.clear();
        self.quick = Quick::new();
        self.prefs = self.lib.index.prefs.clone();
        self.preview = None;
        self.page = Page::Home;
        self.revision += 1;
        self.configure();
    }
    fn page(&mut self, page: Page) {
        self.page = page;
        self.revision += 1;
        self.dirty = true;
        self.preview = None;
        self.stop_audio();
    }
    fn replace(&mut self, w: V, undo: bool) -> Result<()> {
        let a = self.asset()?;
        if w == a.work {
            return Ok(());
        }
        let next = a.edited(w)?;
        if undo {
            if self.history.len() == 32 {
                self.history.remove(0);
            }
            self.history.push(self.draft.as_ref().unwrap().work.clone());
        }
        self.draft = Some(next);
        self.preview = None;
        self.note("修改仅在预览中生效，满意后点「应用到桌面」。");
        Ok(())
    }
    pub fn asset(&self) -> Result<&Asset> {
        self.draft.as_ref().ok_or_else(|| "请先导入作品。".into())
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
        if let (Some(area), Some(a)) = (area, &self.draft) {
            if self.preview.as_ref().is_none_or(|p| p.area != area) {
                self.preview = Preview::new(a, self.now, area).ok();
                self.preview_due = f64::NEG_INFINITY;
            }
            if let Some(p) = &mut self.preview {
                let queue = self.preview_queue.get_or_insert_with(Default::default);
                self.dirty |= queue.collect(&p.scene, &mut p.picture);
                if crate::host::frame_due(self.preview_due, self.now) {
                    use crate::preview::Submission;
                    let fps = if p.painting {
                        5
                    } else if self.page.editor() || p.manual.is_some() {
                        30
                    } else {
                        15
                    };
                    let view = p.frame(a, self.now, self.prefs.volume, self.page.editor());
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
        }
        std::mem::take(&mut self.dirty)
    }
    fn spawn(&mut self, task: impl FnOnce() -> Result<Job> + Send + 'static) -> Result<()> {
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
    fn complete(&mut self, job: Job) -> Result<()> {
        match job {
            Job::Load(a, key, page) => {
                let p = self.lib.index.prefs.clone();
                self.lib.save(&a, key.as_deref(), p)?;
                self.activate(*a);
                self.page(page);
                if page == Page::Events {
                    self.note("已选择第一段动画作为待机。可以为鼠标事件选择动作。");
                } else if self.prefs.paused {
                    self.note("作品已载入，当前已暂停。")
                } else {
                    self.note("已应用到桌面。")
                }
            }
            Job::Export(file) => self.note(format!("已导出到 {}", file.display())),
            Job::Manifest(w) => {
                self.replace(w, true)?;
                self.page(Page::Events);
            }
        }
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
    fn prompt(&mut self, t: Target, title: String, fmt: Format, text: String) {
        self.request(
            if matches!(fmt, Format::Json | Format::Lines | Format::Code) {
                5
            } else {
                4
            },
            &title,
            &text,
            Pending::Input(t, title.clone(), fmt),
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
            if let Pending::Input(t, title, fmt) = pending {
                self.effects.push_back(Effect {
                    title: "请检查输入".into(),
                    text: e.clone(),
                    ..Effect::new(11)
                });
                self.prompt(t, title, fmt, v.to_owned());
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
            Pending::Pick(manifest) => {
                let files: Vec<_> = v.lines().map(PathBuf::from).collect();
                if manifest {
                    if files.len() != 1 {
                        return Err("请选择一个清单文件。".into());
                    }
                    self.note("正在读取清单…");
                    self.spawn(move || {
                        Ok(Job::Manifest(manifest::decode(&library::read(
                            &files[0],
                            manifest::MAX_MANIFEST,
                        )?)?))
                    })?;
                } else {
                    self.perform(Files(files), true)?
                }
            }
            Pending::Save(kind) => {
                let file = PathBuf::from(v);
                let a = self.asset()?.clone();
                self.note("正在导出作品…");
                self.spawn(move || Ok(Job::Export(a.export(&file, kind)?)))?;
            }
            Pending::Input(t, _, fmt) => {
                let raw = v.trim();
                let value = match fmt {
                    Format::Code => json!(raw),
                    Format::Notes => {
                        let pitches = raw
                            .split(|c: char| c == ',' || c == '，' || c.is_whitespace())
                            .filter(|s| !s.is_empty())
                            .map(|s| s.parse::<u16>())
                            .collect::<std::result::Result<Vec<_>, _>>()
                            .map_err(|_| "请用逗号分隔音高，例如 587, 784, 880")?;
                        json!(pitches)
                    }
                    Format::Text => {
                        if raw.is_empty() {
                            V::Null
                        } else {
                            json!(raw)
                        }
                    }
                    Format::Lines => json!(v
                        .lines()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()),
                    Format::Number => {
                        let n: V = serde_json::from_str(raw).map_err(|_| "请输入数字。")?;
                        if !n.is_number() {
                            return Err("请输入数字。".into());
                        }
                        n
                    }
                    Format::Json => {
                        if raw.is_empty() {
                            V::Null
                        } else if t == Work(Field::Manifest) {
                            manifest::decode(raw.as_bytes())?
                        } else {
                            manifest::parse(raw.as_bytes(), manifest::MAX_MANIFEST, 32)?
                        }
                    }
                };
                if matches!(t, Work(Field::EntireRule(_))) && value.is_null() {
                    return Err("请输入规则，或使用删除按钮。".into());
                }
                self.set(t, value)?;
            }
        }
        Ok(())
    }
    pub fn action(&mut self, action: Action) {
        if let Err(e) = self.perform(action, false) {
            self.fail(e)
        }
    }
    fn set(&mut self, t: Target, value: V) -> Result<()> {
        match t {
            Work(field) => {
                let w = field.put(self.asset()?, value)?;
                self.replace(w, true)?;
            }
            Preference(k) => {
                let mut v = serde_json::to_value(&self.prefs).map_err(|e| e.to_string())?;
                v[k] = value;
                let prefs: Prefs =
                    serde_json::from_value(v).map_err(|_| "请检查选项的取值范围。")?;
                prefs.check()?;
                self.prefs = prefs;
                self.note("设置已调整，请保存以应用。")
            }
            Target::Quick(i) => {
                self.quick.choices[i] = value.as_u64().map(|n| n as usize);
            }
            Wait => {
                self.quick.wait = value
                    .as_u64()
                    .filter(|n| (1..=3600000).contains(n))
                    .ok_or("请填写 1 到 3600000 之间的毫秒数。")?
                    as u32;
            }
        }
        self.dirty = true;
        Ok(())
    }
    pub fn value(&self, t: &Target) -> V {
        match t {
            Work(f) => self.draft.as_ref().map_or(V::Null, |a| f.get(a).clone()),
            Preference(k) => serde_json::to_value(&self.prefs).unwrap_or_default()[*k].clone(),
            Target::Quick(i) => json!(self.quick.choices[*i]),
            Wait => json!(self.quick.wait),
        }
    }
    fn choose(&mut self, t: Target) -> Result<()> {
        let mut options = Vec::<(String, V)>::new();
        let mut list = |pairs: &[(&str, &str)]| {
            for (k, label) in pairs {
                options.push((
                    label.to_string(),
                    if k.is_empty() { V::Null } else { json!(k) },
                ));
            }
        };
        match &t {
            Preference("pointer") => list(&[
                ("system", "系统默认"),
                ("work", "跟随作品"),
                ("amber", "琥珀"),
                ("crosshair", "十字"),
            ]),
            Preference("screen") => {
                list(&[("auto", "启动时指针所在的屏幕")]);
                for (i, s) in self.screens.iter().enumerate() {
                    options.push((
                        format!(
                            "屏幕 {} · {} × {}",
                            i + 1,
                            s.size().x.round(),
                            s.size().y.round()
                        ),
                        json!(s.id.to_string()),
                    ))
                }
            }
            Work(Field::Root("cursor")) => {
                list(&[("", "系统默认"), ("amber", "琥珀"), ("crosshair", "十字")])
            }
            Work(Field::Option(_, "interrupt")) => list(&[
                ("", "播完为止"),
                ("input", "任意输入"),
                ("move", "鼠标移动"),
                ("chase", "重新追赶"),
            ]),
            Work(Field::Orbit("direction")) => {
                list(&[("either", "任意方向"), ("cw", "顺时针"), ("ccw", "逆时针")])
            }
            Work(Field::Orbit("unit")) => list(&[("radius", "角色半径"), ("dip", "屏幕 DIP")]),
            Work(Field::Rule(_, "play")) => list(&[("once", "播放一次"), ("loop", "循环")]),
            Work(Field::Rule(_, "facing")) => list(&[
                ("", "按模型设置"),
                ("pointer", "朝向指针"),
                ("heading", "沿运动方向"),
                ("mirror", "水平翻转"),
            ]),
            Work(Field::At(path)) => {
                let key = path.rsplit('/').next().unwrap_or_default();
                if key == "clip" {
                    let a = self.asset()?;
                    for name in &a.model.names {
                        options.push((manifest::label(&a.work, name).to_owned(), json!(name)))
                    }
                } else {
                    list(&crate::conditions::choices(key));
                }
            }
            Work(Field::Rule(_, "when")) => {
                for (k, name) in crate::conditions::choices("event") {
                    options.push((name.to_string(), json!({"event":k})))
                }
            }
            Work(Field::Event(_) | Field::Rule(_, "clip")) | Target::Quick(_) => {
                let a = self.asset()?;
                if !matches!(t, Work(Field::Event(0))) {
                    list(&[("", "不绑定")]);
                }
                for (i, name) in a.model.names.iter().enumerate() {
                    options.push((
                        format!(
                            "{}  ·  {:.2} s",
                            manifest::label(&a.work, name),
                            a.model.durations[i] / 1000.
                        ),
                        if matches!(t, Target::Quick(_)) {
                            json!(i)
                        } else {
                            json!(name)
                        },
                    ))
                }
            }
            _ => return Err("这个选项不能直接选择。".into()),
        }
        let selected = self.value(&t);
        self.menu(
            "选择",
            options
                .into_iter()
                .map(|(name, v)| {
                    let text = if v == selected {
                        format!("✓  {name}")
                    } else {
                        name
                    };
                    (text, Set(t.clone(), v))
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
            self.confirm("放弃尚未应用的修改？", "已保存的作品和偏好会保留。", action);
            return Ok(());
        }
        match action {
            Page(p) => self.page(p),
            Visit(index, path) => {
                let w = &self.asset()?.work;
                if !path.starts_with(&format!("/rules/{index}/when")) || w.pointer(&path).is_none()
                {
                    return Err("找不到条件".into());
                }
                self.branch = path;
                self.page(Page::Condition(index));
            }
            ConditionType => {
                let f = Field::At(self.branch.clone());
                let node = f.get(self.asset()?);
                let current = crate::conditions::kind(node).0;
                let mut opts = vec![];
                for (k, title) in crate::conditions::KINDS {
                    let label = if current == k {
                        format!("✓  {title}")
                    } else {
                        title.to_owned()
                    };
                    opts.push((
                        label,
                        Set(Work(f.clone()), crate::conditions::wrap(node, k)),
                    ));
                }
                self.menu("选择条件类型", opts)
            }
            Import | ImportJson => self.request(
                2,
                "导入作品",
                if matches!(action, ImportJson) {
                    "json"
                } else {
                    "work"
                },
                Pending::Pick(matches!(action, ImportJson)),
            ),
            Files(files) => {
                let bare = files.len() == 1
                    && files[0]
                        .extension()
                        .is_some_and(|s| s.eq_ignore_ascii_case("glb"));
                self.note("正在检查模型和动画…");
                let page = if bare { Page::Events } else { Page::Home };
                self.spawn(move || Ok(Job::Load(Box::new(Asset::import(&files)?), None, page)))?;
            }
            Export => {
                self.asset()?;
                self.menu(
                    "导出当前作品",
                    vec![
                        ("作品 ZIP".into(), SaveAs("zip")),
                        ("分别导出模型和清单".into(), SaveAs("folder")),
                        ("只导出互动清单".into(), SaveAs("json")),
                        ("只导出 3D 模型".into(), SaveAs("glb")),
                    ],
                )
            }
            SaveAs(kind) => self.request(3, "导出作品", kind, Pending::Save(kind)),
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
                let mut local = Library::new(self.lib.path.clone());
                local.index = self.lib.index.clone();
                if self.lib.index.active.as_ref() == Some(&key) && self.stage.is_some() {
                    self.activate(self.stage.as_ref().unwrap().asset.clone());
                } else {
                    self.note("正在打开作品…");
                    self.spawn(move || {
                        Ok(Job::Load(
                            Box::new(local.load(&key)?),
                            Some(key),
                            Page::Home,
                        ))
                    })?;
                }
            }
            Remove(id) => self.confirm(
                "从作品库移除？",
                "尚未导出的修改将丢失。原始导入文件不会被删除。",
                ConfirmRemove(id),
            ),
            ConfirmRemove(id) => {
                let active = self.lib.index.active.as_ref() == Some(&id);
                self.lib.remove(&id)?;
                if active {
                    self.draft = None;
                    self.preview = None;
                    self.stage = None;
                    self.history.clear();
                    self.stop_audio();
                    self.reset_device = true;
                    self.configure();
                }
                if self.lib.index.entries.is_empty() {
                    self.page(Page::Home);
                }
                self.note("已从作品库移除。")
            }
            Apply => {
                let a = self.asset()?.clone();
                let active = self.lib.index.active.clone();
                self.lib.save(&a, active.as_deref(), self.prefs.clone())?;
                self.activate(a);
                self.note(if self.prefs.paused {
                    "已保存，当前仍处于暂停状态。"
                } else {
                    "已应用到桌面。"
                })
            }
            ApplyPrefs => {
                let rebase = self.lib.index.prefs.screen != self.prefs.screen
                    || self.lib.index.prefs.size != self.prefs.size;
                self.lib.prefs(self.prefs.clone())?;
                if rebase {
                    if let Some(s) = &mut self.stage {
                        s.rebase()
                    }
                }
                self.configure();
                self.page(Page::Home);
                self.note("偏好已保存。")
            }
            Revert => {
                self.prefs = self.lib.index.prefs.clone();
                self.draft = self.stage.as_ref().map(|s| s.asset.clone());
                self.history.clear();
                self.page(Page::Home);
                self.note("已恢复保存的设置。")
            }
            Undo => {
                if let Some(w) = self.history.pop() {
                    self.replace(w, false)?;
                    if matches!(self.page, Page::Rule(_) | Page::Condition(_)) {
                        self.page(Page::Rules)
                    }
                }
            }
            Play(i) => {
                if let Some(p) = &mut self.preview {
                    p.painting = false;
                    p.play(i, self.now);
                    self.preview_due = f64::NEG_INFINITY;
                }
            }
            Front => self.turn_preview(None),
            Restart => {
                if let Some(p) = &mut self.preview {
                    p.restart(self.now);
                    self.preview_due = f64::NEG_INFINITY;
                }
            }
            Set(t, v) => self.set(t, v)?,
            Choose(t) => self.choose(t)?,
            Edit(t, title, fmt) => {
                let value = self.value(&t);
                let text = match fmt {
                    Format::Text | Format::Code => value.as_str().unwrap_or_default().into(),
                    Format::Notes => value.as_array().map_or_else(String::new, |a| {
                        a.iter().map(V::to_string).collect::<Vec<_>>().join(", ")
                    }),
                    Format::Json => {
                        if value.is_null() {
                            match t {
                                Work(Field::Recognition("shake"))=>r#"{"axis":"x","distance":14,"strokeMs":600,"count":5,"withinMs":1300,"fastSpeed":1100,"cooldownMs":3000}"#.into(),
                                Work(Field::Root("motion"))=>r#"{"follow":{"target":"radius","response":38,"damping":0.86}}"#.into(),
                                Work(Field::Option(_, "sound")) => {
                                    "{\"notes\":[587,784,880],\"noteMs\":90,\"gain\":0.4}".into()
                                }
                                _ => String::new(),
                            }
                        } else {
                            String::from_utf8(manifest::encode(&value)?)
                                .map_err(|e| e.to_string())?
                        }
                    }
                    Format::Lines => self.prefs.excluded.join("\n"),
                    Format::Number => {
                        if value.is_null() {
                            String::new()
                        } else {
                            value.to_string()
                        }
                    }
                };
                self.prompt(t, title, fmt, text)
            }
            Move(mode) => {
                if self.asset()?.work["position"]["mode"] != mode {
                    let p = self
                        .stage
                        .as_ref()
                        .map(|s| &s.asset.work["position"])
                        .filter(|p| p["mode"] == mode)
                        .cloned()
                        .unwrap_or_else(|| editor::movement(mode));
                    self.set(Work(Field::Root("position")), p)?
                }
            }
            AddRule => self.menu(
                "新建规则",
                [
                    "自定义事件",
                    "点击指定区域",
                    "快速环绕",
                    "快速移动",
                    "按住左键",
                    "空闲动作",
                    "跟随脚步",
                ]
                .iter()
                .enumerate()
                .map(|(i, s)| (s.to_string(), Template(i)))
                .collect(),
            ),
            Template(k) => {
                let mut w = self.asset()?.work.clone();
                let rule = editor::template(&w, k);
                let mut items = w.items("rules").to_vec();
                let id = items.len();
                items.push(rule);
                w["rules"] = V::Array(items);
                self.replace(w, true)?;
                self.page(Page::Rule(id));
            }
            DeleteRule(i) => {
                if !confirmed {
                    self.confirm("删除这条规则？", "应用到桌面之前可以撤销。", action);
                } else {
                    self.set(Work(Field::EntireRule(i)), V::Null)?;
                    self.page(Page::Rules);
                }
            }
            Shift(i, up) => {
                let mut w = self.asset()?.work.clone();
                if let Some(r) = w["rules"].as_array_mut() {
                    let n = if up { i.saturating_sub(1) } else { i + 1 };
                    if i < r.len() && n < r.len() {
                        r.swap(i, n);
                        self.replace(w, true)?
                    }
                }
            }
            CopyRule(i) => {
                let mut w = self.asset()?.work.clone();
                let mut copy = w.items("rules").get(i).ok_or("找不到规则")?.clone();
                let mut n = 1;
                let mut id = format!("规则副本 {n}");
                while w.items("rules").iter().any(|r| r["id"] == id) {
                    n += 1;
                    id = format!("规则副本 {n}");
                }
                copy["id"] = json!(id);
                w["rules"]
                    .as_array_mut()
                    .ok_or("没有规则")?
                    .insert(i + 1, copy);
                self.replace(w, true)?;
                self.page(Page::Rule(i + 1));
            }
            QuickBuild => {
                let w = self.quick.build(self.asset()?)?;
                self.replace(w, true)?;
                self.page(Page::Rules);
                self.quick = Quick::new();
            }
            Bone(i) => {
                let a = self.asset()?;
                let roots = a.model.roots(i);
                let selected = a.work["clipOptions"][&a.model.names[i]].items("bones");
                if roots.is_empty() {
                    return Err("这个片段没有可用的骨骼分支。".into());
                }
                let mut options = vec![(
                    "全身播放".to_string(),
                    Set(Work(Field::Option(i, "bones")), V::Null),
                )];
                for name in roots {
                    options.push((
                        format!(
                            "{}{}",
                            if selected.iter().any(|n| n == name) {
                                "✓  "
                            } else {
                                ""
                            },
                            name
                        ),
                        BoneToggle(i, name.into()),
                    ))
                }
                self.menu("勾选局部骨骼", options)
            }
            BoneToggle(i, name) => {
                let f = Field::Option(i, "bones");
                let mut bones = f.get(self.asset()?).as_array().cloned().unwrap_or_default();
                if let Some(pos) = bones.iter().position(|n| *n == name) {
                    bones.remove(pos);
                } else {
                    bones.push(json!(name))
                }
                self.set(
                    Work(f),
                    if bones.is_empty() {
                        V::Null
                    } else {
                        V::Array(bones)
                    },
                )?
            }
            Paint(ellipse) => {
                self.ellipse = ellipse;
                if let Some(p) = &mut self.preview {
                    p.painting = true;
                    p.manual = None;
                    p.reset_pose();
                    self.preview_due = f64::NEG_INFINITY;
                }
                self.note("在左侧框选范围，单击可移动已有区域。按 Esc 取消。")
            }
            ClearTiming => self.set(Work(Field::Root("recognition")), V::Null)?,
            PickNode(source) => {
                let a = self.asset()?;
                let model = &a.model;
                let mut nodes = Vec::new();
                for &id in &model.order {
                    let n = &model.nodes[id];
                    let name = &n.name;
                    if name.trim().is_empty()
                        || name.chars().count() > 96
                        || name.chars().any(char::is_control)
                        || model
                            .order
                            .iter()
                            .filter(|&&j| model.nodes[j].name == *name)
                            .count()
                            != 1
                    {
                        continue;
                    }
                    if source == "spring"
                        && a.work["motion"].items("springs").iter().any(|s| {
                            s.items("nodes").iter().any(|k| k == name)
                                && (s.get("channels").is_none()
                                    || s.items("channels").iter().any(|c| c == "rotation"))
                        })
                    {
                        continue;
                    }
                    nodes.push((!n.joint, name.clone()));
                }
                if nodes.is_empty() {
                    return Err("没有可添加的唯一命名节点。".into());
                }
                nodes.sort();
                self.menu(
                    "选择骨骼或节点",
                    nodes
                        .into_iter()
                        .map(|(other, k)| {
                            let kind = if other { "节点" } else { "骨骼" };
                            (format!("{kind}  ·  {k}"), AddMotion(source, k))
                        })
                        .collect(),
                )
            }
            AddMotion(source, name) => {
                let (key, item) = match source {
                    "spring" => (
                        "springs",
                        json!({"nodes":[name],"response":26,"damping":0.65,"limit":25}),
                    ),
                    "turn" => (
                        "drivers",
                        json!({"nodes":[name],"source":"turn","gain":0.09,"rotate":[0,0,-10]}),
                    ),
                    "lookX" => (
                        "drivers",
                        json!({"nodes":[name],"source":"lookX","rotate":[0,15,0]}),
                    ),
                    "wave" => (
                        "drivers",
                        json!({"nodes":[name],"source":"wave","frequency":0.5,"rotate":[0,0,6]}),
                    ),
                    _ => (
                        "drivers",
                        json!({"nodes":[name],"source":"acceleration","gain":0.08,"rotate":[8,0,0]}),
                    ),
                };
                let mut list = self.asset()?.work["motion"].items(key).to_vec();
                list.push(item);
                self.set(Work(Field::Motion(key)), V::Array(list))?;
            }
            RemoveMotion(key, i) => {
                let mut list = self.asset()?.work["motion"].items(key).to_vec();
                if i >= list.len() {
                    return Err("找不到姿态设置".into());
                }
                list.remove(i);
                self.set(
                    Work(Field::Motion(key)),
                    if list.is_empty() {
                        V::Null
                    } else {
                        V::Array(list)
                    },
                )?;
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
