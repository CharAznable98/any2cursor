//! Generated GLB. These tests also run in the model-free source archive.
use any2cursor::{
    animation::Animator,
    archive,
    library::{Asset, Prefs},
    manifest,
    model::Model,
    player::{Pose, Track},
    render::{Raster, View},
};
use serde_json::{json, Value};

// One triangle under a parent later in document order, animated horizontally.
fn fixture() -> (Value, Vec<u8>) {
    let values: [f32; 17] = [
        -0.5, -0.5, 0., 0.5, -0.5, 0., 0., 0.5, 0., 0., 1., 0., 0., 0., 0.25, 0., 0.,
    ];
    let body = values
        .iter()
        .flat_map(|v| v.to_le_bytes())
        .collect::<Vec<_>>();
    let g = json!({
     "asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[1]}],
     "nodes":[{"mesh":0,"name":"item"},{"children":[0]}],
     "meshes":[{"primitives":[{"attributes":{"POSITION":0}}]}],
     "buffers":[{"byteLength":body.len()}],
     "bufferViews":[{"buffer":0,"byteLength":36},{"buffer":0,"byteOffset":36,"byteLength":8},{"buffer":0,"byteOffset":44,"byteLength":24}],
     "accessors":[
       {"bufferView":0,"componentType":5126,"type":"VEC3","count":3,"min":[-0.5,-0.5,0],"max":[0.5,0.5,0]},
       {"bufferView":1,"componentType":5126,"type":"SCALAR","count":2,"min":[0],"max":[1]},
       {"bufferView":2,"componentType":5126,"type":"VEC3","count":2}
     ],
     "animations":[{"name":"greet","samplers":[{"input":1,"output":2}],"channels":[{"sampler":0,"target":{"node":1,"path":"translation"}}]}]
    });
    (g, body)
}
fn glb(doc: &Value, body: &[u8]) -> Vec<u8> {
    let mut header = serde_json::to_vec(doc).unwrap();
    while header.len() % 4 != 0 {
        header.push(b' ')
    }
    let size = 28 + header.len() + body.len();
    let mut bytes = b"glTF\x02\0\0\0".to_vec();
    bytes.extend((size as u32).to_le_bytes());
    bytes.extend((header.len() as u32).to_le_bytes());
    bytes.extend(b"JSON");
    bytes.extend(header);
    bytes.extend((body.len() as u32).to_le_bytes());
    bytes.extend(b"BIN\0");
    bytes.extend(body);
    bytes
}
const SAMPLE_MANIFEST: &[u8] = br#"{"title":"demo","model":"model.glb","position":{"mode":"follow","speed":480,"distance":80},"events":{"idle":"greet"}}"#;
fn configured(model: &Asset, config: &Value) -> any2cursor::Result<Asset> {
    Asset::load(model.bytes.as_ref().clone(), &manifest::encode(config)?)
}
fn sample() -> Asset {
    let (g, b) = fixture();
    Asset::load(glb(&g, &b), SAMPLE_MANIFEST).unwrap()
}
#[test]
fn from_model_and_manifest_to_animated_pixels_and_back() {
    let a = sample();
    let m = &a.model;
    assert_eq!(a.work()["events"]["idle"], "greet");
    assert_eq!(m.durations, [1000.]);
    let mut animator = Animator::new(m);
    let mut raster = Raster::default();
    let mut centers = vec![];
    for elapsed in [0., 500., 1000.] {
        let p = Pose {
            base: Track {
                elapsed,
                ..Track::manual(0, 0., false)
            },
            overlay: None,
            yaw: 0.,
            ..Pose::default()
        };
        animator.clear();
        animator.animate(m, &a.layers, p, elapsed);
        raster.draw(m, &animator, p, View::new(164, 164));
        let visible = raster
            .pixels
            .chunks_exact(4)
            .enumerate()
            .filter(|(_, px)| px[3] > 0)
            .map(|(i, _)| i % 164)
            .collect::<Vec<_>>();
        assert!((4850..5150).contains(&visible.len()));
        centers.push(visible.iter().sum::<usize>() as f64 / visible.len() as f64);
    }
    assert!((centers[1] - centers[0] - 12.5).abs() < 0.6);
    assert!((centers[2] - centers[0] - 25.).abs() < 0.6);
    let zip = archive::pack(&a.bytes, &manifest::encode(a.work()).unwrap()).unwrap();
    let copy = Asset::from_zip(&zip).unwrap();
    assert_eq!(a.id, copy.id);
    assert_eq!(a.work(), copy.work());
    assert_eq!(
        zip,
        archive::pack(&copy.bytes, &manifest::encode(copy.work()).unwrap()).unwrap()
    );
}
#[test]
fn legacy_and_unknown_references() {
    let a = sample();
    let mut w = a.work().clone();
    w["spec"] = json!("a2c/0.4");
    w["events"]["fastOrbit"] = json!("greet");
    let loaded = Asset::load((*a.bytes).clone(), &manifest::encode(&w).unwrap()).unwrap();
    assert_eq!(loaded.work()["recognition"]["orbit"]["degrees"], 360);
    w["spec"] = json!("a2c/0.2");
    assert!(manifest::decode(&manifest::encode(&w).unwrap()).is_err());
    for v in [json!("missing"), Value::Null, json!(false)] {
        let mut w = a.work().clone();
        w["events"]["leftClick"] = v;
        assert!(configured(&a, &w).is_err());
    }
    assert!(manifest::decode(br#"{"x":42,"\u0078":0}"#).is_err());
    assert!(manifest::decode(br#"{"obj":{"k":true,"k":false}}"#).is_err());
    assert!(manifest::decode(&vec![b' '; manifest::MAX_MANIFEST + 1]).is_err());
    let mut w = a.work().clone();
    w["cursor"] = json!("amber");
    assert_eq!(Prefs::default().cursor(&w), "system");
    assert_eq!(
        Prefs {
            pointer: "work".into(),
            ..Prefs::default()
        }
        .cursor(&w),
        "amber"
    );
    w["cursor"] = json!("unknown");
    assert_eq!(
        Prefs {
            pointer: "work".into(),
            ..Prefs::default()
        }
        .cursor(&w),
        "system"
    );
}
#[test]
fn model_boundaries_are_checked_before_playback() {
    let (g, b) = fixture();
    let edits: [fn(&mut Value); 16] = [
        |g| g["buffers"][0]["uri"] = json!("file:///tmp/work.bin"),
        |g| g["images"] = json!([{"uri":"data:image/png;base64,AA=="}]),
        |g| g["nodes"][1]["extensions"] = json!({"EXAMPLE":{}}),
        |g| g["extensionsRequired"] = json!(["EXT_meshopt_compression"]),
        |g| g["nodes"][0]["children"] = json!([1]),
        |g| g["nodes"][1]["children"] = json!([0, 0]),
        |g| g["scenes"][0]["nodes"] = json!([1, 1]),
        |g| g["accessors"][0]["count"] = json!(500001),
        |g| g["accessors"][0]["count"] = json!(4),
        |g| g["bufferViews"][1]["byteOffset"] = json!(4294967295u32),
        |g| g["animations"][0]["channels"][0]["target"]["node"] = json!(30),
        |g| g["animations"][0]["channels"][0]["sampler"] = json!(8),
        |g| g["animations"][0]["samplers"][0]["interpolation"] = json!("CUBICSPLINE"),
        |g| g["meshes"][0]["primitives"][0]["indices"] = json!(4),
        |g| g["accessors"][1]["sparse"] = json!({}),
        |g| g["meshes"][0]["primitives"][0]["attributes"]["POSITION"] = json!(42),
    ];
    for (k, change) in edits.iter().enumerate() {
        let mut bad = g.clone();
        change(&mut bad);
        assert!(Model::load(&glb(&bad, &b)).is_err(), "case {k}");
    }
    for t in [0., f32::NAN, -1., 31.] {
        let mut bad = b.clone();
        bad[40..44].copy_from_slice(&t.to_le_bytes());
        assert!(Model::load(&glb(&g, &bad)).is_err());
    }
    let bytes = glb(&g, &b);
    for i in 0..bytes.len() {
        assert!(Model::load(&bytes[..i]).is_err());
    }
}
#[test]
fn archive_rejects_inconsistent_headers_and_unsupported_entries() {
    let zip = archive::pack(&[1; 3000], b"{}").unwrap();
    let c = zip.windows(4).position(|b| b == b"PK\x01\x02").unwrap();
    for offset in [
        0,
        6,
        8,
        14,
        18,
        22,
        26,
        30,
        c,
        c + 8,
        c + 10,
        c + 16,
        c + 20,
        c + 24,
        c + 28,
        c + 34,
        c + 41,
        c + 42,
        c + 46,
    ] {
        let mut bad = zip.clone();
        bad[offset] ^= if offset == c + 41 { 0x20 } else { 1 };
        assert!(archive::unpack(&bad).is_err(), "offset {offset}");
    }
    assert!(Asset::from_zip(&zip).is_err());
}

#[test]
fn welcome_and_preview_use_only_the_current_work() {
    use any2cursor::{
        app::{Action, App, Page},
        host::Screen,
        panel::Panel,
    };
    use glam::DVec2;
    use std::{
        fs,
        time::{Duration, Instant},
    };
    let dir = std::env::temp_dir().join(format!("a2c-launch-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let asset = sample();
    let file = dir.join("sample.zip");
    let data = archive::pack(&asset.bytes, asset.manifest_bytes()).unwrap();
    let displays =
        Screen::layout(r#"[{"id":3,"x":0,"y":0,"width":1080,"height":720,"scale":1}]"#).unwrap();
    let mut app = App::new(dir.join("works"), displays, 0.);
    let mut ui = Panel::default();
    ui.width = 940;
    ui.height = 680;
    assert!(!app.busy() && app.stage.is_none());
    ui.layout(&app);
    assert!(ui
        .items
        .iter()
        .any(|item| item.text == "导入你的第一个作品"));
    assert_eq!(
        ui.items
            .iter()
            .filter(|item| item.text == "导入作品")
            .count(),
        1
    );
    assert!(ui.picture.is_none());
    for (width, height) in [(812, 580), (965, 695), (968, 704), (1220, 900)] {
        ui.width = width;
        ui.height = height;
        ui.layout(&app);
        let text: Vec<_> = ui.items.iter().filter(|i| i.kind == 1).collect();
        assert_eq!(text.len(), 3);
        assert_eq!(text[0].text, "导入你的第一个作品");
        assert!(text[1].text.starts_with("已有作品包"));
        assert_eq!(text[2].text, "导入作品");
        for item in text {
            assert_eq!(item.style & 3, 1, "{}", item.text);
            assert!((2 * item.rect.x + item.rect.w - width).abs() <= 1);
            assert!(item.rect.y > 0 && item.rect.y + item.rect.h < height - 56);
        }
    }
    app.effects.clear();
    ui.event(&mut app, 9, DVec2::ZERO, 1.);
    ui.event(&mut app, 9, DVec2::ZERO, 3.);
    assert_eq!(
        app.effects.pop_back().unwrap().op,
        2,
        "one keyboard import action"
    );
    app.reply(None);
    for tamper in [true, false] {
        let mut bytes = data.clone();
        if tamper {
            bytes[19] ^= 1;
        }
        fs::write(&file, bytes).unwrap();
        app.action(Action::Files(vec![file.clone()]));
        let timeout = Instant::now() + Duration::from_secs(6);
        while app.busy() {
            assert!(Instant::now() < timeout);
            app.refresh(None);
            std::thread::yield_now();
        }
        if tamper {
            assert!(app.error && app.stage.is_none() && app.lib.index.entries.is_empty());
            ui.layout(&app);
            assert!(ui.items.iter().any(|item| item.text == app.status));
            assert!(ui.items.iter().any(|item| item.text == "导入作品"));
        }
    }
    assert_eq!(app.page, Page::Home, "{}", app.status);
    assert_eq!(app.stage.as_ref().unwrap().asset.id, asset.id);
    app.status.clear();
    // Typing and menus keep the actor running. Full-screen and excluded apps
    // stop it, including its input worker, until the foreground changes.
    for context in [1, 2, 3, 4, 0] {
        app.context = context;
        ui.layout(&app);
        let has = |text: &str| ui.items.iter().any(|item| item.text == text);
        assert_eq!(has("已自动暂停"), matches!(context, 3 | 4));
        assert_eq!(has("正在桌面显示"), context <= 2);
    }
    // Queue two different views of the same GLB. No stale frame can be
    // painted under the labels of a new view, even if the upload finishes late.
    app.action(Action::Page(Page::Guide));
    app.refresh(ui.area(&app));
    ui.height = 605;
    app.action(Action::Page(Page::Home));
    let area = ui.area(&app);
    app.refresh(area);
    let timeout = Instant::now() + Duration::from_secs(6);
    loop {
        app.now += 1.;
        app.refresh(area);
        if !app.preview.as_ref().unwrap().picture.pixels.is_empty() {
            break;
        }
        assert!(Instant::now() < timeout);
        std::thread::yield_now();
    }
    let image = &app.preview.as_ref().unwrap().picture;
    assert_eq!(image.height as f64, area.unwrap().y);
    assert_eq!(
        image.pixels.len(),
        4 * (image.width * image.height) as usize
    );
    assert!(image.pixels.chunks_exact(4).any(|px| px[3] > 0));
    ui.layout(&app);
    let rect = ui.picture.unwrap();
    // Only unchanged drawing commands may reuse the surrounding UI.
    assert_eq!(ui.repaint(&app, false), rect);
    assert_eq!(ui.repaint(&app, true).w, ui.width);
    let original = app.status.clone();
    app.status = "检查文字变更".into();
    assert_eq!(ui.repaint(&app, false).w, ui.width);
    app.status = original;
    assert_eq!(ui.repaint(&app, false).h, ui.height);
    assert_eq!(ui.repaint(&app, false), rect);
    let pt = DVec2::new(rect.x as f64 + 50., rect.y as f64 + 50.);
    ui.event(&mut app, 1, pt, 0.);
    ui.event(&mut app, 0, pt + DVec2::X * 100., 0.);
    ui.event(&mut app, 2, pt + DVec2::X * 100., 0.);
    assert!((app.preview.as_ref().unwrap().turn - 1.4).abs() < 1e-6);
    ui.event(&mut app, 9, pt, 12.);
    assert_eq!(app.preview.as_ref().unwrap().turn, 0.);
    assert!(!app.changed());
    app.refresh(None);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn opaque_and_masked_solid_surfaces_agree() {
    let (mut doc, body) = fixture();
    let mut reference = Vec::new();
    for mode in ["OPAQUE", "MASK"] {
        doc["materials"] = json!([{"alphaMode":mode,"doubleSided":true}]);
        doc["meshes"][0]["primitives"][0]["material"] = json!(0);
        let model = Model::load(&glb(&doc, &body)).unwrap();
        let mut animator = Animator::new(&model);
        let pose = Pose {
            base: Track::manual(0, 0., true),
            overlay: None,
            yaw: 0.16,
            ..Pose::default()
        };
        animator.animate(&model, &[], pose, 0.);
        let mut raster = Raster::default();
        raster.draw(&model, &animator, pose, View::new(164, 164));
        if reference.is_empty() {
            reference = raster.pixels;
        } else {
            assert!(raster.pixels == reference);
        }
    }
}

#[test]
fn rig_resolves_unique_nodes_and_checks_channels_before_playback() {
    let a = sample();
    let mut w = a.work().clone();
    for motion in [
        json!({"drivers":[{"nodes":["missing"],"source":"speed","rotate":[0,7,0]}]}),
        json!({"springs":[{"nodes":["item"],"response":21,"damping":0.75},{"nodes":["item"],"response":32,"damping":0.9,"channels":["rotation"]}]}),
        json!({"clips":{"greet":{"holdAtMs":1000}}}),
        json!({"clips":{"greet":{"strideSync":{"nodes":["item"],"periodMs":500}}}}),
        json!({"clips":{"typo":{"clock":"time"}}}),
        json!({"follow":{"damping":-1}}),
        json!({"view":{"size":0}}),
        json!({"drivers":[{"nodes":["item"],"source":"turn"}]}),
        json!({"gait":{"rule":"unknown","minHz":1,"maxHz":2,"runMinHz":2,"runMaxHz":3}}),
    ] {
        w["motion"] = motion;
        assert!(configured(&a, &w).is_err(), "{}", w["motion"]);
    }
    w["motion"] = json!({"springs":[
        {"nodes":["item"],"response":12,"damping":0.8},
        {"nodes":["item"],"response":22,"damping":0.5,"channels":["translation"]}
    ]});
    assert!(configured(&a, &w).is_ok());
    let (mut doc, body) = fixture();
    doc["nodes"][1]["name"] = json!("item");
    assert!(Asset::load(glb(&doc, &body), &manifest::encode(&w).unwrap()).is_err());
}

#[test]
fn drivers_use_the_current_goal_and_each_animator_has_independent_history() {
    let a = sample();
    let mut w = a.work().clone();
    w["motion"] = json!({
        "drivers":[{"nodes":["item"],"source":"turn","translate":[0,1,0],"gain":0.5}],
        "springs":[{"nodes":["item"],"response":20,"damping":0.8,"channels":["translation"]}]
    });
    let a = configured(&a, &w).unwrap();
    let mut left = a.animator();
    let mut right = a.animator();
    let mut pose = Pose::default();
    left.animate(&a.model, &a.layers, pose, 0.);
    pose.motion.turn = 3.;
    left.animate(&a.model, &a.layers, pose, 16.);
    right.animate(&a.model, &a.layers, pose, 16.);
    let y = left.world[0].w_axis.y;
    assert!(y > 0. && y < 1.);
    assert_eq!(right.world[0].w_axis.y, 1.);
    left.animate(&a.model, &a.layers, pose, 16.);
    assert_eq!(left.world[0].w_axis.y, y);
    for i in 2..=60 {
        left.animate(&a.model, &a.layers, pose, 16. * f64::from(i));
    }
    assert!((left.world[0].w_axis.y - 1.).abs() < 0.001);
    pose.motion.turn = -1.;
    left.animate(&a.model, &a.layers, pose, 1200.);
    assert_eq!(left.world[0].w_axis.y, -0.5);
    pose.motion.reset = true;
    pose.motion.turn = 0.;
    left.animate(&a.model, &a.layers, pose, 1216.);
    assert_eq!(left.world[0].w_axis.y, 0.);
}

#[test]
fn shared_stride_can_drive_a_subset_until_a_landing() {
    let (mut doc, body) = fixture();
    doc["nodes"][1]["name"] = json!("stride");
    doc["animations"][0]["channels"]
        .as_array_mut()
        .unwrap()
        .push(json!({"sampler":0,"target":{"node":0,"path":"translation"}}));
    let mut walk = doc["animations"][0].clone();
    walk["name"] = json!("walk");
    doc["animations"].as_array_mut().unwrap().push(walk);
    let a = Asset::load(glb(&doc, &body), SAMPLE_MANIFEST).unwrap();
    let mut w = a.work().clone();
    w["position"] = json!({"mode":"follow","distance":20,"speed":400});
    w["rules"] = json!([{"id":"pace","clip":"greet","play":"loop","when":{"event":"chasing"},
        "stride":{"length":1.2,"minRate":0.8,"maxRate":1.3,"walk":{"clip":"walk","length":0.6,"runAt":2,"walkAt":1}}}]);
    w["motion"] = json!({
        "gait":{"rule":"pace","minHz":1,"maxHz":2,"runMinHz":2,"runMaxHz":3},
        "clips":{"greet":{"strideSync":{"nodes":["stride"],"periodMs":400,"untilMs":700}}}
    });
    let actor = configured(&a, &w).unwrap();
    let mut anim = actor.animator();
    let mut pose = Pose::default();
    pose.motion.phase = 0.5;
    pose.base.elapsed = 600.;
    anim.animate(&actor.model, &actor.layers, pose, 0.);
    // Parent samples 200 ms. Child keeps 600 ms, so x is (0.2+0.6)*0.25.
    assert!((anim.world[1].w_axis.x - 0.05).abs() < 1e-6);
    assert!((anim.world[0].w_axis.x - 0.20).abs() < 1e-6);
    pose.base.elapsed = 700.;
    anim.animate(&actor.model, &actor.layers, pose, 100.);
    assert!((anim.world[0].w_axis.x - 0.35).abs() < 1e-6);
    w["motion"]["clips"]["greet"]["strideSync"]["periodMs"] = json!(1001);
    assert!(configured(&a, &w).is_err());
}

/// A single triangle with a repeating fine checkerboard. A fraction of a
/// pixel of motion should not change its average colour under minification.
#[test]
fn a_minified_texture_is_stable_under_subpixel_motion() {
    let (mut g, mut body) = fixture();
    let uv = [0f32, 0., 32., 0., 16., 32.];
    g["bufferViews"]
        .as_array_mut()
        .unwrap()
        .push(json!({"buffer":0,"byteOffset":body.len(),"byteLength":24}));
    body.extend(uv.into_iter().flat_map(f32::to_le_bytes));
    g["accessors"]
        .as_array_mut()
        .unwrap()
        .push(json!({"bufferView":3,"componentType":5126,"type":"VEC2","count":3}));
    let part = &mut g["meshes"][0]["primitives"][0];
    part["attributes"]["TEXCOORD_0"] = json!(3);
    part["material"] = json!(0);
    let mut png = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut png, 16, 16);
        enc.set_color(png::ColorType::Rgb);
        let data = (0..256)
            .flat_map(|i| [if (i + i / 16) % 2 == 0 { 0 } else { 255 }; 3])
            .collect::<Vec<u8>>();
        enc.write_header().unwrap().write_image_data(&data).unwrap();
    }
    g["bufferViews"]
        .as_array_mut()
        .unwrap()
        .push(json!({"buffer":0,"byteOffset":body.len(),"byteLength":png.len()}));
    body.extend(png);
    g["buffers"][0]["byteLength"] = json!(body.len());
    body.resize(body.len().next_multiple_of(4), 0);
    g["images"] = json!([{"bufferView":4,"mimeType":"image/png"}]);
    g["textures"] = json!([{"source":0,"sampler":0}]);
    g["materials"] = json!([{"doubleSided":true,"pbrMetallicRoughness":{"baseColorTexture":{"index":0},"metallicFactor":0.}}]);
    let mut raster = Raster::default();
    for mode in ["OPAQUE", "MASK"] {
        g["materials"][0]["alphaMode"] = json!(mode);
        for filter in [9987, 9729] {
            g["samplers"] = json!([{"minFilter":filter,"magFilter":9729}]);
            let model = Model::load(&glb(&g, &body)).unwrap();
            let mut animator = Animator::new(&model);
            let pose = Pose {
                base: Track::manual(0, 0., true),
                ..Pose::default()
            };
            animator.animate(&model, &[], pose, 0.);
            let mut render = |dx| {
                let mut view = View::new(164, 164);
                view.offset.x = dx;
                raster.draw(&model, &animator, pose, view);
                let row = &raster.pixels[4 * (82 * 164 + 68)..4 * (82 * 164 + 96)];
                assert!(row.chunks_exact(4).all(|p| p[3] == 255));
                row.to_vec()
            };
            let diff = render(0.)
                .iter()
                .zip(render(0.14))
                .map(|(a, b)| a.abs_diff(b))
                .max()
                .unwrap();
            // An explicit non-mipmapped sampler is a positive control: it must
            // still sample the full-resolution pattern selected by the author.
            if filter == 9987 {
                assert!(diff <= 1, "{mode}: {diff}");
            } else {
                assert!(diff > 10, "{mode}: {diff}");
            }
        }
    }
}

#[test]
fn coverage_smooths_thin_edges_without_darkening_transparent_pixels() {
    let model = sample().model;
    let mut animator = Animator::new(&model);
    let pose = Pose {
        base: Track::manual(0, 0., true),
        ..Pose::default()
    };
    animator.animate(&model, &[], pose, 0.);
    let mut raster = Raster::default();
    raster.draw(&model, &animator, pose, View::new(164, 164));
    let solid = raster.pixels.chunks_exact(4).find(|p| p[3] == 255).unwrap();
    let mut edges = 0;
    for p in raster
        .pixels
        .chunks_exact(4)
        .filter(|p| p[3] > 0 && p[3] < 255)
    {
        edges += 1;
        assert!(matches!(p[3], 64 | 128 | 191));
        assert_eq!(&p[..3], &solid[..3]);
    }
    assert!(edges > 50);
}
