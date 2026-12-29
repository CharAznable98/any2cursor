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

fn triangle_clips() -> Asset {
    let (mut g, b) = fixture();
    g["nodes"][1]["name"] = json!("root");
    for name in ["second", "face"] {
        let mut clip = g["animations"][0].clone();
        clip["name"] = json!(name);
        clip["channels"][0]["target"]["node"] = json!(0);
        g["animations"].as_array_mut().unwrap().push(clip);
    }
    Asset::load(glb(&g, &b), SAMPLE_MANIFEST).unwrap()
}

#[test]
fn diagnostics_point_to_the_offending_value_and_validate_dormant_references() {
    let a = sample();
    let mut w = a.work().clone();
    w["rules"] = json!([{"id":"contact","enabled":false,"clip":"greet","when":{"all":[{"event":"rightClick"},
        {"region":{"node":"missing","shape":"ellipse","x":0.5,"y":0.5,"width":1,"height":1}}]}}]);
    assert!(configured(&a, &w).is_err());
    w["rules"][0]["when"]["all"][1]["region"]["node"] = json!("item");
    assert_eq!(
        configured(&a, &w).unwrap().needs & any2cursor::rules::RIGHT_CLICK,
        0
    );
    w["rules"][0]["when"]["all"][1]["region"]["height"] = json!(0);
    assert!(configured(&a, &w)
        .err()
        .unwrap()
        .contains("/rules/0/when/all/1/region/height"));
    w["rules"] = json!([]);
    w["motion"] = json!({"clips":{"a/b~c":{"holdAtMs":-1}}});
    assert!(configured(&a, &w)
        .err()
        .unwrap()
        .contains("/motion/clips/a~1b~0c/holdAtMs"));
}

fn square_png(w: u32, h: u32, color: [u8; 4]) -> Vec<u8> {
    let mut bytes = Vec::new();
    let mut e = png::Encoder::new(&mut bytes, w, h);
    e.set_color(png::ColorType::Rgba);
    e.set_depth(png::BitDepth::Eight);
    let mut writer = e.write_header().unwrap();
    writer
        .write_image_data(&color.repeat((w * h) as usize))
        .unwrap();
    writer.finish().unwrap();
    bytes
}

#[test]
fn embedded_media_round_trip_is_immutable_and_honors_the_user() {
    use any2cursor::{
        audio::chime,
        host::{Screen, Stage},
        rules::LD,
    };
    use std::fs;
    let instance = std::env::temp_dir().join(format!("a2c-media-{}", std::process::id()));
    fs::create_dir_all(&instance).unwrap();
    let a = triangle_clips();
    let mut w = a.work().clone();
    w["cursor"] = json!({"file":"hand.png","hotspot":[1,31]});
    w["events"]["leftDown"] = json!("second");
    w["rules"] = json!([{"id":"local","clip":"face","when":{"event":"leftDown"}}]);
    w["clipOptions"] = json!({
        "second":{"sound":{"file":"voice.wav","cooldownMs":90},"cursor":"amber"},
        "face":{"layer":1,"nodes":["item"],"sound":{"notes":[680],"noteMs":45}}
    });
    w["prop"] = json!({"label":"test","file":"hand.png","size":64,"radius":12});
    let files = || Asset::import(std::slice::from_ref(&instance));
    let save = |w: &Value| {
        fs::write(instance.join("manifest.json"), manifest::encode(w).unwrap()).unwrap()
    };
    save(&w);
    fs::write(instance.join("model.glb"), a.bytes.as_slice()).unwrap();
    let wav = chime(&json!({"notes":[1200],"noteMs":110}), 100, 0.);
    fs::write(instance.join("voice.wav"), &wav).unwrap();
    assert!(files().is_err(), "no image");
    for invalid in [
        vec![1],
        square_png(16, 32, [0, 0, 0, 255]),
        square_png(32, 32, [255, 255, 255, 0]),
    ] {
        fs::write(instance.join("hand.png"), invalid).unwrap();
        assert!(files().is_err());
    }
    fs::write(
        instance.join("hand.png"),
        square_png(16, 16, [50, 100, 200, 128]),
    )
    .unwrap();
    for name in [
        "aux.png",
        "con.png",
        "/file.png",
        "../hand.png",
        "hand.PnG",
        "a.wav",
        "x.y.png",
    ] {
        w["cursor"]["file"] = json!(name);
        save(&w);
        assert!(files().is_err(), "{name}");
    }
    w["cursor"]["file"] = json!("hand.png");
    save(&w);
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        let link = instance.join("link.png");
        symlink(instance.join("hand.png"), &link).unwrap();
        w["cursor"]["file"] = json!("link.png");
        save(&w);
        assert!(files().is_err());
        fs::remove_file(link).unwrap();
        w["cursor"]["file"] = json!("hand.png");
        save(&w);
    }
    let packed = files().unwrap();
    assert_eq!(
        &fs::read(instance.join("model.glb")).unwrap(),
        a.bytes.as_ref()
    );
    let zip = archive::pack(&packed.bytes, packed.manifest_bytes()).unwrap();
    fs::remove_dir_all(instance).unwrap();
    let copy = Asset::from_zip(&zip).unwrap();
    assert_eq!(packed.bytes, copy.bytes);
    assert_eq!(copy.work(), &w);
    assert_eq!(copy.media.samples.len(), 1);
    assert_eq!(copy.media.pointers.len(), 1);
    assert_eq!(copy.media.sprites.len(), 1);
    let mut prefs = Prefs::default();
    assert_eq!(copy.cursor_config(&prefs, None), (0, vec![]));
    prefs.pointer = "work".into();
    let (role, cursor) = copy.cursor_config(&prefs, None);
    assert_eq!(role, 3);
    assert_eq!(cursor.len(), 4098);
    assert_eq!(&cursor[..6], &[1, 31, 100, 50, 25, 128]);
    assert_eq!(copy.cursor_config(&prefs, Some(1)), (1, vec![]));
    prefs.pointer = "crosshair".into();
    assert_eq!(copy.cursor_config(&prefs, Some(1)), (2, vec![]));
    assert_eq!(copy.sound(1, 100, 0.), wav);
    assert!(copy.sound(1, 0, 0.).is_empty());
    let screens =
        Screen::layout(r#"[{"id":1,"x":0,"y":0,"width":600,"height":800,"scale":1}]"#).unwrap();
    let mut s = Stage::new(copy);
    assert_ne!(s.asset.needs & LD, 0);
    let packet = "100 100\nleftDown 100 100 1 0 0";
    assert!(s
        .tick(&screens, &prefs, 0, 0., packet)
        .unwrap()
        .audio
        .is_none());
    prefs.volume = 100;
    let f = s.tick(&screens, &prefs, 0, 120., packet).unwrap();
    let mixed = f.audio.unwrap();
    assert_eq!(mixed.len(), wav.len());
    assert_ne!(&mixed[44..2044], &wav[44..2044]);
    assert_eq!(&mixed[2400..], &wav[2400..]);
    assert!(s
        .tick(&screens, &prefs, 0, 131., "100 100")
        .unwrap()
        .audio
        .is_none());
}

#[test]
fn a_named_node_follows_the_visible_animated_pose_including_mirroring() {
    use glam::DVec2;
    let a = triangle_clips();
    let mut w = a.work().clone();
    w["rules"] = json!([{"id":"spot","when":{"region":{"node":"item","shape":"rect","x":0.5,"y":0.5,"width":0.5,"height":0.7}},"clip":"second"}]);
    w["clipOptions"] = json!({"face":{"layer":1,"nodes":["item"]}});
    w["motion"] = json!({"view":{"size":1,"center":[0,0,0],"tilt":0},"clips":{"face":{"overlayMs":100}},
        "drivers":[{"source":"constant","nodes":["item"],"clips":["face"],"translate":[0,0.1,0]}]});
    let actor = configured(&a, &w).unwrap();
    let mut anim = actor.animator();
    let mut pose = Pose::default();
    pose.motion.view = any2cursor::motion::Camera {
        size: Some(1.),
        center: Some(glam::Vec3::ZERO),
        tilt: Some(0.),
    };
    let mut points = [DVec2::NAN];
    let mut project = |pose, t| {
        anim.animate(&actor.model, &actor.layers, pose, t);
        anim.project(&actor.model, pose, &actor.anchors, &mut points);
        points[0]
    };
    pose.base.elapsed = 200.;
    assert!(project(pose, 0.).distance(DVec2::new(0.05, 0.)) < 1e-6);
    pose.layers[0] = Some(Track {
        clip: 2,
        elapsed: 800.,
        started: 0.,
        ..Track::default()
    });
    assert!(project(pose, 50.).distance(DVec2::new(0.15, -0.1)) < 1e-6);
    pose.base.mirror = true;
    assert!(project(pose, 100.).distance(DVec2::new(-0.25, -0.1)) < 1e-6);
}

#[test]
fn interactive_preview_accepts_system_samples_without_leaking_desktop_clicks() {
    use any2cursor::preview::Preview;
    let a = triangle_clips();
    let mut w = a.work().clone();
    w["events"] =
        json!({"idle":"greet","systemBusy":"second","volumeChanged":"face","leftDown":"face"});
    let a = configured(&a, &w).unwrap();
    let mut p = Preview::playfield(&a, 0., glam::DVec2::new(318., 280.), 96., true).unwrap();
    assert!(p.scale > 3.);
    p.system_input(
        10.,
        "tick 55 55\nleftDown 55 55 1 0 0\nbusy 0 0 0 1 0\nvolumeInit 0 0 0 0.2 0",
    );
    p.frame(&a, 16., 0, true);
    assert_eq!(p.pose.top().clip, 1);
    p.system_input(20., "tick 55 55\nvolume 0 0 0 0.5 0");
    p.frame(&a, 32., 0, true);
    assert_eq!(p.pose.top().clip, 2);
    p.play(0, 40.);
    p.system_input(50., "tick 55 55\nvolume 0 0 0 1 0");
    p.frame(&a, 56., 0, true);
    assert!(p.manual.is_some());
    assert_eq!(p.pose.top().clip, 0);
}

#[test]
fn prop_respects_dpi_work_area_click_ownership_and_visibility() {
    use any2cursor::{
        host::{Screen, Stage},
        rules::PROP_HELD,
    };
    use glam::DVec2;
    use std::fs;
    let d = std::env::temp_dir().join(format!("a2c-prop-{}", std::process::id()));
    fs::create_dir_all(&d).unwrap();
    let a = sample();
    let mut w = a.work().clone();
    w["prop"] = json!({"label":"shape","file":"x.png","size":40,"radius":16,"launchX":[0,0],"launchY":[100,100],
        "bounce":0.75,"dragGain":1,"maxSpeed":800,"hitSpeed":100,"hitMargin":10,"hitGain":0.7,"hitLimit":300,
        "grabButton":"right","dismissButton":"middle"});
    w["rules"] = json!([{"id":"held","when":{"event":"propHeld"},"setState":"held"}]);
    w["motion"] =
        json!({"context":{"menuScale":0.6,"menuOpacity":0.7,"typingOpacity":0,"menuResponse":10}});
    let save =
        |w: &Value| fs::write(d.join("manifest.json"), manifest::encode(w).unwrap()).unwrap();
    fs::write(d.join("x.png"), square_png(128, 128, [20, 255, 95, 255])).unwrap();
    fs::write(d.join("model.glb"), a.bytes.as_slice()).unwrap();
    save(&w);
    let mut stage = Stage::new(Asset::import(std::slice::from_ref(&d)).unwrap());
    for (key, val) in [
        ("radius", json!(32)),
        ("launchX", json!([3, 1])),
        ("grabButton", json!("middle")),
    ] {
        let mut bad = w.clone();
        bad["prop"][key] = val;
        save(&bad);
        assert!(Asset::import(std::slice::from_ref(&d)).is_err());
    }
    fs::remove_dir_all(d).unwrap();
    let layout=Screen::layout(r#"[{"id":1,"x":-2000,"y":-200,"width":2000,"height":1600,"scale":2,"work":[-1990,-180,-10,1200]}]"#).unwrap();
    let prefs = Prefs::default();
    stage.seed = Some(33);
    stage.toggle_prop();
    // A tray selection may be delivered by raw input in the first batch.
    // It happened before the surface existed and must not catch the toss.
    stage
        .tick(
            &layout,
            &prefs,
            0,
            0.,
            "-800 1167\nrightDown -800 1167 2 0 0\nrightUp -800 1167 0 0 0",
        )
        .unwrap();
    assert_eq!(stage.prop.body.as_ref().unwrap().velocity.y, 200.);
    stage.tick(&layout, &prefs, 0, 16., "-800 1167").unwrap();
    let body = stage.prop.body.as_ref().unwrap();
    assert_eq!(body.center, DVec2::new(-800., 1168.));
    assert!(body.velocity.y < 0.);
    let draw = stage.prop.surface(&stage.asset, 1).unwrap();
    assert!(draw.changed && draw.interactive);
    assert_eq!(
        (draw.x, draw.y, draw.side, draw.pixels),
        (-840, 1128, 80, 80)
    );
    assert_eq!(draw.bgra.len(), 80 * 80 * 4);
    assert!(!stage.prop.surface(&stage.asset, 1).unwrap().changed);
    stage
        .tick(
            &layout,
            &prefs,
            0,
            30.,
            "-800 1167\nrightDown -800 1167 2 0 30",
        )
        .unwrap();
    let p = &stage.run.as_ref().unwrap().player;
    assert_ne!(p.program.needs & PROP_HELD, 0);
    assert_eq!(p.state, "held");
    stage
        .tick(&layout, &prefs, 0, 40., "-950 900\nmotion -950 900 2 0 40")
        .unwrap();
    assert_eq!(
        stage.prop.body.as_ref().unwrap().center,
        DVec2::new(-950., 900.)
    );
    stage
        .tick(&layout, &prefs, 0, 50., "-950 900\nrightUp -950 900 0 0 50")
        .unwrap();
    assert!((stage.prop.body.as_ref().unwrap().reading().speed - 800.).abs() < 1e-6);
    stage
        .tick(&layout, &prefs, 0, 60., "-950 930\nmotion -950 930 0 0 60")
        .unwrap();
    let b = stage.prop.body.as_ref().unwrap();
    assert!(b.velocity.y > 0. && b.reading().speed <= 300.);
    let f = stage
        .tick(
            &layout,
            &prefs,
            2,
            160.,
            "-950 930\nmiddleDown -950 910 4 0 160",
        )
        .unwrap();
    assert!(!stage.prop.shown());
    assert!(f.zoom > 0.6 && f.zoom < 1.);
    assert_eq!(f.opacity, 0.7);
    stage.toggle_prop();
    assert_eq!(
        stage
            .tick(&layout, &prefs, 1, 170., "-950 930")
            .unwrap()
            .opacity,
        0.
    );
    // The raw-input pipe can deliver a tray click one or more frames late.
    // Only the new surface ignores it, irrespective of the configured buttons.
    stage
        .tick(
            &layout,
            &prefs,
            0,
            180.,
            "-950 930\nrightDown -950 930 2 0 167\nrightUp -950 930 0 0 168",
        )
        .unwrap();
    assert!(stage.prop.body.as_ref().unwrap().velocity.y > 0.);
    stage
        .tick(
            &layout,
            &prefs,
            0,
            190.,
            "-950 930\nmiddleDown -950 930 4 0 169\nmiddleUp -950 930 0 0 170",
        )
        .unwrap();
    assert!(stage.prop.shown());
    // A real grab just after launch may also arrive in a later batch.
    stage
        .tick(
            &layout,
            &prefs,
            0,
            200.,
            "-950 930\nrightDown -950 930 2 0 171",
        )
        .unwrap();
    assert!(stage.prop.body.as_ref().unwrap().held);
    stage.cover(true);
    assert!(!stage.prop.shown());
    stage.cover(false);
    stage.toggle_prop();
    stage.rebase();
    assert!(!stage.prop.shown());
}

#[test]
fn spring_impulses_are_applied_once_on_the_first_matching_transition() {
    let a = sample();
    let mut w = a.work().clone();
    w["motion"] = json!({"springs":[{"nodes":["item"],"channels":["scale"],"response":20.,"damping":0.8,
        "scaleRange":[0.8,1.03],"impulses":[{"from":["greet"],"to":["greet"],"scale":[0.,10.,0.]},
        {"scale":[0.,-10.,0.]}]}]});
    let a = configured(&a, &w).unwrap();
    let mut anim = a.animator();
    let mut pose = Pose::default();
    anim.animate(&a.model, &a.layers, pose, 0.);
    assert_eq!(anim.world[0].y_axis.y, 1.);
    pose.base.started = 16.;
    for i in 1..=50 {
        anim.animate(&a.model, &a.layers, pose, 16. * f64::from(i));
        if i == 1 {
            assert_eq!(anim.world[0].y_axis.y, 1.03);
        }
    }
    assert!((anim.world[0].y_axis.y - 1.).abs() < 0.0001);
    pose.base.started = 816.;
    pose.motion.reset = true;
    anim.animate(&a.model, &a.layers, pose, 816.);
    assert_eq!(anim.world[0].y_axis.y, 1.);
    for delta in [
        json!({"to":["missing"],"scale":[0,1,0]}),
        json!({"translate":[0,1,0]}),
    ] {
        w["motion"]["springs"][0]["impulses"][0] = delta;
        assert!(configured(&a, &w)
            .err()
            .unwrap()
            .contains("/motion/springs/0/impulses/0"));
    }
}

#[test]
fn a_departing_branch_shrinks_without_affecting_the_next_pose() {
    let (mut doc, body) = fixture();
    doc["nodes"][1]["name"] = json!("origin");
    let mut other = doc["animations"][0].clone();
    other["name"] = json!("other");
    doc["animations"].as_array_mut().unwrap().push(other);
    let a = Asset::load(glb(&doc, &body), SAMPLE_MANIFEST).unwrap();
    let mut w = a.work().clone();
    w["motion"] = json!({"clips":{"greet":{"exitShrink":{"nodes":["origin"],"response":10}}}});
    let a = configured(&a, &w).unwrap();
    let mut anim = a.animator();
    let mut pose = Pose::default();
    pose.base.elapsed = 500.;
    anim.animate(&a.model, &a.layers, pose, 0.);
    pose.base.clip = 1;
    pose.base.started = 16.;
    pose.base.elapsed = 0.;
    anim.animate(&a.model, &a.layers, pose, 16.);
    anim.animate(&a.model, &a.layers, pose, 116.);
    assert!((anim.world[0].y_axis.y - (-1f32).exp()).abs() < 0.0001);
    assert!((anim.world[0].w_axis.x - 0.125).abs() < 0.0001);
    pose.base.clip = 0;
    pose.base.started = 170.;
    anim.animate(&a.model, &a.layers, pose, 170.);
    assert_eq!(anim.world[0].y_axis.y, 1.);
    w["motion"]["clips"]["greet"]["exitShrink"]["nodes"] = json!(["item"]);
    assert!(configured(&a, &w)
        .err()
        .unwrap()
        .contains("/exitShrink/nodes"));
}

#[test]
fn reflection_is_local_to_the_selected_nodes_and_side() {
    let (mut g, b) = fixture();
    g["nodes"][1]["name"] = json!("moving");
    g["nodes"][0]["translation"] = json!([0.25, 0., 0.]);
    let a = Asset::load(glb(&g, &b), SAMPLE_MANIFEST).unwrap();
    let mut w = a.work().clone();
    w["motion"] = json!({"clips":{"greet":{"reflectX":{"side":"right","nodes":["moving"]}}}});
    let a = configured(&a, &w).unwrap();
    let mut anim = a.animator();
    let mut pose = Pose::default();
    pose.base.elapsed = 1000.;
    for (yaw, expected) in [(-1., 0.5), (1., 0.), (-1., 0.5)] {
        pose.yaw = yaw;
        anim.animate(&a.model, &a.layers, pose, 0.);
        assert!((anim.world[0].w_axis.x - expected).abs() < 0.0001);
    }
    w["motion"]["clips"]["greet"]["reflectX"]["nodes"] = json!(["absent"]);
    assert!(configured(&a, &w)
        .err()
        .unwrap()
        .contains("/reflectX/nodes"));
}
#[test]
fn sound_overlap_is_opt_in_and_respects_cooldowns() {
    use any2cursor::host::{Screen, Stage};
    let a = sample();
    let screens =
        Screen::layout(r#"[{"id":1,"x":0,"y":0,"width":600,"height":800,"scale":1}]"#).unwrap();
    let prefs = Prefs {
        volume: 60,
        ..Prefs::default()
    };
    for overlap in [false, true] {
        let mut w = a.work().clone();
        w["events"]["leftDown"] = json!("greet");
        w["clipOptions"] = json!({"greet":{"sound":{"notes":[440,880],"noteMs":80,"overlap":overlap,"cooldownMs":50}}});
        let mut stage = Stage::new(configured(&a, &w).unwrap());
        let down = "100 100\nleftDown 100 100 1 0 0";
        let tap = stage
            .tick(&screens, &prefs, 0, 0., down)
            .unwrap()
            .audio
            .unwrap();
        assert!(stage
            .tick(&screens, &prefs, 0, 25., down)
            .unwrap()
            .audio
            .is_none());
        let other = stage
            .tick(&screens, &prefs, 0, 62., down)
            .unwrap()
            .audio
            .unwrap();
        assert_eq!(tap != other, overlap);
        assert_eq!(&tap[tap.len() - 1000..], &other[other.len() - 1000..]);
    }
}
