//! Narrow C ABI for the UI thread. Dialogs run after the borrow is released.
use crate::{
    app::{Action, App, Effect, Page},
    gpu::Renderer,
    host::{Frame, Screen},
    panel::{Panel, Rect},
};
use std::{
    cell::RefCell,
    ffi::{c_char, c_void, CStr, CString},
    path::PathBuf,
};
struct Desktop {
    app: App,
    panel: Panel,
    renderer: Renderer,
    frame: Option<Frame>,
    issued: (CString, CString, Vec<u8>),
}
impl Desktop {
    // A tray operation or dialog can change the active work between the UI
    // timer and the display clock. Invalidate resource IDs on either entry.
    fn sync_device(&mut self) {
        if std::mem::take(&mut self.app.reset_device) {
            self.renderer.reset();
            self.frame = None;
        }
    }
}
thread_local! {static WINDOW:RefCell<Option<Desktop>>=const{RefCell::new(None)};}
fn with<T: Default>(f: impl FnOnce(&mut Desktop) -> T) -> T {
    WINDOW.with(|s| {
        s.try_borrow_mut()
            .ok()
            .and_then(|mut v| v.as_mut().map(f))
            .unwrap_or_default()
    })
}
fn string(ptr: *const c_char) -> String {
    // SAFETY: the platform passes a borrowed NUL-terminated UTF-8 value or NULL.
    if ptr.is_null() {
        String::new()
    } else {
        unsafe { CStr::from_ptr(ptr) }
            .to_string_lossy()
            .into_owned()
    }
}
fn cstring(text: &str) -> CString {
    CString::new(text).unwrap_or_else(|_| CString::new(text.replace('\0', " ")).unwrap())
}

#[no_mangle]
extern "C" fn a2c_start(dir: *const c_char, layout: *const c_char, login: i32, now: f64) -> bool {
    let Ok(screens) = Screen::layout(&string(layout)) else {
        return false;
    };
    let mut app = App::new(PathBuf::from(string(dir)), screens, now);
    app.login = login;
    WINDOW.with(|s| {
        s.replace(Some(Desktop {
            app,
            panel: Panel::default(),
            renderer: Renderer::default(),
            frame: None,
            issued: Default::default(),
        }))
    });
    true
}
#[no_mangle]
extern "C" fn a2c_stop() {
    WINDOW.with(|s| {
        s.replace(None);
    });
}

#[repr(C)]
struct Request {
    op: i32,
    a: i32,
    b: i32,
    title: *const c_char,
    text: *const c_char,
    data: *const u8,
    size: usize,
}
#[no_mangle]
extern "C" fn a2c_next(out: *mut Request) -> bool {
    with(|d| {
        let Some(e) = d.app.effects.pop_front() else {
            return false;
        };
        d.issued = (cstring(&e.title), cstring(&e.text), e.data);
        // SAFETY: caller owns out; returned pointers remain valid until next poll.
        unsafe {
            out.write(Request {
                op: e.op,
                a: e.a,
                b: e.b,
                title: d.issued.0.as_ptr(),
                text: d.issued.1.as_ptr(),
                data: d.issued.2.as_ptr(),
                size: d.issued.2.len(),
            })
        }
        true
    })
}
#[no_mangle]
extern "C" fn a2c_reply(answer: *const c_char) {
    with(|d| {
        d.app
            .reply((!answer.is_null()).then(|| string(answer)).as_deref())
    });
}
#[no_mangle]
extern "C" fn a2c_drop(paths: *const c_char) {
    let paths = string(paths);
    if paths.is_empty() {
        return;
    }
    with(|d| {
        d.app
            .action(Action::Files(paths.lines().map(PathBuf::from).collect()))
    })
}
#[no_mangle]
extern "C" fn a2c_message(text: *const c_char) {
    let line = string(text);
    with(|d| {
        let a = &mut d.app;
        a.dirty = true;
        let (kind, data) = line.split_once(' ').unwrap_or((&line, ""));
        match kind {
            "tray" => match data {
                "guide" if a.stage.is_some() => a.action(Action::Page(Page::Guide)),
                "prop" if !a.lib.index.prefs.paused => {
                    if let Some(s) = &mut a.stage {
                        s.toggle_prop()
                    }
                }
                "pause" => a.action(Action::Pause),
                "restore" => a.action(Action::Restore),
                "quit" => a.action(Action::Quit),
                _ => (),
            },
            "permission" => a.hotkey = data == "ok",
            "login" => {
                a.login = data.parse().unwrap_or(3);
                if a.login == 3 {
                    a.fail("无法设置登录启动，请检查系统权限。")
                } else {
                    a.note("登录启动选项已更新。")
                }
            }
            "screens" => {
                if let Ok(screens) = Screen::layout(data) {
                    if screens != a.screens {
                        a.screens = screens;
                        if let Some(s) = &mut a.stage {
                            s.rebase()
                        }
                    }
                }
            }
            "context" => {
                a.context = data.parse().unwrap_or(0);
                if a.context != 0 {
                    a.effects.push_back(Effect::sound(vec![]))
                }
            }
            "covered" | "revealed" => {
                if let Some(s) = &mut a.stage {
                    s.cover(kind == "covered")
                }
                if kind == "covered" {
                    a.effects.push_back(Effect::sound(vec![]))
                }
            }
            "rebase" | "freeze" => {
                if let Some(s) = &mut a.stage {
                    if kind == "freeze" {
                        s.cover(false)
                    }
                    s.rebase();
                }
                a.effects.push_back(Effect::sound(vec![]));
            }
            "input" => a.input = data.into(),
            "pointer" => a.pointer = data.into(),
            "silent" => a.fail("无法播放提示音。"),
            "fault" => a.fail("无法继续显示角色。请暂停后再继续。"),
            _ => (),
        }
    })
}
#[no_mangle]
extern "C" fn a2c_poll(now: f64, width: i32, height: i32, visible: bool) -> Rect {
    with(|d| {
        let p = &mut d.panel;
        d.app.now = now;
        if (p.width, p.height) != (width, height) && width > 0 && height > 0 {
            p.width = width;
            p.height = height;
            d.app.dirty = true;
        }
        let area = if visible { p.area(&d.app) } else { None };
        // Events can relayout hit targets before the window has painted.
        // Never reduce damage for a pending input/resize invalidation.
        let force_full = d.app.dirty;
        let repaint = d.app.refresh(area);
        d.sync_device();
        if visible && repaint {
            d.panel.repaint(&d.app, force_full)
        } else {
            d.app.dirty = repaint;
            Rect::default()
        }
    })
}
#[no_mangle]
extern "C" fn a2c_event(kind: u32, x: f64, y: f64, arg: f64, now: f64) -> bool {
    with(|d| {
        d.app.now = now;
        d.panel.event(&mut d.app, kind, glam::DVec2::new(x, y), arg);
        d.panel.pointing()
    })
}

extern "C" {
    fn draw_item(
        ctx: *mut c_void,
        kind: u32,
        rect: *const Rect,
        color: u32,
        size: i32,
        style: u32,
        text: *const c_char,
        pixels: *const u8,
        width: u32,
        height: u32,
    );
    fn play_audio(wav: *const u8, size: usize);
}
#[no_mangle]
extern "C" fn a2c_paint(ctx: *mut c_void, dirty: Rect) {
    with(|d| {
        if d.panel.items.is_empty() {
            d.panel.layout(&d.app);
        }
        for item in &d.panel.items {
            // Skip offscreen boxes, text and bitmaps. Clip commands must still be
            // paired and a line stores its end point in the size fields.
            let r = item.rect;
            if item.kind <= 2
                && (r.x > dirty.x + dirty.w + 2
                    || r.x + r.w < dirty.x - 2
                    || r.y > dirty.y + dirty.h + 2
                    || r.y + r.h < dirty.y - 2)
            {
                continue;
            }
            let text = cstring(&item.text);
            let (pixels, w, h) = if item.kind == 2 {
                let image = if item.style == crate::panel::IMPORT_ART {
                    Some(crate::preview::import_art())
                } else {
                    d.app.preview.as_ref().map(|p| &p.picture)
                };
                let Some(r) = image.filter(|p| !p.pixels.is_empty()) else {
                    continue;
                };
                (r.pixels.as_ptr(), r.width, r.height)
            } else {
                (std::ptr::null(), 0, 0)
            };
            // SAFETY: platform drawing is synchronous and does not retain these buffers.
            unsafe {
                draw_item(
                    ctx,
                    item.kind,
                    &item.rect,
                    item.color,
                    item.size,
                    item.style,
                    text.as_ptr(),
                    pixels,
                    w,
                    h,
                )
            }
        }
    })
}

#[derive(Default)]
#[repr(C)]
struct PropDraw {
    x: i32,
    y: i32,
    side: i32,
    pixels: i32,
    interactive: bool,
    changed: bool,
    data: *const u8,
}
#[repr(C)]
struct Tick {
    x: i32,
    y: i32,
    side: i32,
    rest: bool,
    draw: bool,
    hz: u8,
    prop: PropDraw,
}
#[no_mangle]
extern "C" fn a2c_tick(now: f64, packet: *const c_char, out: *mut Tick) -> bool {
    with(|d| {
        d.sync_device();
        let Some(s) = &mut d.app.stage else {
            return false;
        };
        let batch = string(packet);
        if s.covered() && d.app.page == Page::Guide {
            if let Some(preview) = &mut d.app.preview {
                preview.system_input(now, &batch)
            }
        }
        let frame = s.tick(
            &d.app.screens,
            &d.app.lib.index.prefs,
            d.app.context,
            now,
            batch.strip_prefix("tick ").unwrap_or(&batch),
        );
        let mut f = match frame {
            Ok(frame) => frame,
            Err(e) => {
                d.app.fail(e);
                return false;
            }
        };
        if let Some(w) = f.audio.take() {
            unsafe { play_audio(w.as_ptr(), w.len()) }
        }
        // The native adapter copies these pixels synchronously, before any
        // callback can change the current work or ask for another frame.
        let density = if cfg!(target_os = "macos") { 2 } else { 1 };
        let prop = s
            .prop
            .surface(&s.asset, density)
            .map(|v| PropDraw {
                x: v.x,
                y: v.y,
                side: v.side,
                pixels: v.pixels as i32,
                interactive: v.interactive,
                changed: v.changed,
                data: v.bgra.as_ptr(),
            })
            .unwrap_or_default();
        let b = f.bounds;
        unsafe {
            out.write(Tick {
                x: b.x,
                y: b.y,
                side: b.side,
                rest: f.rest,
                draw: f.draw,
                hz: d.app.lib.index.prefs.fps.max(60),
                prop,
            })
        }
        d.app.update_pointer(f.pose);
        d.frame = Some(f);
        true
    })
}
#[no_mangle]
extern "C" fn a2c_present(side: u32) {
    with(|d| {
        let (Some(f), Some(s)) = (&d.frame, &d.app.stage) else {
            return;
        };
        let view = f.bounds.view(side, f.opacity, f.zoom);
        d.app.software = !d.renderer.draw(&s.asset.model, &s.animator, f.pose, view);
    })
}
