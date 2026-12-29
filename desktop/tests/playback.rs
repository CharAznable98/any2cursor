//! Real works pass through import, the read-only preview and the playback
//! settings. Neither selecting a work nor changing preferences edits its files.
use any2cursor::{
    app::{Action, App, Page},
    archive,
    host::Screen,
    library::{hash, Asset, Library},
    panel::Panel,
    preview::Preview,
    rules::metric,
};
use glam::DVec2 as Pt;
use serde_json::json;
use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

struct Space(PathBuf);
impl Space {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("a2c-play-{}-{name}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }
    fn app(&self) -> App {
        let screens =
            Screen::layout(r#"[{"id":1,"x":0,"y":0,"width":1440,"height":900,"scale":1}]"#)
                .unwrap();
        App::new(self.0.join("library"), screens, 0.)
    }
}
impl Drop for Space {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}
fn source(work: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../examples")
        .join(work)
}
fn settle(app: &mut App) {
    let end = Instant::now() + Duration::from_secs(15);
    while app.busy() {
        assert!(Instant::now() < end);
        app.refresh(None);
        std::thread::yield_now();
    }
}
fn finish(app: &mut App, action: Action) {
    app.action(action);
    settle(app);
    assert!(!app.error, "{}", app.status);
}
fn point(panel: &Panel, label: &str) -> Pt {
    let r = panel
        .items
        .iter()
        .find(|i| i.text == label)
        .unwrap_or_else(|| panic!("missing {label}"))
        .rect;
    Pt::new((r.x + r.w / 2) as f64, (r.y + r.h / 2) as f64)
}
fn click(panel: &mut Panel, app: &mut App, pos: Pt) {
    panel.event(app, 1, pos, 0.);
    panel.event(app, 2, pos, 0.);
}
fn show(panel: &mut Panel, app: &mut App) {
    app.now += 70.;
    app.refresh(panel.area(app));
    panel.layout(app);
}
#[test]
fn previews_and_playback_preferences_are_read_only_for_both_works() {
    let dir = Space::new("preview");
    let mut app = dir.app();
    let mut panel = Panel::default();
    panel.width = 968;
    panel.height = 653;
    for (name, expected) in [("nunu-desktop", "wave"), ("midnight", "bothPaws")] {
        finish(&mut app, Action::Files(vec![source(name)]));
        let title = app.asset().unwrap().work()["title"]
            .as_str()
            .unwrap()
            .to_string();
        let before = app.asset().unwrap().work().clone();
        let raw = fs::read(source(name).join("manifest.json")).unwrap();
        let saved = dir
            .0
            .join("library/manifests")
            .join(format!("{}.json", hash(&raw)));
        assert_eq!(fs::read(&saved).unwrap(), raw);
        for page in [Page::Daily, Page::Library, Page::Guide, Page::Home] {
            app.action(Action::Page(page));
            show(&mut panel, &mut app);
            for banned in [
                "编辑互动",
                "导出作品",
                "应用到桌面",
                "调整",
                "快捷绑定",
                "移动方式",
                "跟随速度",
                "新建规则",
                "事件绑定",
                "画矩形区域",
                "动作设置",
            ] {
                assert!(
                    !panel.items.iter().any(|i| i.text == banned),
                    "{page:?}: {banned}"
                );
            }
        }
        // The title used to be a hidden rename button.
        app.effects.clear();
        let pos = point(&panel, &title);
        click(&mut panel, &mut app, pos);
        assert!(app.effects.is_empty());
        let guide = point(&panel, "怎么玩");
        click(&mut panel, &mut app, guide);
        show(&mut panel, &mut app);
        assert_eq!(app.page, Page::Guide);
        let play = point(&panel, "试播");
        click(&mut panel, &mut app, play);
        show(&mut panel, &mut app);
        assert!(app.preview.as_ref().unwrap().manual.is_some());
        let reset = point(&panel, "重置预览");
        click(&mut panel, &mut app, reset);
        show(&mut panel, &mut app);
        assert!(app.preview.as_ref().unwrap().manual.is_none());
        let r = panel.picture.unwrap();
        let center = Pt::new((r.x + r.w / 2) as f64, (r.y + r.h / 2) as f64);
        panel.event(&mut app, 5, center, 0.);
        show(&mut panel, &mut app);
        let clip = app.preview.as_ref().unwrap().pose.top().clip;
        assert_eq!(app.asset().unwrap().model.names[clip], expected);
        let middle = metric("middleMs").unwrap();
        assert!(app.preview.as_ref().unwrap().player.metrics[middle] > 0.);
        let outside = Pt::new(825., 480.);
        panel.event(&mut app, 6, outside, 0.);
        show(&mut panel, &mut app);
        assert_eq!(app.preview.as_ref().unwrap().player.metrics[middle], 0.);
        // Losing capture should also cancel any buttons held by the preview.
        panel.event(&mut app, 5, center, 0.);
        show(&mut panel, &mut app);
        panel.event(&mut app, 8, Pt::splat(-1.), 0.);
        show(&mut panel, &mut app);
        assert_eq!(app.preview.as_ref().unwrap().player.metrics[middle], 0.);
        panel.event(&mut app, 9, center, 4.);
        show(&mut panel, &mut app);
        assert_eq!(app.page, Page::Home);
        assert!(!app.changed());
        let size = if name == "midnight" { 119 } else { 156 };
        app.action(Action::Set("size", json!(size)));
        app.action(Action::Set("volume", json!(35)));
        app.action(Action::Set("fps", json!(120)));
        assert!(app.changed());
        show(&mut panel, &mut app);
        let save = point(&panel, "保存偏好");
        click(&mut panel, &mut app, save);
        assert!(!app.changed());
        assert_eq!(app.asset().unwrap().work(), &before);
        assert_eq!(fs::read(&saved).unwrap(), raw);
        assert_eq!(fs::read(source(name).join("manifest.json")).unwrap(), raw);
        let reopened = dir.app();
        assert_eq!(reopened.prefs.size, size);
        assert_eq!(reopened.prefs.volume, 35);
        assert_eq!(reopened.asset().unwrap().work(), &before);
    }
    let keys: Vec<_> = app
        .lib
        .index
        .entries
        .iter()
        .map(|e| e.key.clone())
        .collect();
    assert_eq!(keys.len(), 2);
    for key in &keys {
        // The panel stays in front while the loader replaces the stage.
        // The platform only sends a message when coverage changes.
        app.stage.as_mut().unwrap().cover(true);
        finish(&mut app, Action::Switch(key.clone()));
        assert_eq!(app.lib.index.active.as_ref(), Some(key));
        assert_eq!(app.prefs.size, 119);
        let stage = app.stage.as_mut().unwrap();
        let press = "800 430\nmiddleDown 800 430 4 0 100";
        let hidden = stage
            .tick(&app.screens, &app.prefs, 0, 100., press)
            .unwrap();
        assert!(!hidden.draw && hidden.audio.is_none());
        assert!(hidden.pose.top().looping);
        stage.cover(false);
        let visible = stage
            .tick(&app.screens, &app.prefs, 0, 120., "800 430")
            .unwrap();
        assert!(visible.draw && visible.pose.top().looping);
    }
    app.action(Action::Set("position", json!({"mode":"attach"})));
    assert!(app.error && !app.changed());
    assert_eq!(app.asset().unwrap().work()["position"]["mode"], "follow");
    assert_eq!(
        fs::read_dir(dir.0.join("library/manifests"))
            .unwrap()
            .count(),
        2
    );
}

#[test]
fn preview_and_mute_stop_the_native_sound_buffer() {
    let dir = Space::new("stop-sound");
    let mut app = dir.app();
    finish(&mut app, Action::Files(vec![source("nunu-desktop")]));
    let wave = app
        .asset()
        .unwrap()
        .model
        .names
        .iter()
        .position(|s| s == "wave")
        .unwrap();
    app.action(Action::Set("volume", json!(55)));
    app.action(Action::ApplyPrefs);
    app.action(Action::Page(Page::Guide));
    let mut panel = Panel::default();
    panel.width = 968;
    panel.height = 653;
    show(&mut panel, &mut app);
    let stopped = |app: &App| app.effects.iter().any(|e| e.op == 10 && e.data.is_empty());
    for action in [Action::Restart, Action::PreviewRange] {
        app.effects.clear();
        app.action(Action::Play(wave));
        show(&mut panel, &mut app);
        assert!(app
            .effects
            .iter()
            .any(|e| e.op == 10 && e.data.starts_with(b"RIFF")));
        app.effects.clear();
        app.action(action.clone());
        show(&mut panel, &mut app);
        assert!(stopped(&app), "{action:?}");
    }
    app.action(Action::Play(wave));
    show(&mut panel, &mut app);
    app.effects.clear();
    app.refresh(None);
    assert!(stopped(&app));
    app.effects.clear();
    app.refresh(None);
    assert!(!stopped(&app));
    app.action(Action::Page(Page::Home));
    app.effects.clear();
    app.action(Action::Set("volume", json!(0)));
    assert!(!stopped(&app));
    app.action(Action::ApplyPrefs);
    assert!(stopped(&app));
}

#[test]
fn require_the_supplied_manifest_and_keep_the_previous_work_on_failure() {
    let dir = Space::new("external");
    let mut app = dir.app();
    let model = dir.0.join("model.glb");
    let manifest = dir.0.join("manifest.json");
    fs::copy(source("nunu-desktop").join("model.glb"), &model).unwrap();
    app.action(Action::Files(vec![model.clone()]));
    settle(&mut app);
    assert!(app.error && app.status.contains("manifest.json"));
    assert!(app.lib.index.entries.is_empty() && app.stage.is_none());
    let error = Asset::import(std::slice::from_ref(&dir.0)).err().unwrap();
    assert!(error.contains("manifest.json"));
    let mut config = Asset::import(&[source("nunu-desktop")])
        .unwrap()
        .work()
        .clone();
    config["title"] = json!("external");
    config["events"]["idle"] = json!("wave");
    config["position"] = json!({"mode":"fixed","x":0.2,"y":0.7});
    let bytes = serde_json::to_vec(&config).unwrap();
    fs::write(&manifest, &bytes).unwrap();
    finish(&mut app, Action::Files(vec![manifest.clone()]));
    assert_eq!(app.asset().unwrap().work(), &config);
    let asset = app.asset().unwrap();
    let mut preview = Preview::new(asset, 0., Pt::new(500., 400.)).unwrap();
    let origin = Pt::new(100., 280.);
    assert_eq!(preview.center(), origin);
    assert_eq!(asset.model.names[preview.pose.base.clip], "wave");
    preview.play(0, 1.);
    preview.frame(asset, asset.model.durations[0] + 5., 0, true);
    assert_eq!(preview.center(), origin);
    preview.play(0, 40_000.);
    preview.restart(40_010.);
    assert_eq!(preview.center(), origin);
    assert_eq!(asset.model.names[preview.pose.base.clip], "wave");
    let index = fs::read(dir.0.join("library/desktop.json")).unwrap();
    let invalid_field = |key: &str, value| {
        let mut w = config.clone();
        w[key] = value;
        serde_json::to_vec(&w).unwrap()
    };
    for (invalid, expected) in [
        (b"{}".to_vec(), "/title"),
        (b"{".to_vec(), "行 1"),
        (invalid_field("events", json!({})), "/events/idle"),
        (
            invalid_field("events", json!({"idle": "missing"})),
            "/events/idle",
        ),
        (invalid_field("model", json!("../other.glb")), "/model"),
        (
            invalid_field("position", json!({"mode":"invalid"})),
            "/position",
        ),
    ] {
        fs::write(&manifest, &invalid).unwrap();
        app.action(Action::Files(vec![model.clone()]));
        settle(&mut app);
        assert!(app.error && app.stage.is_some());
        assert!(app.status.contains(expected), "{}", app.status);
        assert_eq!(app.asset().unwrap().work(), &config);
        assert_eq!(fs::read(dir.0.join("library/desktop.json")).unwrap(), index);
        assert_eq!(fs::read(&manifest).unwrap(), invalid);
    }
    let zipped = dir.0.join("work.zip");
    fs::write(
        &zipped,
        archive::pack(&fs::read(&model).unwrap(), &bytes).unwrap(),
    )
    .unwrap();
    finish(&mut app, Action::Files(vec![zipped]));
    assert_eq!(app.lib.index.entries.len(), 1);
    assert_eq!(app.asset().unwrap().manifest_bytes(), bytes);
    fs::remove_file(&model).unwrap();
    fs::remove_file(&manifest).unwrap();
    let mut saved = Library::new(dir.0.join("library"));
    assert_eq!(saved.open().unwrap().unwrap().work(), &config);
}
