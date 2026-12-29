use any2cursor::{
    host::{next_frame, Runtime, Sample, Screen, Stage},
    library::{Asset, Prefs},
    rules::*,
};
use glam::DVec2 as Pt;
use serde_json::json;
use std::{path::PathBuf, sync::OnceLock};
fn displays() -> Vec<Screen> {
    Screen::layout(r#"[{"id":-1,"x":-2560,"y":-200,"width":2560,"height":1440,"scale":2},{"id":2,"x":0,"y":0,"width":1920,"height":1080,"scale":1}]"#).unwrap()
}
fn asset() -> Asset {
    static ASSET: OnceLock<Asset> = OnceLock::new();
    ASSET
        .get_or_init(|| {
            Asset::import(&[
                PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../examples/nunu-desktop")
            ])
            .unwrap()
        })
        .clone()
}
#[test]
fn physical_pixels_and_negative_origin() {
    let screens = displays();
    let b = screens[0].bounds(Pt::new(320.49, 270.25), 96.);
    assert_eq!((b.x, b.y, b.side), (-2077, 183, 316));
    let corner = screens[0].bounds(Pt::ZERO, 96.);
    assert_eq!((corner.x, corner.y), (-2560, -200));
    assert_eq!(corner.offset, Pt::splat(-0.5));
    let q = screens[0].bounds(Pt::new(1280., 720.), 96.);
    assert_eq!((q.x, q.y), (-316, 924));
    assert_eq!(q.offset, Pt::splat(0.5));
}
#[test]
fn input_batch_does_not_move_clicks() {
    for n in ["5", "6", "7", "27", "motion"] {
        assert_eq!(
            Sample::decode(&format!("{n} -5.2 3 0 0 1200"))
                .unwrap()
                .kind,
            MOTION
        )
    }
    assert!(Sample::decode("1 0 NaN 1 0 3").is_none());
    assert!(Sample::decode("wheel 0 0 8 2 3").is_none());
    let mut stage = Stage::new(asset());
    let prefs = Prefs::default();
    let d = displays();
    stage.tick(&d, &prefs, 0, 100., "500 400").unwrap();
    let f = stage
        .tick(
            &d,
            &prefs,
            0,
            116.,
            "500 400\n1 562 370 1 0 306\n2 562 370 0 0 310",
        )
        .unwrap();
    assert_eq!(stage.asset.model.names[f.pose.top().clip], "pat");
    let p = stage
        .tick(&d, &prefs, 0, 250., "-1000 800\nmotion -1000 800 0 0 422")
        .unwrap();
    assert!(p.bounds.x < 0);
    assert_eq!(stage.run.as_ref().unwrap().screen, 0);
}
#[test]
fn pinned_screen_and_silent_panel() {
    let a = asset();
    let mut w = a.work().clone();
    w["position"] = json!({"mode":"fixed","x":0.5,"y":0.5});
    let mut s = Stage::new(
        Asset::load(a.bytes.as_ref().clone(), &serde_json::to_vec(&w).unwrap()).unwrap(),
    );
    let p = Prefs {
        screen: "-1".into(),
        volume: 50,
        ..Prefs::default()
    };
    let d = displays();
    let f = s.tick(&d, &p, 0, 0., "300 400\n25 300 400 4 0 20").unwrap();
    assert!(f.bounds.x < 0);
    assert_eq!(s.asset.model.names[f.pose.top().clip], "wave");
    assert!(!f.audio.unwrap().is_empty());
    s.cover(true);
    let hidden = s
        .tick(&d, &p, 0, 1000., "300 400\n3 300 400 2 0 20")
        .unwrap();
    assert!(!hidden.draw && hidden.audio.is_none());
    s.cover(false);
    let f = s.tick(&d, &p, 2, 1500., "300 400").unwrap();
    assert!(f.draw);
    assert_eq!(f.zoom, 0.55);
    assert_eq!(f.opacity, 0.28);
    assert_ne!(s.asset.model.names[f.pose.top().clip], "punchRight");
}
#[test]
fn orbit_and_rearm() {
    let a = asset();
    let mut w = a.work().clone();
    w["position"] = json!({"mode":"fixed","x":0.5,"y":0.5});
    let a = Asset::load(a.bytes.as_ref().clone(), &serde_json::to_vec(&w).unwrap()).unwrap();
    let d = displays();
    let center = Pt::new(960., 540.);
    let p = center + Pt::new(72., 0.);
    let mut r = Runtime::new(&d, &a, &Prefs::default(), p, 0.).unwrap();
    for i in 1..=130 {
        let point = center + Pt::from_angle(i as f64 * std::f64::consts::TAU / 60.) * 72.;
        let (pose, _) = r.frame(&d, point, &mut [], i as f64 * 16., true);
        if i == 90 {
            assert_ne!(a.model.names[pose.top().clip], "dizzy")
        }
        if i == 130 {
            assert_eq!(a.model.names[pose.top().clip], "dizzy")
        }
    }
}
#[test]
fn pacing() {
    let mut due = f64::NEG_INFINITY;
    for i in 0..600 {
        let now = (i as f64 * 1000. / 60.).round();
        due = next_frame(due, now, 60);
    }
    assert!((due - 10000.).abs() < 1e-6);
    assert!((next_frame(due, 11000., 30) - 11033.333).abs() < 0.001);
}

#[test]
fn regular_displays_and_rounded_timers_preserve_the_draw_rate() {
    let a = asset();
    let displays = displays();
    for fps in [30, 60, 120] {
        let prefs = Prefs {
            fps,
            save_energy: false,
            ..Prefs::default()
        };
        for hz in [60, 75, 90, 120, 144, 165] {
            if hz < u32::from(fps) {
                continue;
            }
            let mut stage = Stage::new(a.clone());
            let mut count = 0;
            for i in 0..5 * hz {
                let t = 1000. * f64::from(i) / f64::from(hz);
                let now = if hz == 60 || hz == 120 { t.round() } else { t };
                count += u32::from(
                    stage
                        .tick(&displays, &prefs, 0, now, "700 500")
                        .unwrap()
                        .draw,
                );
            }
            assert_eq!(count, u32::from(fps) * 5, "{hz} Hz, {fps} fps");
            // Resume with a single frame. No catch-up burst one millisecond later.
            assert!(
                stage
                    .tick(&displays, &prefs, 0, 6000., "700 500")
                    .unwrap()
                    .draw
            );
            assert!(
                !stage
                    .tick(&displays, &prefs, 0, 6001., "700 500")
                    .unwrap()
                    .draw
            );
        }
    }
}

#[test]
fn stillness_and_one_pixel_wake() {
    let a = asset();
    for save_energy in [true, false] {
        let screens = displays();
        let mut stage = Stage::new(a.clone());
        let prefs = Prefs {
            save_energy,
            ..Prefs::default()
        };
        let mut at = 0.;
        let mut count = 0;
        let mut sequence = vec![];
        let mut resting = false;
        while at < 30000. {
            let frame = stage.tick(&screens, &prefs, 0, at, "700 500").unwrap();
            if frame.draw {
                count += 1;
                let clip = &a.model.names[frame.pose.top().clip];
                if sequence.last() != Some(&clip) {
                    sequence.push(clip)
                }
            }
            resting = frame.rest;
            at += if frame.rest { 1000. / 12. } else { 1000. / 60. };
        }
        assert_eq!(resting, save_energy);
        assert_eq!(
            sequence,
            ["idle", "polish", "idle", "stretch", "idle", "doze"]
        );
        if save_energy {
            assert!(count < 830)
        } else {
            assert!(count > 1700)
        }
        let wake = stage
            .tick(&screens, &prefs, 0, at, "701 500\nmotion 701 500 0 0 18")
            .unwrap();
        assert!(!wake.rest && wake.draw);
        assert_ne!(a.model.names[wake.pose.top().clip], "doze");
    }
}

#[test]
fn reject_invalid_pointer_samples() {
    for value in [
        "motion NaN 2 0 0 200",
        "25 1 9 8 0 60",
        "leftDown 1 2 0 0",
        "leftUp 1 2 0 0 8 garbage",
        "27 3 4 1 inf 12",
        "58 1 2 3 4 5",
    ] {
        assert!(Sample::decode(value).is_none(), "{value}");
    }
    let e = Sample::decode("22 -2.5 3.75 4 -6.25 110").unwrap();
    assert_eq!(
        (e.kind, e.point, e.buttons, e.dy),
        (WHEEL, Pt::new(-2.5, 3.75), 4, -6.25)
    );
}

#[test]
fn burst_motion_preserves_button_order_and_precision() {
    let a = asset();
    let d = displays();
    let p = Pt::new(310., 500.);
    let mut r = Runtime::new(&d, &a, &Prefs::default(), p, 0.).unwrap();
    let mut events: Vec<_> = (0..320)
        .map(|i| Sample {
            kind: MOTION,
            point: p + Pt::new(i as f64 / 4., 0.),
            buttons: 0,
            dy: 0.,
            stamp: i as f64 / 20.,
        })
        .collect();
    events[150].kind = RD;
    events[150].buttons = 2;
    events[151].kind = RU;
    let (pose, _) = r.frame(&d, Pt::new(810., 500.), &mut events, 16., false);
    assert_eq!(a.model.names[pose.top().clip], "punchRight");
    assert_eq!(events.last().unwrap().point.x, 389.75);
    events.truncate(1);
    r.frame(&d, Pt::new(810., 500.), &mut events, 32., false);
    assert_eq!(events[0].point.x, 810.);
}

/// Exercise the actual preview camera and both the fabric and normal maps.
/// Measure the crown, clear of the face and silhouette. Checking a 15 Hz
/// step also catches aliasing when the panel is playing its idle preview.
#[test]
fn kotone_fabric_is_stable_during_slow_motion() {
    use any2cursor::{animation::Animator, preview::Preview, render::Raster};
    let a = asset();
    let mut raster = Raster::default();
    for name in ["doze", "idle"] {
        // Each clip starts in its own scene. Transition motion would move
        // the entire crown and invalidate the surface-only comparison.
        let mut panel = Preview::new(&a, 0., Pt::new(290., 274.)).unwrap();
        let mut animator = Animator::new(&a.model);
        let clip = a.model.names.iter().position(|n| n == name).unwrap();
        panel.play(clip, 0.);
        let mut crown = |now| {
            let view = panel.frame(&a, now, 0, false);
            assert_eq!(panel.pose.top().clip, clip);
            animator.animate(&a.model, &a.layers, panel.pose, now);
            raster.draw(&a.model, &animator, panel.pose, view);
            let mut values = Vec::new();
            for y in 57..100 {
                for x in 109..182 {
                    let i = 4 * (y * raster.width + x);
                    assert_eq!(raster.pixels[i + 3], 255);
                    values.push(
                        raster.pixels[i..i + 3]
                            .iter()
                            .copied()
                            .map(u16::from)
                            .sum::<u16>(),
                    );
                }
            }
            values
        };
        for t in [350., 1750., 3100.] {
            let first = crown(t);
            let second = crown(t + 1000. / 15.);
            assert_ne!(first, second, "frozen frame");
            let jumps = first
                .iter()
                .zip(&second)
                .filter(|(x, y)| x.abs_diff(**y) > 3 * 10)
                .count();
            // Raw level-zero sampling changes more than 20% of this patch.
            assert!(
                jumps * 20 < first.len(),
                "{name} at {t}: {jumps} unstable pixels"
            );
        }
    }
}

#[test]
fn midnight_mouse_buttons_wheel_and_rest() {
    let cat =
        Asset::import(&[PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../examples/midnight")])
            .unwrap();
    let screens = displays();
    let prefs = Prefs::default();
    let mut stage = Stage::new(cat.clone());
    let mut step = |frame, sample: &str| {
        let t = f64::from(frame) * 1000. / 60.;
        let x = sample.split_whitespace().nth(1).unwrap_or("700");
        let packet = format!("{x} 500\n{sample}");
        stage
            .tick(&screens, &prefs, 0, t, &packet)
            .unwrap()
            .pose
            .top()
    };
    step(0, "");
    for (start, button, mask, clip) in [
        (20, "left", 1, "leftPaw"),
        (70, "right", 2, "rightPaw"),
        (120, "middle", 4, "bothPaws"),
    ] {
        let down = format!("{button}Down 700 500 {mask} 0 0");
        let up = format!("{button}Up 700 500 0 0 0");
        for i in 0..20 {
            let pose = step(start + i, if i == 0 { &down } else { "" });
            assert_eq!(cat.model.names[pose.clip], clip);
            if i >= 10 {
                assert_eq!(pose.elapsed, 160.);
            }
        }
        step(start + 20, &up);
        assert!(step(start + 21, "").elapsed > 160.);
        assert_eq!(cat.model.names[step(start + 49, "").clip], "idle");
    }
    assert_eq!(
        cat.model.names[step(180, "wheel 700 500 0 1 0").clip],
        "roll"
    );
    assert_eq!(cat.model.names[step(201, "").clip], "idle");
    assert_eq!(cat.model.names[step(541, "").clip], "sit");
    // A real input resets the quiet window. The first window after
    // launch is fixed, subsequent delays and durations come from the work.
    let mut at = 180 + 10 * 60;
    let first = loop {
        let pose = step(at, "");
        let clip = &cat.model.names[pose.clip];
        if matches!(
            clip.as_str(),
            "play" | "playMouse" | "playFeather" | "playFish"
        ) {
            break pose.clip;
        }
        assert_eq!(clip, "sit");
        assert!(at < 180 + 14 * 60);
        at += 6;
    };
    let start = at;
    assert!((11 * 60..=14 * 60).contains(&(start - 180)));
    loop {
        at += 6;
        let pose = step(at, "");
        if pose.clip != first {
            assert_eq!(cat.model.names[pose.clip], "sit", "put the toy away");
            assert_eq!(
                cat.model.names[step(at + 1, "").clip],
                "stretch",
                "pending stretch plays on the next frame"
            );
            break;
        }
        assert!(at - start < 20 * 60);
    }
    assert!((14 * 60..=20 * 60).contains(&(at - start)));
    for t in (at + 6..=at + 90).step_by(6) {
        step(t, "");
    }
    assert_eq!(cat.model.names[step(at + 96, "").clip], "sit");
    assert_eq!(cat.model.names[step(4981, "").clip], "sleep");
    assert_eq!(
        cat.model.names[step(5205, "motion 700.2 500 0 0 0").clip],
        "sleep"
    );
    assert_eq!(
        cat.model.names[step(5210, "motion 701 500 0 0 0").clip],
        "wake"
    );
    step(5300, "");
    assert_eq!(cat.model.names[step(10100, "").clip], "sleep");
    // The first wheel impulse wins over the simultaneous wake pulse.
    assert_eq!(
        cat.model.names[step(10350, "wheel 701 500 0 1 0").clip],
        "roll"
    );
    assert_eq!(cat.model.names[step(10380, "").clip], "idle");
}

#[test]
fn midnight_shake_intensity() {
    let cat =
        Asset::import(&[PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../examples/midnight")])
            .unwrap();
    let screens = displays();
    let prefs = Prefs::default();
    for (amplitude, hz, expected) in [(35., 3., "purr"), (100., 4., "fall")] {
        let mut stage = Stage::new(cat.clone());
        let mut seen = false;
        for i in 0..130 {
            let time = f64::from(i) / 60.;
            let dx = amplitude * (std::f64::consts::TAU * hz * time).sin();
            let x = 700. + dx.round();
            let packet = format!("{x} 500\nmotion {x} 500 0 0 0");
            let frame = stage
                .tick(&screens, &prefs, 0, time * 1000., &packet)
                .unwrap();
            let name = cat.model.names[frame.pose.top().clip].as_str();
            if matches!(name, "purr" | "fall") {
                assert_eq!(name, expected);
                seen = true;
            }
        }
        assert!(seen, "missing {expected}");
    }
}

#[test]
fn midnight_skips_expired_play_windows_and_uses_the_new_step_to_wake() {
    let cat =
        Asset::import(&[PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../examples/midnight")])
            .unwrap();
    let screens = displays();
    let prefs = Prefs {
        size: 185,
        ..Prefs::default()
    };
    for (at, x, y, extra, first, next) in [
        (81000., 704, 500, "", "walk", "walk"),
        (81000., 699, 500, "", "wake", "wake"),
        (82000., 701, 500, "\nbusy 0 0 0 1 0", "loading", "loading"),
        (84000., 660, 550, "", "wake", "run"),
    ] {
        let mut stage = Stage::new(cat.clone());
        let mut step = |t, x, y, events: &str| {
            let packet = format!("{x} {y}\n{events}");
            let pose = stage.tick(&screens, &prefs, 0, t, &packet).unwrap().pose;
            cat.model.names[pose.top().clip].as_str()
        };
        for i in 0..120 {
            step(f64::from(i) * 1000. / 60., 700, 500, "");
        }
        assert_eq!(step(5000., 700, 500, "busy 0 0 0 1 0"), "loading");
        assert_eq!(step(13000., 700, 500, ""), "loading");
        assert_eq!(step(45000., 700, 500, "busy 0 0 0 0 0"), "sit");
        assert_eq!(step(45017., 700, 500, ""), "stretch");
        assert_eq!(step(47000., 700, 500, ""), "sit");
        step(47200., 700, 500, "busy 0 0 0 1 0");
        assert_eq!(step(80100., 700, 500, "busy 0 0 0 0 0"), "sleep");
        assert_eq!(step(at - 1000. / 60., 700, 500, ""), "sleep");
        assert_eq!(
            step(at, x, y, &format!("motion {x} {y} 0 0 0{extra}")),
            first
        );
        assert_eq!(step(at + 1000. / 60., x, y, ""), next);
    }
}
