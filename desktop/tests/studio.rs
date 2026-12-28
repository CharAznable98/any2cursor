use any2cursor::{
    app::{Action as A, App, Page, Target},
    editor::{draw_region, template, Field},
    host::Screen,
    library::{Asset, Library, Prefs},
    panel::Panel,
};
use glam::DVec2;
use serde_json::json;
use std::{fs, path::PathBuf};
fn work() -> Asset {
    Asset::import(&[PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../examples/nunu-desktop")])
        .unwrap()
}
#[test]
fn all_templates_compile() {
    let a = work();
    for i in 0..7 {
        let mut w = a.work.clone();
        let mut rule = template(&w, i);
        if i == 1 {
            rule["when"] =
                draw_region(&rule["when"], DVec2::splat(0.2), DVec2::splat(0.6), false).unwrap();
        }
        w["rules"] = json!([rule]);
        if let Err(e) = a.edited(w) {
            panic!("{i}: {e}")
        }
    }
}
#[test]
fn studio_edits_are_staged_until_apply() {
    let a = work();
    let path = std::env::temp_dir().join(format!("a2c-editor-{}", std::process::id()));
    fs::create_dir(&path).unwrap();
    let mut lib = Library::new(path.clone());
    lib.save(&a, None, Prefs::default()).unwrap();
    let screens =
        Screen::layout(r#"[{"id":42,"x":0,"y":0,"width":1920,"height":1200,"scale":1}]"#).unwrap();
    let mut app = App::new(path.clone(), screens, 0.);
    let mut ui = Panel::default();
    ui.width = 940;
    ui.height = 716;
    for page in [
        Page::Home,
        Page::Library,
        Page::Daily,
        Page::Events,
        Page::Guide,
        Page::Quick,
        Page::Timing,
        Page::Motion,
        Page::Clips,
        Page::Clip(4),
        Page::Rules,
        Page::Rule(0),
        Page::Inspect,
    ] {
        app.action(A::Page(page));
        app.now += 90.;
        app.refresh(ui.area(&app));
        ui.layout(&app);
        assert!(ui
            .items
            .iter()
            .any(|it| it.kind == 1 && it.text == "Any2Cursor"));
    }
    let before = app.asset().unwrap().work.clone();
    app.action(A::Page(Page::Motion));
    app.action(A::AddMotion("spring", "Head".into()));
    assert!(!app.error, "{}", app.status);
    assert_eq!(
        app.asset().unwrap().work["motion"]["springs"][3]["nodes"][0],
        "Head"
    );
    assert_eq!(app.stage.as_ref().unwrap().asset.work, before);
    app.action(A::AddMotion("spring", "Head".into()));
    assert!(app.error);
    app.action(A::Undo);
    assert_eq!(app.asset().unwrap().work, before);
    app.action(A::AddMotion("turn", "Head".into()));
    assert!(!app.error, "{}", app.status);
    let index = before["motion"]["drivers"].as_array().unwrap().len();
    app.action(A::RemoveMotion("drivers", index));
    assert_eq!(app.asset().unwrap().work, before);
    app.action(A::Set(
        Target::Work(Field::Motion("follow")),
        json!({"target":"trail","initialYaw":10}),
    ));
    assert_eq!(
        app.asset().unwrap().work["motion"]["follow"]["target"],
        "trail"
    );
    app.action(A::Undo);
    assert_eq!(app.asset().unwrap().work, before);
    app.action(A::Set(Target::Work(Field::Event(9)), json!("pat")));
    assert_eq!(app.asset().unwrap().work["events"]["middleDown"], "pat");
    assert_eq!(
        app.stage.as_ref().unwrap().asset.work["events"]["middleDown"],
        "wave"
    );
    app.action(A::Undo);
    assert!(!app.changed());
    app.action(A::Set(Target::Preference("size"), json!(156)));
    app.action(A::Set(
        Target::Work(Field::Root("title")),
        json!("我的琴音努努"),
    ));
    app.action(A::Apply);
    assert!(!app.error, "{}", app.status);
    let mut after = Library::new(path.clone());
    assert_eq!(after.open().unwrap().unwrap().work["title"], "我的琴音努努");
    assert_eq!(after.index.prefs.size, 156);
    fs::remove_dir_all(path).unwrap()
}

#[test]
fn conditions_remain_editable_through_zip_and_undo() {
    use any2cursor::{app::Format, conditions};
    let original = work();
    let path = std::env::temp_dir().join(format!("a2c-tree-{}", std::process::id()));
    fs::create_dir_all(&path).unwrap();
    let mut lib = Library::new(path.clone());
    lib.save(&original, None, Prefs::default()).unwrap();
    let screens =
        Screen::layout(r#"[{"id":1,"x":0,"y":0,"width":1600,"height":900,"scale":1}]"#).unwrap();
    let mut app = App::new(path.clone(), screens, 0.);
    let i = original.work["rules"].as_array().unwrap().len();
    let root = format!("/rules/{i}/when");
    app.action(A::Template(2));
    app.action(A::Visit(i, root.clone()));
    let mut ui = Panel::default();
    ui.width = 900;
    ui.height = 632;
    ui.layout(&app);
    assert!(ui.items.iter().any(|item| item.text == "累计角度 °"));
    let seed = json!({"pressed":"right"});
    for (kind, _) in conditions::KINDS {
        let node = conditions::wrap(&seed, kind);
        let target = Target::Work(Field::At(root.clone()));
        app.action(A::Set(target, node.clone()));
        assert!(!app.error, "{} · {}", kind, app.status);
        assert_eq!(conditions::kind(&node).0, kind);
        ui.layout(&app);
    }
    let group = json!({"sequence":{"withinMs":2300,"steps":[{"pressed":"left"},{"any":[{"orbit":{"degrees":720}},{"event":"middleDown"}]}]}});
    app.action(A::Set(Target::Work(Field::At(root.clone())), group.clone()));
    let leaf = format!("{root}/sequence/steps/1/any/0");
    assert_eq!(
        conditions::parent(&leaf).and_then(conditions::parent),
        Some(root.as_str())
    );
    app.action(A::Visit(i, leaf.clone()));
    let target = Target::Work(Field::At(format!("{leaf}/orbit/withinMs")));
    app.action(A::Edit(target, "时限".into(), Format::Number));
    app.reply(Some("1900"));
    assert!(!app.error, "{}", app.status);
    let zip = path.join("work.zip");
    app.asset().unwrap().export(&zip, "zip").unwrap();
    let restored = Asset::import(&[zip]).unwrap();
    assert_eq!(restored.work, app.asset().unwrap().work);
    assert_eq!(
        restored
            .work
            .pointer(&format!("{leaf}/orbit/withinMs"))
            .unwrap(),
        1900
    );
    app.action(A::Undo);
    assert_eq!(app.asset().unwrap().work.pointer(&root), Some(&group));
    assert_eq!(app.stage.as_ref().unwrap().asset.work, original.work);
    fs::remove_dir_all(path).unwrap();
}

#[test]
fn region_click_drag_cancel_and_branch_isolation() {
    let asset = work();
    let path = std::env::temp_dir().join(format!("a2c-area-{}", std::process::id()));
    fs::create_dir_all(&path).unwrap();
    Library::new(path.clone())
        .save(&asset, None, Prefs::default())
        .unwrap();
    let screens =
        Screen::layout(r#"[{"id":1,"x":0,"y":0,"width":1440,"height":900,"scale":1}]"#).unwrap();
    let mut app = App::new(path.clone(), screens, 0.);
    let mut ui = Panel::default();
    ui.width = 936;
    ui.height = 680;
    let mut rule = template(&asset.work, 1);
    let region = json!({"region":{"x":0.5,"y":0.3,"width":0.25,"height":0.4,"shape":"ellipse"}});
    rule["when"] = json!({"all":[{"event":"leftClick"},{"any":[region,region]}]});
    let mut edited = asset.work.clone();
    edited["rules"] = json!([rule]);
    app.action(A::Set(
        Target::Work(Field::Root("rules")),
        edited["rules"].clone(),
    ));
    let route = "/rules/0/when/all/1/any/1";
    app.action(A::Visit(0, route.to_string()));
    app.refresh(ui.area(&app));
    ui.layout(&app);
    app.action(A::Paint(true));
    ui.layout(&app);
    let rect = ui.picture.unwrap();
    let center = DVec2::new(
        rect.x as f64 + rect.w as f64 / 2.,
        rect.y as f64 + rect.h as f64 / 2.,
    );
    assert!(ui.items.iter().any(|v| v.kind == 0 && v.style == 4));
    ui.event(&mut app, 9, center, 4.);
    assert!(!app.preview.as_ref().unwrap().painting);
    assert_eq!(app.asset().unwrap().work, edited);
    app.action(A::Paint(true));
    ui.event(&mut app, 1, center, 0.);
    ui.event(&mut app, 2, center, 0.);
    let mut moved = region.clone();
    moved["region"]["y"] = json!(0.5);
    assert_eq!(app.asset().unwrap().work.pointer(route), Some(&moved));
    app.refresh(ui.area(&app));
    ui.layout(&app);
    let half = app.preview.as_ref().unwrap().size * 0.1;
    app.action(A::Paint(false));
    ui.event(&mut app, 1, center - DVec2::splat(half), 0.);
    ui.event(&mut app, 0, center + DVec2::splat(half), 0.);
    ui.event(&mut app, 2, center + DVec2::splat(half), 0.);
    let w = &app.asset().unwrap().work;
    assert_eq!(
        w.pointer(route),
        Some(&json!({"region":{"shape":"rect","x":0.5,"y":0.5,"width":0.2,"height":0.2}}))
    );
    assert_eq!(w["rules"][0]["when"]["all"][1]["any"][0], region);
    assert_eq!(app.stage.as_ref().unwrap().asset.work, asset.work);
    fs::remove_dir_all(path).unwrap();
}
