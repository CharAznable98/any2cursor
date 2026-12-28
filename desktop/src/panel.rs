//! Retained hit targets and a small platform-independent draw list. Both
//! platforms supply their own text shaping, dialogs, menus and file pickers.
#[path = "panel_conditions.rs"]
mod conditions;
#[path = "panel_motion.rs"]
mod motion;
use crate::{
    app::{Action as A, App, Format as F, Page, Target as T},
    editor::{draw_region, first_region, Field as K, QUICK},
    library::Asset,
    manifest::{label, EVENTS, SETTINGS},
    player::Position,
    rules::*,
    Fields,
};
use glam::DVec2 as Pt;
use serde_json::{json, Value as V};

const PAPER: u32 = 0xf5f6fb;
const WHITE: u32 = 0xffffff;
const INK: u32 = 0x202437;
const MUTED: u32 = 0x666c83;
const BRAND: u32 = 0x5947c8;
const ACTIVE: u32 = 0x4732b7;
const LILAC: u32 = 0xeeeafe;
const FAINT: u32 = 0xf5f4fc;
const LINE: u32 = 0xe2e4ef;
const OK: u32 = 0x14735b;
const BAD: u32 = 0xaf3d40;
pub(crate) const IMPORT_ART: u32 = 1;
const CENTER: u32 = 1;
const RIGHT: u32 = 2;
const BOLD: u32 = 4;

// Match FULL_SCREEN and EXCLUDED in native/shell.h. These two contexts
// stop the actor and its input worker without changing the user's preference.
fn auto_pause_hint(context: u8) -> Option<&'static str> {
    match context {
        3 => Some("退出全屏后，角色会自动恢复。"),
        4 => Some("切换到暂停名单外的应用后，角色会自动恢复。"),
        _ => None,
    }
}

#[repr(C)]
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}
fn rect(x: i32, y: i32, w: i32, h: i32) -> Rect {
    Rect { x, y, w, h }
}
impl Rect {
    fn contains(self, p: Pt) -> bool {
        p.x >= self.x as f64
            && p.x < (self.x + self.w) as f64
            && p.y >= self.y as f64
            && p.y < (self.y + self.h) as f64
    }
    fn inset(self, x: i32, y: i32) -> Self {
        rect(self.x + x, self.y + y, self.w - 2 * x, self.h - 2 * y)
    }
    fn origin(self) -> Pt {
        Pt::new(self.x as f64, self.y as f64)
    }
    fn area(self) -> Pt {
        Pt::new(self.w as f64, self.h as f64)
    }
    fn meets(self, other: Rect) -> bool {
        self.y < other.y + other.h && other.y < self.y + self.h
    }
}
#[derive(PartialEq)]
pub struct Element {
    pub kind: u32,
    pub rect: Rect,
    pub color: u32,
    pub size: i32,
    pub style: u32,
    pub text: String,
}
#[derive(Clone, Debug, PartialEq)]
enum Hit {
    Button(A),
    Slider(T, f64, f64, f64),
    Preview,
    Rotate,
    Scroll,
}
#[derive(Default)]
pub struct Panel {
    pub items: Vec<Element>,
    hits: Vec<(Rect, Hit)>,
    hover: Option<usize>,
    focus: Option<usize>,
    down: Option<(Rect, Hit, Pt)>,
    cursor: Pt,
    buttons: u8,
    scroll: i32,
    limit: i32,
    body: Rect,
    revision: u64,
    clip: Option<Rect>,
    pub picture: Option<Rect>,
    pub width: i32,
    pub height: i32,
}
impl Panel {
    pub fn area(&self, app: &App) -> Option<Pt> {
        if app.draft.is_none() || matches!(app.page, Page::Library | Page::Daily) {
            return None;
        }
        let (left, h) = self.dimensions();
        Some(Pt::new(
            (left - 36) as f64,
            (h - 236).clamp(174, 296) as f64,
        ))
    }
    fn dimensions(&self) -> (i32, i32) {
        let w = self.width.max(812);
        ((w * 36 / 100).clamp(290, 408), self.height.max(580) - 158)
    }
    fn add(&mut self, kind: u32, r: Rect, c: u32, size: i32, style: u32, text: String) {
        if self.clip.is_some_and(|clip| !r.meets(clip)) && kind < 3 {
            return;
        }
        self.items.push(Element {
            kind,
            rect: r,
            color: c,
            size,
            style,
            text,
        });
    }
    fn fill(&mut self, r: Rect, c: u32, radius: i32) {
        self.add(0, r, c, radius, 0, String::new())
    }
    fn outline(&mut self, r: Rect, c: u32, radius: i32) {
        self.add(0, r, c, radius, 1, String::new())
    }
    // The same logical coordinates are used for drawing and for hit tests.
    // A white rim keeps the bounds visible over both dark and light models.
    fn region_guide(&mut self, pic: Rect, app: &App, asset: &Asset, size: f64) {
        let Some(field) = region_field(app) else {
            return;
        };
        let old = first_region(field.get(asset));
        let mut shape = None;
        let center = pic.origin() + pic.area() * 0.5;
        if let Some(v) = old {
            let mid = center + (Pt::new(v.num("x", 0.5), v.num("y", 0.5)) - Pt::splat(0.5)) * size;
            let d = Pt::new(v.num("width", 0.), v.num("height", 0.)) * size;
            shape = Some((mid, d, v.text("shape") == "ellipse"));
        }
        if let Some((_, Hit::Preview, start)) = &self.down {
            let d = (self.cursor - *start).abs();
            if d.max_element() < 0.015 * size {
                if let Some((_, d, _)) = shape {
                    shape = Some((self.cursor, d, app.ellipse));
                }
            } else {
                shape = Some(((self.cursor + *start) * 0.5, d, app.ellipse));
            }
        }
        if let Some((mid, d, ellipse)) = shape {
            let a = mid - d * 0.5;
            let bounds = rect(
                a.x.round() as i32,
                a.y.round() as i32,
                d.x.round() as i32,
                d.y.round() as i32,
            );
            let rad = if ellipse {
                bounds.w.max(bounds.h) + 4
            } else {
                0
            };
            self.add(3, pic, 0, 0, 0, String::new());
            self.add(0, bounds, WHITE, rad, 4, String::new());
            self.add(0, bounds, ACTIVE, rad, 2, String::new());
            for s in [Pt::X, Pt::NEG_X, Pt::Y, Pt::NEG_Y] {
                let pt = mid + s * d * 0.5;
                let knob = rect(pt.x.round() as i32 - 4, pt.y.round() as i32 - 4, 8, 8);
                self.fill(knob, WHITE, 4);
                self.fill(knob.inset(1, 1), ACTIVE, 3);
            }
            self.add(4, pic, 0, 0, 0, String::new());
        }
    }
    fn text(&mut self, r: Rect, s: impl Into<String>, size: i32, c: u32, style: u32) {
        self.add(1, r, c, size, style, s.into())
    }
    fn line(&mut self, x: i32, y: i32, x2: i32, y2: i32, color: u32, size: i32) {
        self.add(5, rect(x, y, x2, y2), color, size, 0, String::new())
    }
    fn begin(&mut self, r: Rect) {
        self.body = r;
        self.clip = Some(r);
        self.add(3, r, 0, 0, 0, String::new())
    }
    fn end(&mut self, y: i32) {
        self.clip = None;
        self.add(4, self.body, 0, 0, 0, String::new());
        let content = y + self.scroll - self.body.y + 7;
        self.limit = (content - self.body.h).max(0);
        if self.limit > 0 {
            let r = self.body;
            let h = (r.h * r.h / content).max(22);
            self.fill(
                rect(
                    r.x + r.w - 5,
                    r.y + (r.h - h) * self.scroll / self.limit,
                    4,
                    h,
                ),
                0xcccde0,
                2,
            );
            self.hits
                .push((rect(r.x + r.w - 11, r.y, 15, r.h), Hit::Scroll));
        }
    }
    fn hit(&mut self, r: Rect, h: Hit) -> bool {
        let r = if let Some(clip) = self.clip {
            let x = r.x.max(clip.x);
            let y = r.y.max(clip.y);
            let r = rect(
                x,
                y,
                (r.x + r.w).min(clip.x + clip.w) - x,
                (r.y + r.h).min(clip.y + clip.h) - y,
            );
            if r.w <= 0 || r.h <= 0 {
                return false;
            }
            r
        } else {
            r
        };
        let over = r.contains(self.cursor);
        if over {
            self.hover = Some(self.hits.len());
        }
        self.hits.push((r, h));
        over
    }
    fn btn(&mut self, r: Rect, text: impl Into<String>, action: A, style: u8) {
        let over = self.hit(r, Hit::Button(action));
        let (bg, fg) = match style {
            1 => (if over { ACTIVE } else { BRAND }, WHITE),
            2 => (if over { 0xe1dbff } else { LILAC }, BRAND),
            3 => (if over { 0xffdfdf } else { 0xfff2f1 }, BAD),
            4 => (
                if over { LILAC } else { WHITE },
                if over { BRAND } else { MUTED },
            ),
            _ => (
                if over { LILAC } else { FAINT },
                if over { BRAND } else { INK },
            ),
        };
        self.fill(r, bg, 9);
        self.text(
            r.inset(6, 0),
            text,
            14,
            fg,
            CENTER | if style == 4 { 0 } else { BOLD },
        )
    }
    fn panel(&mut self, r: Rect) {
        self.fill(r, WHITE, 17);
        self.outline(r, LINE, 17)
    }
    fn pointer(&mut self, x: i32, y: i32, d: i32, bg: u32, fg: u32) {
        self.fill(rect(x, y, d, d), bg, d / 3);
        let xx = |n: i32| x + n * d / 40;
        let yy = |n: i32| y + n * d / 40;
        for (a, b, c, e) in [
            (11, 9, 28, 17),
            (28, 17, 20, 21),
            (20, 21, 16, 29),
            (16, 29, 11, 9),
            (21, 21, 29, 30),
        ] {
            self.line(xx(a), yy(b), xx(c), yy(e), fg, (d / 14).max(2));
        }
    }
    fn label(&mut self, r: Rect, l: &str) {
        self.text(r, l, 14, INK, 0)
    }
    fn select(&mut self, r: Rect, l: &str, value: impl Into<String>, action: A) {
        let width = (r.w * 58 / 100).min(r.w - 108);
        let button = rect(r.x + r.w - width, r.y + 3, width, r.h - 6);
        self.label(rect(r.x, r.y, r.w - width - 3, r.h), l);
        let over = self.hit(button, Hit::Button(action));
        self.fill(button, if over { LILAC } else { FAINT }, 8);
        self.text(button.inset(12, 0), value, 14, INK, 0);
        let x = button.x + button.w - 16;
        let y = button.y + button.h / 2;
        self.line(x - 4, y - 2, x, y + 2, MUTED, 1);
        self.line(x, y + 2, x + 4, y - 2, MUTED, 1);
    }
    fn toggle(&mut self, r: Rect, l: &str, v: bool, action: A) {
        self.hit(r, Hit::Button(action));
        self.label(rect(r.x, r.y, r.w - 58, r.h), l);
        let x = r.x + r.w - 40;
        let y = r.y + r.h / 2 - 11;
        self.fill(rect(x, y, 40, 22), if v { BRAND } else { 0xbbbfd0 }, 11);
        self.fill(rect(x + if v { 21 } else { 3 }, y + 3, 16, 16), WHITE, 8);
    }
    fn slider(
        &mut self,
        r: Rect,
        l: &str,
        target: T,
        value: f64,
        range: (f64, f64, f64),
        unit: &str,
    ) {
        let (lo, hi, step) = range;
        let track = rect(r.x + 104, r.y, r.w - 199, r.h);
        let moving = matches!(self.down.as_ref(),Some((_,Hit::Slider(t,..),_)) if t==&target);
        let value = if moving {
            slide(self.cursor.x, track, lo, hi, step)
        } else {
            value
        };
        let t = ((value - lo) / (hi - lo)).clamp(0., 1.);
        self.label(rect(r.x, r.y, 104, r.h), l);
        self.hit(track, Hit::Slider(target.clone(), lo, hi, step));
        let (x, y) = (track.x + (track.w as f64 * t).round() as i32, r.y + r.h / 2);
        self.fill(rect(track.x, y - 2, track.w, 4), LINE, 2);
        self.fill(rect(track.x, y - 2, x - track.x, 4), BRAND, 2);
        self.fill(rect(x - 7, y - 7, 14, 14), BRAND, 7);
        self.fill(rect(x - 3, y - 3, 6, 6), WHITE, 3);
        let val = if unit == "ratio" {
            format!("{}%", (value * 100.).round())
        } else {
            format!("{value}{unit}")
        };
        let hit = rect(r.x + r.w - 84, r.y + 4, 84, r.h - 8);
        if self.hit(
            hit,
            Hit::Button(A::Edit(target, format!("{l}  ·  {lo} – {hi}"), F::Number)),
        ) {
            self.fill(hit, LILAC, 7)
        }
        self.text(hit, val, 13, BRAND, RIGHT | BOLD);
    }
    fn welcome(&mut self, app: &App, w: i32, h: i32) {
        let library = !app.lib.index.entries.is_empty();
        let x = w / 2;
        let y = (h - 300 + if library { 68 } else { 0 }) / 2 - 9;
        self.add(
            2,
            rect(x - 104, y, 208, 144),
            0,
            0,
            IMPORT_ART,
            String::new(),
        );
        self.text(
            rect(24, y + 158, w - 48, 40),
            if library {
                "选择或导入作品"
            } else {
                "导入你的第一个作品"
            },
            26,
            INK,
            CENTER | BOLD,
        );
        let hint = if app.error || app.busy() {
            app.status.as_str()
        } else {
            "已有作品包？直接拖到这里，无需解压"
        };
        self.text(
            rect(32, y + 201, w - 64, 28),
            hint,
            15,
            if app.error { BAD } else { MUTED },
            CENTER,
        );
        let button = rect(x - 90, y + 254, 180, 46);
        if app.busy() {
            self.fill(button, LILAC, 11);
            self.text(button, "正在导入…", 15, BRAND, BOLD | CENTER);
        } else {
            let over = self.hit(button, Hit::Button(A::Import));
            self.fill(button, if over { ACTIVE } else { BRAND }, 11);
            self.text(button, "导入作品", 15, WHITE, BOLD | CENTER);
        }
    }
    fn nav(&mut self, app: &App, w: i32) {
        self.fill(rect(0, 0, w, 68), WHITE, 0);
        self.fill(rect(0, 67, w, 1), LINE, 0);
        self.pointer(25, 15, 38, BRAND, WHITE);
        self.text(rect(74, 0, 156, 67), "Any2Cursor", 21, INK, BOLD);
        if app.page.editor() {
            self.btn(
                rect(222, 15, 115, 37),
                "返回桌面设置",
                A::Page(Page::Home),
                4,
            );
            let pages = [
                ("事件", Page::Events),
                ("动作", Page::Clips),
                ("规则", Page::Rules),
                ("识别", Page::Timing),
                ("动态", Page::Motion),
                ("调试", Page::Inspect),
            ];
            for (i, (title, p)) in pages.into_iter().enumerate() {
                let selected = p == app.page
                    || matches!(
                        (app.page, p),
                        (Page::Rule(_) | Page::Condition(_), Page::Rules)
                            | (Page::Clip(_), Page::Clips)
                            | (Page::Quick, Page::Events)
                    );
                self.btn(
                    rect(w - 420 + 66 * i as i32, 15, 62, 37),
                    title,
                    A::Page(p),
                    if selected { 2 } else { 4 },
                );
            }
        } else {
            let loaded = app.draft.is_some();
            let mut right = w - 24;
            if loaded {
                right -= 115;
                self.btn(
                    rect(right, 14, 115, 39),
                    if app.prefs.paused {
                        "继续显示"
                    } else {
                        "暂停显示"
                    },
                    A::Pause,
                    1,
                );
                right -= 103;
                self.btn(rect(right, 14, 95, 39), "导出作品", A::Export, 4);
            }
            if loaded || app.page == Page::Library {
                right -= 103;
                self.btn(rect(right, 14, 95, 39), "导入作品", A::Import, 4);
            }
            if !app.lib.index.entries.is_empty() {
                self.btn(
                    rect(right - 122, 14, 118, 39),
                    format!("作品库  {}", app.lib.index.entries.len()),
                    A::Page(Page::Library),
                    if app.page == Page::Library { 2 } else { 4 },
                );
            }
        }
    }
    fn footer(&mut self, app: &App, w: i32, h: i32) {
        let y = h - 66;
        self.fill(rect(0, y, w, 66), WHITE, 0);
        self.fill(rect(0, y, w, 1), LINE, 0);
        let mut x = w - 23;
        if app.page == Page::Daily {
            x -= 122;
            self.btn(rect(x, y + 13, 122, 40), "保存偏好", A::ApplyPrefs, 1);
        } else if app.draft.is_some() && app.page != Page::Library {
            x -= 132;
            self.btn(rect(x, y + 13, 132, 40), "应用到桌面", A::Apply, 1);
            if app.changed() {
                x -= 76;
                self.btn(rect(x, y + 13, 70, 40), "还原", A::Revert, 4);
                if !app.history.is_empty() {
                    x -= 76;
                    self.btn(rect(x, y + 13, 70, 40), "撤销", A::Undo, 4);
                }
            } else if app.page.editor() {
                x -= 106;
                self.btn(rect(x, y + 13, 100, 40), "导出作品", A::Export, 4);
            }
        }
        let (text, ink) = if app.busy() || app.error || !app.status.is_empty() {
            (app.status.as_str(), if app.error { BAD } else { MUTED })
        } else if app.stage.is_none() {
            return;
        } else if app.prefs.paused {
            ("已暂停显示", MUTED)
        } else if auto_pause_hint(app.context).is_some() {
            ("已自动暂停", MUTED)
        } else {
            ("正在桌面显示", OK)
        };
        self.fill(rect(26, y + 30, 7, 7), ink, 4);
        self.text(rect(43, y + 4, x - 48, 58), text, 13, ink, 0);
    }
    fn preview(&mut self, app: &App, a: &Asset, r: Rect) {
        self.panel(r);
        let center = r.x + r.w / 2;
        let area = self.area(app).unwrap();
        let h = area.y as i32;
        let pic = rect(r.x + 18, r.y + 82, r.w - 36, h);
        let editing = app.page.editor();
        let edit = A::Edit(T::Work(K::Root("title")), "为作品命名".into(), F::Text);
        self.hit(rect(r.x + 12, r.y + 10, r.w - 24, 44), Hit::Button(edit));
        self.text(
            rect(r.x + 20, r.y + 15, r.w - 40, 33),
            a.work.text("title"),
            22,
            INK,
            CENTER | BOLD,
        );
        self.text(
            rect(r.x + 10, r.y + 48, r.w - 20, 24),
            format!(
                "{} 段动画    ·    {} 个事件    ·    {} 条规则",
                a.model.names.len(),
                a.work["events"].as_object().map_or(0, |e| e.len()),
                a.work.items("rules").len()
            ),
            13,
            MUTED,
            CENTER,
        );
        self.fill(pic, 0xf2efff, 14);
        let radius = (h * 40 / 100).min(r.w / 2 - 25);
        self.fill(
            rect(
                center - radius,
                pic.y + h / 2 - radius,
                2 * radius,
                2 * radius,
            ),
            0xe7e2fc,
            radius,
        );
        for (dx, dy, d, c) in [
            (31, 34, 9, 0xffc87a),
            (pic.w - 45, h - 40, 13, 0xc8baf7),
            (pic.w - 28, 43, 6, 0xb1dcd5),
            (40, h - 29, 5, 0xcebcff),
        ] {
            self.fill(rect(pic.x + dx, pic.y + dy, d, d), c, d / 2)
        }
        self.picture = Some(pic);
        if let Some(p) = &app.preview {
            self.add(2, pic, 0, 0, 0, String::new());
            if editing {
                self.hit(pic, Hit::Preview);
            } else {
                self.hit(pic, Hit::Rotate);
                self.btn(
                    rect(pic.x + pic.w - 69, pic.y + 10, 58, 29),
                    "正面",
                    A::Front,
                    2,
                );
            }
            if p.painting {
                self.region_guide(pic, app, a, p.size);
            }
            let name = &a.model.names[p.pose.top().clip];
            let l = label(&a.work, name);
            self.text(
                rect(r.x + 18, pic.y + h + 8, r.w - 36, 28),
                format!(
                    "{}  ·  {:.2} s",
                    l,
                    a.model.durations[p.pose.top().clip] / 1000.
                ),
                15,
                INK,
                CENTER | BOLD,
            );
            self.text(
                rect(r.x + 16, pic.y + h + 35, r.w - 32, 25),
                if editing {
                    if p.painting {
                        "点击移动中心，拖动框选，Esc 取消"
                    } else {
                        "在这里移动、点击或滚动鼠标"
                    }
                } else {
                    let hint = a.work["clipOptions"][name].text("hint");
                    if hint.is_empty() {
                        "左右拖动可旋转，移出面板看桌面"
                    } else {
                        hint
                    }
                },
                13,
                MUTED,
                CENTER,
            );
        }
        let y = r.y + r.h - 69;
        let bw = (r.w - 46) / 2;
        self.btn(
            rect(r.x + 18, y, bw, 45),
            if editing {
                "重置预览"
            } else if app.page == Page::Guide {
                "桌面设置"
            } else {
                "怎么玩"
            },
            if editing {
                A::Restart
            } else if app.page == Page::Guide {
                A::Page(Page::Home)
            } else {
                A::Page(Page::Guide)
            },
            2,
        );
        self.btn(
            rect(r.x + 28 + bw, y, bw, 45),
            if editing {
                "快捷绑定"
            } else {
                "编辑互动"
            },
            A::Page(if editing { Page::Quick } else { Page::Events }),
            1,
        );
    }
    fn library(&mut self, app: &App, r: Rect) {
        self.panel(r);
        let x = r.x + 24;
        let w = r.w - 48;
        self.text(rect(x, r.y + 14, w - 142, 44), "作品库", 22, INK, BOLD);
        self.btn(
            rect(x + w - 104, r.y + 18, 104, 38),
            "返回",
            A::Page(Page::Home),
            2,
        );
        self.begin(rect(x, r.y + 68, w + 12, r.h - 82));
        let mut y = self.body.y - self.scroll;
        for entry in &app.lib.index.entries {
            let active = app.lib.index.active.as_ref() == Some(&entry.key);
            self.fill(rect(x, y, w, 80), if active { LILAC } else { PAPER }, 12);
            self.text(
                rect(x + 18, y + 8, w - 264, 32),
                &entry.title,
                16,
                INK,
                BOLD,
            );
            self.text(
                rect(x + 18, y + 40, w - 264, 28),
                format!(
                    "{}    ·    {} 个事件    ·    {} 条规则",
                    mode_name(&entry.mode),
                    entry.bindings,
                    entry.rules
                ),
                13,
                MUTED,
                0,
            );
            self.btn(
                rect(x + w - 210, y + 21, 104, 38),
                if active && app.stage.is_some() {
                    "使用中"
                } else {
                    "切换"
                },
                A::Switch(entry.key.clone()),
                if active { 2 } else { 1 },
            );
            self.btn(
                rect(x + w - 96, y + 21, 80, 38),
                "移除",
                A::Remove(entry.key.clone()),
                3,
            );
            y += 90;
        }
        self.end(y)
    }
    fn daily(&mut self, app: &App, r: Rect) {
        self.panel(r);
        let x = r.x + 27;
        let w = r.w - 54;
        self.text(rect(x, r.y + 14, w - 140, 44), "日常偏好", 22, INK, BOLD);
        self.btn(
            rect(x + w - 104, r.y + 18, 104, 38),
            "返回",
            A::Page(Page::Home),
            2,
        );
        self.begin(rect(x, r.y + 68, w + 14, r.h - 84));
        let mut y = self.body.y - self.scroll;
        let p = &app.prefs;
        self.slider(
            rect(x, y, w, 40),
            "不透明度",
            T::Preference("opacity"),
            p.opacity as f64,
            (15., 100., 1.),
            "%",
        );
        y += 42;
        self.slider(
            rect(x, y, w, 40),
            "音效音量",
            T::Preference("volume"),
            p.volume as f64,
            (0., 100., 1.),
            "%",
        );
        y += 48;
        for (name, key, val) in [
            ("输入文字时淡出", "avoidTyping", p.avoid_typing),
            ("使用菜单或选择文字时缩小", "avoidMenu", p.avoid_menu),
            ("全屏时自动暂停", "pauseFullscreen", p.pause_fullscreen),
            ("等待时降低刷新频率", "saveEnergy", p.save_energy),
            (
                if cfg!(target_os = "macos") {
                    "全局暂停快捷键    Control + Option + Shift + A"
                } else {
                    "全局暂停快捷键    Ctrl + Alt + Shift + A"
                },
                "shortcut",
                p.shortcut,
            ),
        ] {
            self.toggle(
                rect(x, y, w, 39),
                name,
                val,
                A::Set(T::Preference(key), json!(!val)),
            );
            y += 39;
        }
        if !app.hotkey && p.shortcut {
            self.text(
                rect(x, y, w, 26),
                "快捷键被占用，仍可从托盘或菜单栏暂停。",
                13,
                BAD,
                0,
            );
            y += 27
        }
        self.select(
            rect(x, y, w, 46),
            "暂停显示的应用",
            format!("已选 {} 个应用", p.excluded.len()),
            A::Edit(
                T::Preference("excluded"),
                "每行填写一个应用名，最多 16 个".into(),
                F::Lines,
            ),
        );
        y += 51;
        self.toggle(
            rect(x, y, w, 42),
            match app.login {
                2 => "登录启动需要系统批准",
                3 => "登录启动暂不可用",
                _ => "登录时启动    ·    更改后立即生效",
            },
            matches!(app.login, 1 | 2),
            A::Login,
        );
        y += 54;
        self.text(
            rect(x, y, w, 25),
            "只检查前台应用和输入活动，不记录按键内容或鼠标轨迹。",
            13,
            MUTED,
            0,
        );
        y += 28;
        self.end(y);
    }
    fn home(&mut self, app: &App, a: &Asset, x: i32, w: i32, mut y: i32) -> i32 {
        let p = &app.prefs;
        let pos = &a.work["position"];
        let mode = pos.text("mode");
        self.label(rect(x, y, w, 29), "移动方式");
        y += 32;
        let n = (w - 12) / 3;
        for (i, k) in ["follow", "attach", "fixed"].iter().enumerate() {
            self.btn(
                rect(x + i as i32 * (n + 6), y, n, 36),
                mode_name(k),
                A::Move(k),
                if mode == *k { 2 } else { 0 },
            );
        }
        y += 44;
        match mode {
            "follow" => {
                let auto = pos.get("clearance").is_some();
                self.slider(
                    rect(x, y, w, 39),
                    "跟随速度",
                    T::Work(K::Position("speed")),
                    pos.num("speed", 480.),
                    (60., 2400., 10.),
                    " DIP/s",
                );
                y += 41;
                self.slider(
                    rect(x, y, w, 39),
                    if auto { "最小停距" } else { "停留距离" },
                    T::Work(K::Position("distance")),
                    pos.num("distance", 80.),
                    (0., 240., 1.),
                    " DIP",
                );
                y += 40;
                self.toggle(
                    rect(x, y, w, 35),
                    "随角色大小调整停距",
                    auto,
                    A::Set(
                        T::Work(K::Position("clearance")),
                        if auto {
                            V::Null
                        } else {
                            json!({"ratio":0.54,"margin":6})
                        },
                    ),
                );
                y += 37;
                if auto {
                    let gap = Position::from_work(&a.work).gap(p.size as f64);
                    self.text(
                        rect(x, y, w - 78, 26),
                        if a.work["motion"]["follow"]["target"] == "trail" {
                            format!("轨迹跟随，水平停距约 {gap} DIP。")
                        } else {
                            format!("当前停距 {gap} DIP，点击模型时不会后退。")
                        },
                        12,
                        MUTED,
                        0,
                    );
                    self.btn(
                        rect(x + w - 75, y, 75, 27),
                        "调整",
                        A::Edit(
                            T::Work(K::Position("clearance")),
                            "停距比例与边距".into(),
                            F::Json,
                        ),
                        4,
                    );
                    y += 30;
                }
            }
            "fixed" => {
                for (key, title) in [("x", "水平位置"), ("y", "垂直位置")] {
                    self.slider(
                        rect(x, y, w, 40),
                        title,
                        T::Work(K::Position(key)),
                        pos.num(key, 0.5),
                        (0., 1., 0.01),
                        "ratio",
                    );
                    y += 42;
                }
                let screen = app
                    .screens
                    .iter()
                    .position(|d| d.id.to_string() == p.screen)
                    .map_or_else(|| "自动选择".to_owned(), |i| format!("屏幕 {}", i + 1));
                self.select(
                    rect(x, y, w, 42),
                    "所在屏幕",
                    screen,
                    A::Choose(T::Preference("screen")),
                );
                y += 46;
            }
            _ => {
                self.text(
                    rect(x, y, w, 37),
                    "角色和指针一起移动，点击仍会传给下方窗口。",
                    13,
                    MUTED,
                    0,
                );
                y += 48
            }
        }
        self.fill(rect(x, y + 7, w, 1), LINE, 0);
        y += 14;
        self.slider(
            rect(x, y, w, 41),
            "角色大小",
            T::Preference("size"),
            p.size as f64,
            (72., 260., 1.),
            " DIP",
        );
        y += 45;
        self.select(
            rect(x, y, w, 42),
            "桌面指针",
            cursor_name(&p.pointer),
            A::Choose(T::Preference("pointer")),
        );
        y += 49;
        self.label(rect(x, y, 100, 36), "动画帧率");
        let tw = (w - 116) / 3;
        for (id, fps) in [30, 60, 120].into_iter().enumerate() {
            let i = id as i32;
            self.btn(
                rect(x + 104 + (tw + 6) * i, y, tw, 36),
                format!("{fps} FPS"),
                A::Set(T::Preference("fps"), json!(fps)),
                if p.fps as i32 == fps { 2 } else { 0 },
            );
        }
        y += 46;
        let status = if app.prefs.paused {
            "已暂停，恢复后继续跟随。"
        } else if let Some(hint) = auto_pause_hint(app.context) {
            hint
        } else if app.pointer == "blocked" {
            "指针样式不可用，已恢复系统指针。"
        } else if app.input == "limited" {
            "鼠标监听受限，目前只跟随移动。"
        } else if app.software {
            "正在使用软件绘图。"
        } else {
            "点击会穿过角色，下方应用仍会收到操作。"
        };
        self.text(rect(x, y, w, 30), status, 13, MUTED, 0);
        y += 33;
        if p.pointer != "system" {
            self.btn(rect(x, y, w, 35), "立即恢复系统指针", A::Restore, 2);
            y += 42
        }
        y
    }
    fn controls(&mut self, app: &App, a: &Asset, r: Rect) {
        self.panel(r);
        let x = r.x + 21;
        let w = r.w - 42;
        let work = &a.work;
        let title = match app.page {
            Page::Guide => "怎么玩",
            Page::Events => "事件绑定",
            Page::Clips => "动作库",
            Page::Clip(_) => "动作设置",
            Page::Rules => "自定义规则",
            Page::Rule(_) => "编辑规则",
            Page::Condition(_) => "触发条件",
            Page::Quick => "快捷绑定",
            Page::Timing => "识别设置",
            Page::Motion => "跟随与姿态",
            Page::Inspect => "预览调试",
            _ => "桌面设置",
        };
        self.text(rect(x, r.y + 12, w - 132, 45), title, 20, INK, BOLD);
        let (caption, go) = match app.page {
            Page::Guide => ("桌面设置", A::Page(Page::Home)),
            Page::Clips | Page::Quick => ("事件绑定", A::Page(Page::Events)),
            Page::Clip(_) => ("全部动作", A::Page(Page::Clips)),
            Page::Rule(_) => ("全部规则", A::Page(Page::Rules)),
            Page::Condition(i) => ("返回上级", conditions::back(app, i)),
            Page::Events => (
                "编辑清单",
                A::Edit(T::Work(K::Manifest), "作品清单 · JSON".to_owned(), F::Json),
            ),
            Page::Timing => ("恢复默认", A::ClearTiming),
            Page::Motion => (
                "编辑全部",
                A::Edit(
                    T::Work(K::Root("motion")),
                    "动态设置 · JSON".into(),
                    F::Json,
                ),
            ),
            Page::Rules => ("新建规则", A::AddRule),
            Page::Inspect => ("重置", A::Restart),
            _ => ("日常偏好", A::Page(Page::Daily)),
        };
        self.btn(rect(x + w - 112, r.y + 16, 112, 36), caption, go, 2);
        self.begin(rect(x, r.y + 62, w + 13, r.h - 78));
        let mut y = self.body.y - self.scroll;
        let clip_name = |clip: &str| {
            if clip.is_empty() {
                "未绑定".to_owned()
            } else {
                label(work, clip).to_owned()
            }
        };
        let edit = |field: K, title: &str, fmt: F| A::Edit(T::Work(field), title.to_owned(), fmt);
        match app.page {
            Page::Home => y = self.home(app, a, x, w, y),
            Page::Guide | Page::Clips => {
                let guide = app.page == Page::Guide;
                self.text(
                    rect(x, y, w, 28),
                    if guide {
                        "点一张卡片就能试播，不会点击桌面。"
                    } else {
                        "选择动作，编辑名称、玩法、骨骼和音效。"
                    },
                    13,
                    MUTED,
                    0,
                );
                y += 35;
                for (i, name) in a.model.names.iter().enumerate() {
                    let hint = guide_hint(work, name);
                    let r = rect(x, y, w, 68);
                    let over = self.hit(
                        r,
                        Hit::Button(if guide {
                            A::Play(i)
                        } else {
                            A::Page(Page::Clip(i))
                        }),
                    );
                    let on = app
                        .preview
                        .as_ref()
                        .is_some_and(|p| p.pose.top().clip == i && p.manual.is_some());
                    self.fill(r, if over || on { LILAC } else { PAPER }, 10);
                    self.text(
                        rect(x + 15, y + 6, w - 108, 27),
                        clip_name(name),
                        15,
                        INK,
                        BOLD,
                    );
                    self.text(rect(x + 15, y + 33, w - 82, 26), hint, 13, MUTED, 0);
                    self.text(
                        rect(x + w - 76, y, 62, 68),
                        if guide { "试播" } else { "设置" },
                        14,
                        BRAND,
                        RIGHT | BOLD,
                    );
                    y += 77;
                }
            }
            Page::Events => {
                self.select(
                    rect(x, y, w, 41),
                    "作品名称",
                    work.text("title"),
                    edit(K::Root("title"), "作品名称", F::Text),
                );
                y += 46;
                self.select(
                    rect(x, y, w, 41),
                    "作品指针",
                    cursor_name(work.text("cursor")),
                    A::Choose(T::Work(K::Root("cursor"))),
                );
                y += 47;
                self.text(
                    rect(x, y, w, 31),
                    "事件触发后，播放你指定的片段。",
                    13,
                    MUTED,
                    0,
                );
                y += 33;
                for (i, (key, name)) in EVENTS.iter().enumerate() {
                    self.select(
                        rect(x, y, w, 41),
                        name,
                        clip_name(work["events"].text(key)),
                        A::Choose(T::Work(K::Event(i))),
                    );
                    y += 45;
                }
                self.btn(
                    rect(x, y + 8, w, 40),
                    "载入另一份 JSON 清单",
                    A::ImportJson,
                    2,
                );
                y += 52;
            }
            Page::Quick => {
                self.text(
                    rect(x, y, w, 30),
                    "只选需要的动作，生成的规则可以继续编辑。",
                    13,
                    MUTED,
                    0,
                );
                y += 42;
                for (i, name) in QUICK.iter().enumerate() {
                    let v = app.quick.choices[i]
                        .map_or_else(|| "不绑定".to_owned(), |i| clip_name(&a.model.names[i]));
                    self.select(rect(x, y, w, 44), name, v, A::Choose(T::Quick(i)));
                    y += 49;
                }
                self.select(
                    rect(x, y, w, 44),
                    "空闲等待",
                    format!("{} ms", app.quick.wait),
                    A::Edit(T::Wait, "等待毫秒数".to_owned(), F::Number),
                );
                y += 58;
                self.btn(rect(x, y, w, 42), "添加到当前作品", A::QuickBuild, 1);
                y += 50;
            }
            Page::Clip(i) => {
                let name = &a.model.names[i];
                let o = &work["clipOptions"][name];
                self.text(
                    rect(x, y, w, 33),
                    format!("{}   ·   {:.2} s", name, a.model.durations[i] / 1000.),
                    16,
                    INK,
                    BOLD,
                );
                y += 43;
                self.btn(rect(x, y, w, 39), "试播这段动作", A::Play(i), 1);
                y += 51;
                self.select(
                    rect(x, y, w, 42),
                    "显示名称",
                    clip_name(name),
                    edit(K::Label(i), "动作名称，留空恢复原名", F::Text),
                );
                y += 48;
                self.select(
                    rect(x, y, w, 42),
                    "玩法提示",
                    or(o.text("hint"), "未填写"),
                    edit(K::Option(i, "hint"), "怎么玩，留空移除", F::Text),
                );
                y += 48;
                self.select(
                    rect(x, y, w, 42),
                    "打断方式",
                    match o.text("interrupt") {
                        "move" => "移动时",
                        "input" => "任意输入",
                        "chase" => "恢复追赶时",
                        _ => "播完为止",
                    },
                    A::Choose(T::Work(K::Option(i, "interrupt"))),
                );
                y += 48;
                let bones: Vec<_> = o.items("bones").iter().filter_map(|v| v.as_str()).collect();
                self.select(
                    rect(x, y, w, 42),
                    "骨骼范围",
                    if bones.is_empty() {
                        "全身".to_owned()
                    } else {
                        bones.join("、")
                    },
                    A::Bone(i),
                );
                y += 48;
                y = self.sound_controls(i, name, o, rect(x, y, w, 41));
                self.slider(
                    rect(x, y, w, 40),
                    "试听音量",
                    T::Preference("volume"),
                    app.prefs.volume as f64,
                    (0., 100., 1.),
                    "%",
                );
                y += 46;
            }
            Page::Rules => {
                self.select(
                    rect(x, y, w, 42),
                    "初始状态",
                    or(work.text("initialState"), "默认"),
                    edit(K::Root("initialState"), "初始状态，留空使用默认值", F::Text),
                );
                y += 51;
                self.text(
                    rect(x, y, w, 29),
                    "优先级更高的动作先播放。上下移动可调整顺序。",
                    13,
                    MUTED,
                    0,
                );
                y += 39;
                let rules = work.items("rules");
                for (i, rule) in rules.iter().enumerate() {
                    let r = rect(x, y, w, 76);
                    self.fill(r, PAPER, 11);
                    let rw = w - 104;
                    self.hit(rect(x, y, rw, 76), Hit::Button(A::Page(Page::Rule(i))));
                    self.text(
                        rect(x + 13, y + 8, rw - 15, 29),
                        rule.text("id"),
                        15,
                        INK,
                        BOLD,
                    );
                    let info = if rule["enabled"] == false {
                        "已停用".to_owned()
                    } else {
                        format!(
                            "优先级 {}   ·   {}",
                            rule.num("priority", 50.),
                            clip_name(rule.text("clip"))
                        )
                    };
                    self.text(rect(x + 13, y + 38, rw - 15, 25), info, 13, MUTED, 0);
                    if i > 0 {
                        self.btn(rect(x + w - 100, y + 21, 42, 34), "↑", A::Shift(i, true), 2)
                    }
                    if i + 1 < rules.len() {
                        self.btn(rect(x + w - 52, y + 21, 42, 34), "↓", A::Shift(i, false), 2)
                    }
                    y += 85;
                }
                self.btn(rect(x, y + 4, w, 40), "添加自定义事件", A::AddRule, 1);
                y += 51;
            }
            Page::Condition(i) => {
                y = self.condition(app, a, i, rect(x, y, w, 41));
            }
            Page::Rule(i) => {
                let rule = &work["rules"][i];
                let field = |key| K::Rule(i, key);
                let on = rule["enabled"] != false;
                self.toggle(
                    rect(x, y, w, 42),
                    "启用规则",
                    on,
                    A::Set(T::Work(field("enabled")), json!(!on)),
                );
                y += 46;
                self.select(
                    rect(x, y, w, 41),
                    "规则名称",
                    rule.text("id"),
                    edit(field("id"), "规则名称", F::Text),
                );
                y += 46;
                self.select(
                    rect(x, y, w, 41),
                    "触发条件",
                    crate::conditions::summary(&rule["when"]),
                    A::Visit(i, format!("/rules/{i}/when")),
                );
                y += 48;
                let bw = (w - 8) / 2;
                self.btn(rect(x, y, bw, 37), "画椭圆区域", A::Paint(true), 0);
                self.btn(
                    rect(x + bw + 8, y, bw, 37),
                    "画矩形区域",
                    A::Paint(false),
                    0,
                );
                y += 47;
                self.select(
                    rect(x, y, w, 41),
                    "播放动作",
                    clip_name(rule.text("clip")),
                    A::Choose(T::Work(field("clip"))),
                );
                y += 46;
                self.select(
                    rect(x, y, w, 41),
                    "播放方式",
                    if rule["play"] == "loop" {
                        "循环"
                    } else {
                        "一次"
                    },
                    A::Choose(T::Work(field("play"))),
                );
                y += 46;
                y = self.stride_controls(i, rule, a, rect(x, y, w, 41));
                self.select(
                    rect(x, y, w, 41),
                    "角色朝向",
                    match rule.text("facing") {
                        "pointer" => "朝向指针",
                        "heading" => "沿运动方向",
                        "mirror" => "水平翻转",
                        _ => "按模型设置",
                    },
                    A::Choose(T::Work(field("facing"))),
                );
                y += 46;
                self.select(
                    rect(x, y, w, 41),
                    "切换状态",
                    or(rule.text("setState"), "保持不变"),
                    edit(field("setState"), "触发后的状态，留空保持", F::Text),
                );
                y += 46;
                self.toggle(
                    rect(x, y, w, 41),
                    "播放时留在原处",
                    rule.flag("holdPosition"),
                    A::Set(
                        T::Work(field("holdPosition")),
                        json!(!rule.flag("holdPosition")),
                    ),
                );
                y += 46;
                self.slider(
                    rect(x, y, w, 41),
                    "优先级",
                    T::Work(field("priority")),
                    rule.num("priority", 50.),
                    (0., 100., 1.),
                    "",
                );
                y += 46;
                self.select(
                    rect(x, y, w, 41),
                    "冷却时间",
                    format!("{} ms", rule.num("cooldownMs", 0.)),
                    edit(field("cooldownMs"), "冷却时间 · 毫秒", F::Number),
                );
                y += 46;
                self.btn(
                    rect(x, y, w, 37),
                    "编辑整条规则  ·  JSON",
                    edit(K::EntireRule(i), "规则 · JSON", F::Json),
                    2,
                );
                y += 48;
                self.btn(rect(x, y, bw, 37), "复制", A::CopyRule(i), 0);
                self.btn(rect(x + bw + 8, y, bw, 37), "删除", A::DeleteRule(i), 3);
                y += 47;
            }
            Page::Motion => y = self.motion_controls(a, x, w, y),
            Page::Timing => {
                let rec = &work["recognition"];
                let orbit = &rec["orbit"];
                self.text(rect(x, y, w, 31), "快速环绕", 16, INK, BOLD);
                y += 38;
                for (k, title, value) in [
                    (
                        "direction",
                        "环绕方向",
                        match orbit.text("direction") {
                            "cw" => "顺时针",
                            "ccw" => "逆时针",
                            _ => "任意方向",
                        },
                    ),
                    (
                        "unit",
                        "半径单位",
                        if orbit["unit"] == "dip" {
                            "DIP"
                        } else {
                            "角色半径"
                        },
                    ),
                ] {
                    self.select(
                        rect(x, y, w, 42),
                        title,
                        value,
                        A::Choose(T::Work(K::Orbit(k))),
                    );
                    y += 46;
                }
                for (k, title, d) in crate::conditions::ORBIT {
                    self.select(
                        rect(x, y, w, 42),
                        title,
                        orbit.num(k, d).to_string(),
                        edit(K::Orbit(k), title, F::Number),
                    );
                    y += 46;
                }
                self.select(
                    rect(x, y, w, 42),
                    "连续摇晃",
                    if rec["shake"].is_null() {
                        "默认参数"
                    } else {
                        "自定义"
                    },
                    edit(K::Recognition("shake"), "摇晃参数 · JSON", F::Json),
                );
                y += 46;
                self.text(rect(x, y, w, 34), "通用识别参数", 16, INK, BOLD);
                y += 39;
                for (k, title, d) in SETTINGS {
                    let unit = if k == "dragDistance" { "DIP" } else { "ms" };
                    self.select(
                        rect(x, y, w, 42),
                        title,
                        format!("{} {unit}", rec.num(k, d)),
                        edit(K::Recognition(k), &format!("{title} · {unit}"), F::Number),
                    );
                    y += 46;
                }
                self.btn(
                    rect(x, y, w, 40),
                    "编辑全部识别参数",
                    edit(K::Root("recognition"), "识别设置 · JSON", F::Json),
                    2,
                );
                y += 50;
            }
            Page::Inspect => {
                if let Some(p) = &app.preview {
                    self.text(
                        rect(x, y, w, 34),
                        format!("状态  ·  {}", or(&p.player.state, "默认")),
                        15,
                        INK,
                        BOLD,
                    );
                    y += 40;
                    let prog = &p.player.program;
                    for rule in &prog.rules {
                        let status = rule.progress(app.now, &prog.trackers);
                        if status.is_empty() {
                            continue;
                        }
                        let name = EVENTS
                            .iter()
                            .find(|(k, _)| *k == rule.id)
                            .map_or(rule.id.as_str(), |(_, v)| *v);
                        self.text(
                            rect(x, y, w, 30),
                            format!("{name}    {status}"),
                            13,
                            BRAND,
                            0,
                        );
                        y += 31;
                    }
                    for &(i, title) in &[
                        (0, "鼠标速度  ·  DIP/s"),
                        (4, "距离  ·  DIP"),
                        (6, "追赶距离  ·  DIP"),
                        (7, "已追赶路程  ·  DIP"),
                        (8, "角色速度  ·  DIP/s"),
                        (17, "空闲时间  ·  ms"),
                        (25, "环绕角度  ·  °"),
                    ] {
                        let v = p.player.metrics[i];
                        self.label(rect(x, y, w - 120, 33), title);
                        self.text(
                            rect(x + w - 120, y, 120, 33),
                            if v.is_finite() {
                                format!("{v:.1}")
                            } else {
                                "—".into()
                            },
                            14,
                            BRAND,
                            RIGHT,
                        );
                        y += 34;
                    }
                    self.text(rect(x, y, w, 39), "最近触发的规则", 15, INK, BOLD);
                    y += 42;
                    for (t, i) in p.player.log.iter().rev().take(20) {
                        let name = &p.player.program.rules[*i].id;
                        self.text(
                            rect(x, y, w, 30),
                            format!(
                                "{:.1} 秒前    {}",
                                (app.now - t) * 0.001,
                                EVENTS
                                    .iter()
                                    .find(|(k, _)| k == name)
                                    .map_or(name.as_str(), |(_, v)| *v)
                            ),
                            13,
                            MUTED,
                            0,
                        );
                        y += 31;
                    }
                }
            }
            _ => (),
        }
        self.end(y)
    }
    /// Picture pixels are owned by the preview worker. If every drawing
    /// command is unchanged we can repaint just that rectangle, including
    /// its background and front-facing button. Any label, hover or layout
    /// change invalidates the full client area.
    pub fn repaint(&mut self, app: &App, force_full: bool) -> Rect {
        let previous = if !force_full && self.picture.is_some() {
            std::mem::take(&mut self.items)
        } else {
            Vec::new()
        };
        self.layout(app);
        if let Some(pic) = self.picture {
            if previous == self.items {
                return pic;
            }
        }
        rect(0, 0, self.width, self.height)
    }
    pub fn layout(&mut self, app: &App) {
        if self.revision != app.revision {
            self.scroll = 0;
            self.focus = None;
            self.down = None;
            self.revision = app.revision;
            self.buttons = 0;
        }
        for _ in 0..2 {
            self.hits.clear();
            self.hover = None;
            self.items.clear();
            self.picture = None;
            self.limit = 0;
            let w = self.width.max(812);
            let h = self.height.max(580);
            let welcome = app.draft.is_none() && !matches!(app.page, Page::Library | Page::Daily);
            self.fill(rect(0, 0, w, h), if welcome { 0xfafaff } else { PAPER }, 0);
            if !welcome || !app.lib.index.entries.is_empty() {
                self.nav(app, w);
            }
            let (left, height) = self.dimensions();
            let card = rect(22, 80, w - 44, height);
            match app.page {
                Page::Library => self.library(app, card),
                Page::Daily => self.daily(app, card),
                _ => {
                    if let Some(a) = &app.draft {
                        self.preview(app, a, rect(22, 80, left, height));
                        self.controls(app, a, rect(left + 40, 80, w - left - 62, height));
                    } else {
                        self.welcome(app, w, h)
                    }
                }
            }
            if !welcome {
                self.footer(app, w, h);
            }
            if let Some((r, _)) = self.focus.and_then(|i| self.hits.get(i)) {
                self.outline(*r, BRAND, 8)
            }
            if self.scroll <= self.limit {
                break;
            }
            self.scroll = self.limit;
        }
    }
    fn at(&self, p: Pt) -> Option<(Rect, Hit)> {
        self.hits.iter().rev().find(|(r, _)| r.contains(p)).cloned()
    }
    fn key(&mut self, app: &mut App, code: i32) {
        match code {
            1 | 2 => {
                let n = self.hits.len();
                if n == 0 {
                    return;
                }
                let backwards = code == 2;
                let i = self.focus.unwrap_or(if backwards { 0 } else { n - 1 });
                let index = if backwards {
                    (i + n - 1) % n
                } else {
                    (i + 1) % n
                };
                self.focus = Some(index);
            }
            3 => {
                if let Some((_, Hit::Button(a))) = self.focus.and_then(|i| self.hits.get(i)) {
                    app.action(a.clone())
                }
            }
            4 => {
                let painting = app.preview.as_ref().is_some_and(|p| p.painting);
                self.down = None;
                self.buttons = 0;
                app.action(if painting {
                    A::Restart
                } else if let Page::Condition(i) = app.page {
                    conditions::back(app, i)
                } else {
                    A::Page(match app.page {
                        Page::Clip(_) => Page::Clips,
                        Page::Rule(_) => Page::Rules,
                        _ => Page::Home,
                    })
                })
            }
            5 | 6 => {
                self.scroll =
                    (self.scroll + if code == 5 { -180 } else { 180 }).clamp(0, self.limit)
            }
            7 => app.action(A::Import),
            8 => {
                if app.draft.is_some() {
                    app.action(if app.page == Page::Daily {
                        A::ApplyPrefs
                    } else {
                        A::Apply
                    })
                }
            }
            9 => app.action(A::Undo),
            10 | 11 => {
                if let Some((_, Hit::Slider(t, lo, hi, step))) =
                    self.focus.and_then(|i| self.hits.get(i))
                {
                    let v = app.value(t).as_f64().unwrap_or(*lo);
                    let n = (v + if code == 11 { *step } else { -step }).clamp(*lo, *hi);
                    app.action(A::Set(t.clone(), number(n, *step)))
                } else if matches!(app.page, Page::Home | Page::Guide) {
                    app.turn_preview(Some(if code == 11 { 0.22 } else { -0.22 }));
                }
            }
            12 if matches!(app.page, Page::Home | Page::Guide) => app.turn_preview(None),
            _ => (),
        }
    }
    /// OS adapters normalize pointer input, wheel direction, and keyboard
    /// commands to this one panel event stream. Coordinates are logical points.
    pub fn event(&mut self, app: &mut App, kind: u32, point: Pt, arg: f64) {
        if app.revision != self.revision {
            self.layout(app);
        }
        if kind == 9 {
            self.key(app, arg as i32);
            app.dirty = true;
            return;
        }
        let old = self.cursor;
        self.cursor = point;
        let target = self.at(point);
        if self.at(old) != target || kind != 0 {
            app.dirty = true
        }
        if kind == 1 {
            self.down = target.clone().map(|(r, h)| (r, h, point));
            self.focus = None;
        }
        match kind {
            1 => self.buttons |= 1,
            2 => self.buttons &= !1,
            3 => self.buttons |= 2,
            4 => self.buttons &= !2,
            5 => self.buttons |= 4,
            6 => self.buttons &= !4,
            _ => (),
        }
        if let Some((r, hit, start)) = self.down.clone() {
            if kind == 0 || kind == 2 {
                match hit {
                    Hit::Rotate => app.turn_preview(Some((point.x - old.x) * 0.014)),
                    Hit::Scroll => {
                        self.scroll = ((point.y - r.y as f64) * self.limit as f64 / r.h as f64)
                            .round()
                            .clamp(0., self.limit as f64)
                            as i32;
                        app.dirty = true;
                    }
                    Hit::Slider(t, lo, hi, step) => {
                        app.dirty = true;
                        if kind == 2 {
                            app.action(A::Set(t, number(slide(point.x, r, lo, hi, step), step)));
                        }
                    }
                    Hit::Button(a)
                        if kind == 2
                            && target
                                .as_ref()
                                .is_some_and(|(_, h)| h == &Hit::Button(a.clone())) =>
                    {
                        app.action(a)
                    }
                    Hit::Preview if app.preview.as_ref().is_some_and(|p| p.painting) => {
                        app.dirty = true;
                        if let (2, Some(field), Some(p), Some(a)) =
                            (kind, region_field(app), &app.preview, &app.draft)
                        {
                            let local =
                                |pt: Pt| (pt - r.origin() - p.area / 2.) / p.size + Pt::splat(0.5);
                            match draw_region(field.get(a), local(start), local(point), app.ellipse)
                            {
                                Ok(v) => {
                                    app.action(A::Set(T::Work(field), v));
                                    if !app.error {
                                        if let Some(p) = &mut app.preview {
                                            p.painting = false;
                                        }
                                    }
                                }
                                Err(e) => app.fail(e),
                            }
                        }
                    }
                    _ => (),
                }
            }
        }
        let capture = matches!(self.down, Some((_, Hit::Preview, _)));
        if let Some(r) = self
            .picture
            .filter(|_| app.page.editor() && (capture || matches!(target, Some((_, Hit::Preview)))))
        {
            if let Some(p) = &mut app.preview {
                let signal = match kind {
                    1 => LD,
                    2 => LU,
                    3 => RD,
                    4 => RU,
                    5 => MD,
                    6 => MU,
                    7 => WHEEL,
                    _ => MOTION,
                };
                p.input(
                    signal,
                    app.now,
                    (point - r.origin()).clamp(Pt::ZERO, r.area()),
                    self.buttons,
                    arg,
                )
            }
        } else if kind == 7 {
            self.scroll = (self.scroll + (arg * 46.).round() as i32).clamp(0, self.limit);
        }
        if kind == 2 || kind == 8 {
            self.down = None;
        }
        if kind == 8 {
            self.buttons = 0;
            self.cursor = Pt::splat(-1.);
            if let Some(p) = &mut app.preview {
                p.leave(app.now)
            }
        }
    }
    pub fn pointing(&self) -> bool {
        self.hover.is_some()
    }
}
fn guide_hint(work: &V, name: &str) -> String {
    let hint = work["clipOptions"][name].text("hint");
    if !hint.is_empty() {
        return hint.into();
    }
    let timing = &work["recognition"];
    let mut bindings = Vec::new();
    for (id, label) in EVENTS {
        if work["events"][id] != name {
            continue;
        }
        let hint = match id {
            "fastOrbit" if work["position"]["mode"] == "attach" => {
                "切换到跟随或固定后，围着角色绕圈".into()
            }
            "fastOrbit" => {
                let spec = &timing["orbit"];
                let direction = match spec.text("direction") {
                    "cw" => "顺时针",
                    "ccw" => "逆时针",
                    _ => "同向",
                };
                let turns = (spec.num("degrees", 720.) / 3.6).round() / 100.;
                format!(
                    "{} 秒内{direction}绕角色 {turns} 圈",
                    spec.num("withinMs", 2400.) / 1000.
                )
            }
            "inactive" => format!(
                "放下鼠标约 {} 秒",
                timing.num("inactiveAfterMs", 6500.) / 1000.
            ),
            _ => label.into(),
        };
        bindings.push(hint);
    }
    for rule in work.items("rules") {
        if rule["enabled"] != false
            && (rule["clip"] == name || rule["stride"]["walk"]["clip"] == name)
        {
            bindings.push(rule.text("id").into());
        }
    }
    if bindings.is_empty() {
        "暂未绑定事件".into()
    } else {
        bindings.join("  ·  ")
    }
}
fn region_field(app: &App) -> Option<K> {
    match app.page {
        Page::Condition(_) => Some(K::At(app.branch.clone())),
        Page::Rule(i) => Some(K::Rule(i, "when")),
        _ => None,
    }
}
fn slide(x: f64, r: Rect, lo: f64, hi: f64, step: f64) -> f64 {
    ((lo + (hi - lo) * ((x - r.x as f64) / r.w as f64).clamp(0., 1.)) / step).round() * step
}
fn number(n: f64, step: f64) -> V {
    if step >= 1. {
        json!(n.round() as i64)
    } else {
        json!((n * 1000.).round() / 1000.)
    }
}
fn or<'a>(v: &'a str, fallback: &'a str) -> &'a str {
    if v.is_empty() {
        fallback
    } else {
        v
    }
}
fn mode_name(mode: &str) -> &'static str {
    match mode {
        "attach" => "绑定",
        "follow" => "跟随",
        "fixed" => "固定",
        _ => "作品",
    }
}
fn cursor_name(cursor: &str) -> &'static str {
    match cursor {
        "amber" => "琥珀",
        "crosshair" => "十字",
        "work" => "跟随作品",
        _ => "系统默认",
    }
}
