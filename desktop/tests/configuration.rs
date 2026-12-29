//! Model-free contract tests for published works and the host input adapter.
use any2cursor::{host::Sample, player::Player, prop::Reading, rules::*};
use glam::DVec2 as Pt;
use serde_json::{json, Value};

const NAMES: [&str; 6] = ["home", "body", "hand", "eyes", "a", "b"];
fn make(mut w: Value) -> Player {
    w["title"] = json!("fixture");
    w["model"] = json!("model.glb");
    w["position"] = json!({"mode":"fixed","x":0.5,"y":0.5});
    w["events"]["idle"] = json!("home");
    let mut p = Player::new(
        &w,
        &NAMES.map(str::to_owned),
        &[500., 400., 300., 200., 100., 100.],
        100.,
        Pt::ZERO,
        0.,
    )
    .unwrap();
    p.trace = Some(vec![]);
    p.seed = 123;
    p
}
fn top(p: &mut Player, t: f64) -> &'static str {
    NAMES[p.frame(t).top().clip]
}
fn send(p: &mut Player, kind: u64, t: f64, mask: u8, delta: f64) {
    p.input(kind, t, Pt::ZERO, mask, delta, true);
}
#[test]
fn releases_are_independent_of_listeners_and_button_owner() {
    for (i, (down, up)) in [(LD, LU), (RD, RU), (MD, MU)].into_iter().enumerate() {
        let key = ["left", "right", "middle"][i];
        for watched in [false, true] {
            let mut p = make(json!({
                "events":{"inactive":"eyes"},
                "recognition":{"inactiveAfterMs":800},
                "rules":[{"id":"observer","enabled":watched,"when":{"all":[{"pressed":key},{"state":"missing"}]},"clip":"b"}]
            }));
            send(&mut p, down, 10., 1 << i, 0.);
            assert_eq!(top(&mut p, 41000.), "home");
            assert_eq!(p.metrics[metric(&format!("{key}Ms")).unwrap()], 40990.);
            send(&mut p, up, 41001., 0, 0.);
            assert_eq!(top(&mut p, 41002.), "home");
            assert_eq!(p.metrics[metric(&format!("{key}Ms")).unwrap()], 0.);
            assert_eq!(top(&mut p, 41801.), "eyes");
        }
    }
    for (owner, expected) in [
        ("trigger", "home"),
        ("any", "hand"),
        ("right", "home"),
        ("left", "hand"),
    ] {
        let mut p = make(json!({"events":{"rightDown":"hand"},
            "motion":{"clips":{"hand":{"holdButton":owner,"holdAtMs":100}}}}));
        send(&mut p, LD, 0., 1, 0.);
        send(&mut p, RD, 1., 3, 0.);
        assert_eq!(p.frame(205.).top().elapsed, 100.);
        send(&mut p, RU, 210., 1, 0.);
        assert_eq!(top(&mut p, 600.), expected);
    }
}

#[test]
fn click_retains_pointer_center_size_and_animated_anchor() {
    for button in 0..3 {
        let (down, up, key) = [(LD, LU, "left"), (RD, RU, "right"), (MD, MU, "middle")][button];
        for (mode, expected) in [("wait", "home"), ("immediate", "hand")] {
            let mut p = make(
                json!({"events":{(format!("{key}Click")):"b",(format!("{key}DoubleClick")):"a"},
                "recognition":{"singleClick":mode,"clickPosition":"press","doubleClickMs":180},
                "rules":[{"id":"marked","clip":"hand","when":{"all":[{"event":format!("{key}Click")},
                    {"region":{"shape":"ellipse","x":0.5,"y":0.5,"width":0.06,"height":0.06,"node":"moving"}}]}}]}),
            );
            p.anchors[0] = Pt::new(0.2, 0.);
            p.input(down, 10., Pt::new(20., 0.), 1 << button, 0., true);
            p.center.x = 60.;
            p.anchors[0] = Pt::ZERO;
            p.input(up, 20., Pt::new(24., 0.), 0, 0., true);
            assert_eq!(top(&mut p, 21.), expected);
            p.size = 220.;
            p.input(MOTION, 25., Pt::splat(200.), 0, 0., true);
            let action = p.frame(220.).top();
            let hit = p
                .trace
                .as_ref()
                .unwrap()
                .iter()
                .find_map(|e| e.hit.as_ref())
                .unwrap();
            assert_eq!(hit.at, 10.);
            assert_eq!(hit.size, 100.);
            assert_eq!(hit.button, 1 << button);
            assert_eq!(hit.anchors[0], Pt::new(0.2, 0.));
            assert_eq!(NAMES[action.clip], "hand");
            assert_eq!(action.started, if mode == "wait" { 200. } else { 20. });
        }
    }
}
#[test]
fn adding_signals_preserves_existing_rule_names_without_shadowing_presets() {
    for id in ["rightClick", "frame", "typing", "animationEnd", "propHeld"] {
        let mut p = make(json!({"rules":[{"id":id,"when":{"event":"leftDown"},"clip":"hand"}]}));
        send(&mut p, LD, 1., 1, 0.);
        assert_eq!(top(&mut p, 2.), "hand");
        assert!(!p.program.rules.iter().find(|r| r.id == id).unwrap().preset);
        assert_eq!(p.program.needs & signal(id).unwrap(), 0);
    }
    for id in ["rightClick", "typing", "scroll", "idle"] {
        let w = json!({"title":"fixture","model":"model.glb","position":{"mode":"attach"},
            "events":{"idle":"home","rightClick":"a","typing":"b"},
            "rules":[{"id":id,"when":{"event":"leftDown"},"clip":"hand"}]});
        let error = Program::compile(&w, &NAMES.map(str::to_owned))
            .err()
            .unwrap();
        assert!(error.contains(id));
    }
}

#[test]
fn drag_cancel_works_without_a_separate_drag_binding() {
    for clock in ["frame", "input"] {
        for preset in [true, false] {
            let mut w =
                json!({"recognition":{"dragClock":clock,"dragButton":"middle","dragDistance":6}});
            if preset {
                w["events"] = json!({"middleDown":"hand"});
                w["eventOptions"] = json!({"middleDown":{"cancelOn":["dragStart"]}});
            } else {
                w["rules"] = json!([{"id":"lift","when":{"event":"middleDown"},"clip":"hand","cancelOn":["dragStart"]}]);
            }
            let mut p = make(w);
            send(&mut p, MD, 0., 4, 0.);
            p.input(MOTION, 10., Pt::new(5., 0.), 4, 0., true);
            assert_eq!(top(&mut p, 10.), "hand");
            p.input(MOTION, 20., Pt::new(6., 0.), 4, 0., true);
            assert_eq!(top(&mut p, 20.), "home", "{clock} preset={preset}");
        }
    }
}

#[test]
fn drag_button_and_release_policy_are_explicit() {
    for (mode, expected) in [("gesture", "start"), ("both", "released")] {
        let mut p = make(json!({
            "events":{"drag":"body","dragEnd":"hand"},
            "recognition":{"dragButton":"middle","dragThreshold":"above","dragDistance":6,"releaseMode":mode},
            "initialState":"start",
            "rules":[{"id":"reset","when":{"event":"middleUp"},"setState":"released"}]
        }));
        send(&mut p, MD, 0., 4, 0.);
        p.input(MOTION, 10., Pt::new(6., 0.), 4, 0., true);
        assert_eq!(top(&mut p, 10.), "home");
        p.input(MOTION, 11., Pt::new(6.01, 0.), 4, 0., true);
        assert_eq!(top(&mut p, 11.), "body");
        send(&mut p, MU, 50., 0, 0.);
        assert_eq!(top(&mut p, 50.), "hand");
        assert_eq!(p.state, expected);
    }
}

#[test]
fn pure_transition_does_not_eat_a_competing_action_or_a_completion() {
    let mut p = make(
        json!({"initialState":"start","events":{"leftDown":"body","rightDown":"hand"},
        "eventOptions":{"leftDown":{"setState":"running","activePriority":80}},
        "rules":[
            {"id":"reset","when":{"event":"rightDown"},"setState":"reset","cancelClips":["body"],"priority":1},
            {"id":"after","when":{"finished":"hand"},"clip":"eyes"},
            {"id":"ended","when":{"event":"animationEnd"},"setState":"ended"}
        ]}),
    );
    send(&mut p, LD, 0., 1, 0.);
    assert_eq!(top(&mut p, 10.), "body");
    assert_eq!(p.state, "running");
    send(&mut p, RD, 50., 3, 0.);
    assert_eq!(top(&mut p, 51.), "hand");
    assert_eq!(p.state, "reset");
    assert_eq!(top(&mut p, 349.), "hand");
    assert_eq!(top(&mut p, 350.), "eyes");
    assert_eq!(p.state, "ended");
    assert_eq!(top(&mut p, 550.), "home");
    let ends: Vec<_> = p
        .trace
        .unwrap()
        .into_iter()
        .filter_map(|row| row.finished)
        .collect();
    assert_eq!(ends, [2, 3], "interruptions never emit natural completion");
}

#[test]
fn only_declared_persistent_rules_retry_a_lost_election() {
    for (retry, expected) in [("active", "home"), ("drop", "home"), ("whileTrue", "eyes")] {
        let mut p = make(json!({"events":{"leftDown":"a"},"rules":[
            {"id":"held","priority":5,"retry":retry,"when":{"pressed":"left"},"clip":"eyes"}]}));
        send(&mut p, LD, 0., 1, 0.);
        assert_eq!(top(&mut p, 0.), "a");
        assert_eq!(top(&mut p, 101.), expected);
        assert_eq!(top(&mut p, 302.), "home");
    }
}

#[test]
fn a_repeated_window_can_be_replayed_and_typing_resets_only_quiet_time() {
    let test = |seed| {
        let mut p = make(
            json!({"rules":[{"id":"choices","clip":"a","choices":["b","eyes"],"play":"loop",
            "when":{"schedule":{"clock":"quietMs","afterMs":[100,100],"durationMs":[80,80],"repeatMs":[40,40]}}}]}),
        );
        p.seed = seed;
        assert!(p.program.needs & TYPING != 0);
        assert_eq!(top(&mut p, 0.), "home");
        send(&mut p, TYPING, 95., 0, 1.);
        assert_eq!(top(&mut p, 100.), "home");
        assert_eq!((p.metrics[17], p.metrics[29]), (100., 5.));
        let mut picks = vec![];
        for i in 0..30 {
            let t = 195. + 120. * i as f64;
            let clip = top(&mut p, t);
            assert_ne!(clip, "home");
            assert_eq!(top(&mut p, t + 79.), clip);
            assert_eq!(top(&mut p, t + 80.), "home");
            picks.push(clip);
        }
        picks
    };
    let picks = test(1);
    assert_eq!(picks, test(1));
    assert_ne!(picks, test(2));
    assert!(["a", "b", "eyes"].iter().all(|k| picks.contains(k)));
}

#[test]
fn horizontal_and_precise_deltas_are_normalized_by_the_player() {
    for (y, x) in [
        ("wheelWin -2 1 0 120 0", "wheelWinX -2 1 0 -120 0"),
        ("104 -2 1 0 46 0", "105 -2 1 0 -46 0"),
        ("wheel -2 1 0 1 0", "wheelX -2 1 0 -1 0"),
    ] {
        let mut p = make(json!({"events":{"wheelUp":"hand","wheelDown":"eyes"},
            "recognition":{"wheelUnits":"steps","wheelAxis":"both","wheelMode":"both"},
            "rules":[{"id":"wheelState","setState":"seen","when":{"event":"wheel"}}]}));
        for (raw, ax, ay, clip, t) in [(y, 0., 1., "eyes", 1.), (x, -1., 0., "hand", 5.)] {
            let event = Sample::decode(raw).unwrap();
            p.input(event.kind, t, event.point, 0, event.dy, true);
            assert_eq!((p.metrics[27], p.metrics[26]), (ax, ay));
            assert_eq!(p.state, "seen");
            assert_eq!(top(&mut p, t), clip);
        }
    }
}

#[test]
fn system_levels_initial_volume_and_reentry_have_separate_clocks() {
    let mut p = make(
        json!({"events":{"systemBusy":"body","volumeChanged":"hand"},
        "recognition":{"busyTimeoutMs":800,"busyReleaseMs":70,"volumeThreshold":0.01},
        "motion":{"clips":{"hand":{"reenterMs":120}}}}),
    );
    send(&mut p, BUSY, 0., 0, 2.);
    assert_eq!(top(&mut p, 799.), "body");
    assert_eq!(top(&mut p, 800.), "home");
    send(&mut p, BUSY, 801., 0, 2.);
    send(&mut p, BUSY, 900., 0, -1.);
    assert_eq!(top(&mut p, 969.), "body");
    assert_eq!(top(&mut p, 970.), "home");
    send(&mut p, VOLUME_INIT, 1000., 0, 0.51);
    send(&mut p, VOLUME, 1010., 0, 0.517);
    assert_eq!(top(&mut p, 1020.), "home");
    send(&mut p, VOLUME, 1021., 0, 0.8);
    assert_eq!(top(&mut p, 1022.), "hand");
    send(&mut p, VOLUME, 1050., 0, 0.4);
    assert_eq!(p.frame(1050.).base.elapsed, 120.);
    assert_eq!(p.metrics[metric("volume").unwrap()], 0.4);
    assert_eq!(p.metrics[metric("idleMs").unwrap()], 1050.);
    assert_eq!(top(&mut p, 1230.), "home");
}

#[test]
fn simultaneous_independent_layers_end_and_reenter_without_restarting_the_body() {
    let mut p = make(
        json!({"events":{"leftDown":"eyes","rightDown":"hand","middleDown":"body"},
        "motion":{"clips":{"eyes":{"reenterMs":80},"hand":{"holdAtMs":20,"holdButton":"trigger"}}},
        "clipOptions":{"eyes":{"layer":4,"nodes":["face"]},"hand":{"layer":2,"bones":["wrist"]}},
        "rules":[{"id":"lower","when":{"finished":"eyes"},"setState":"ready"}]}),
    );
    send(&mut p, MD, 10., 4, 0.);
    send(&mut p, RD, 40., 6, 0.);
    send(&mut p, LD, 60., 7, 0.);
    send(&mut p, LU, 70., 6, 0.);
    send(&mut p, LD, 90., 7, 0.);
    let q = p.frame(100.);
    assert_eq!(q.base.clip, 1);
    assert_eq!(q.base.elapsed, 90.);
    assert_eq!(q.layers[3].unwrap().elapsed, 90.);
    assert_eq!(q.layers[1].unwrap().elapsed, 20.);
    assert!(p.frame(210.).layers[3].is_none());
    assert_eq!(p.state, "ready");
    let q = p.frame(500.);
    assert_eq!(q.base.clip, 0);
    assert_eq!(q.layers[1].unwrap().elapsed, 20.);
    send(&mut p, RU, 600., 5, 0.);
    assert!(p.frame(881.).layers.iter().all(Option::is_none));
}
#[test]
fn the_work_can_opt_in_to_prop_feedback_without_a_named_asset() {
    let mut p = make(json!({"rules":[
        {"id":"near","when":{"script":"event('propPresent') && propDistance <= 30 && propSpeed >= 50"},"clip":"body","play":"loop"},
        {"id":"taken","when":{"event":"propHeld"},"priority":90,"clip":"hand","play":"loop"}
    ]}));
    assert_eq!(top(&mut p, 0.), "home");
    p.prop = Some(Reading {
        held: false,
        speed: 60.,
        distance: 29.,
    });
    assert_eq!(top(&mut p, 1.), "body");
    p.prop.as_mut().unwrap().held = true;
    assert_eq!(top(&mut p, 2.), "hand");
    p.prop = None;
    assert_eq!(top(&mut p, 3.), "home");
    assert!(p.metrics[metric("propSpeed").unwrap()].is_nan());
}
#[test]
fn idle_distance_does_not_swallow_actual_button_activity() {
    let mut p = make(json!({"events":{"inactive":"eyes","wake":"b"},
        "recognition":{"idleDistance":0.5,"idleResetOn":["press","motion"],"inactiveAfterMs":300}}));
    send(&mut p, MOTION, 0., 0, 0.);
    p.input(MOTION, 150., Pt::new(0.25, 0.), 0, 0., true);
    assert_eq!(top(&mut p, 300.), "eyes");
    send(&mut p, LD, 310., 1, 0.);
    assert_eq!(top(&mut p, 310.), "b");
    assert_eq!(top(&mut p, 1000.), "home");
    send(&mut p, LU, 1001., 0, 0.);
    assert_eq!(top(&mut p, 1002.), "eyes");
    let rows = p.trace.unwrap();
    assert!(rows.windows(2).all(|v| v[0].at <= v[1].at));
}

#[test]
fn an_entry_can_protect_its_first_frame_independent_of_delivery_order() {
    for policy in ["frame", "event"] {
        for reverse in [false, true] {
            let mut p = make(json!({"recognition":{"entryPriorityUntil":policy},
                "events":{"leftDown":"hand","volumeChanged":"eyes","rightDown":"a"},
                "eventOptions":{"leftDown":{"priority":40,"activePriority":20},
                    "rightDown":{"priority":40,"activePriority":20,"order":-1},
                    "volumeChanged":{"priority":30,"activePriority":20}}}));
            let mut inputs = [LD, RD, VOLUME];
            if reverse {
                inputs.reverse()
            }
            for (i, kind) in inputs.into_iter().enumerate() {
                send(&mut p, kind, 10. + i as f64, 3, 0.3);
            }
            assert_eq!(
                top(&mut p, 16.),
                if policy == "frame" || reverse {
                    "hand"
                } else {
                    "eyes"
                }
            );
            send(&mut p, VOLUME, 17., 3, 0.9);
            assert_eq!(top(&mut p, 30.), "eyes");
        }
    }
}
#[test]
fn scroll_window_does_not_resurrect_an_intercepted_animation() {
    let mut p = make(
        json!({"recognition":{"wheelGapMs":320},"events":{"drag":"hand"},
        "rules":[{"id":"spin","clip":"body","priority":2,"play":"loop",
            "when":{"any":[{"event":"scrollFrame"},{"all":[{"event":"scrolling"},{"playing":"body"}]}]}}]}),
    );
    send(&mut p, LD, 5., 1, 0.);
    p.input(MOTION, 15., Pt::new(60., 0.), 1, 0., true);
    send(&mut p, WHEEL, 18., 1, 2.);
    assert_eq!(top(&mut p, 20.), "hand");
    send(&mut p, LU, 35., 0, 0.);
    assert_eq!(top(&mut p, 40.), "home");
    send(&mut p, WHEEL, 100., 0, 2.);
    assert_eq!(top(&mut p, 105.), "body");
    assert_eq!(top(&mut p, 419.), "body");
    assert_eq!(top(&mut p, 420.), "home");
}

#[test]
fn named_signals_and_raw_scroll_packets_never_alias_custom_orbits() {
    let mut bits = 0u64;
    for name in signal_names(u64::MAX) {
        let signal = signal(name).unwrap();
        assert!(signal.is_power_of_two() && signal < 1 << 48, "{name}");
        assert_eq!(bits & signal, 0, "duplicate signal {name}");
        bits |= signal;
    }
    let rules = (0..16)
        .map(|i| {
            json!({"id":format!("turn-{i}"),"clip":"hand",
        "when":{"orbit":{"degrees":360+i}}})
        })
        .collect::<Vec<_>>();
    let mut p = make(json!({"rules":rules,"recognition":{"wheelAxis":"both"}}));
    assert_eq!(p.program.trackers.len(), 16);
    for (i, kind) in [
        WHEEL,
        HORIZONTAL,
        WHEEL_WIN,
        HORIZONTAL_WIN,
        WHEEL_PRECISE,
        HORIZONTAL_PRECISE,
    ]
    .into_iter()
    .enumerate()
    {
        let t = i as f64 * 40.;
        send(&mut p, kind, t, 0, 3.);
        assert_eq!(top(&mut p, t + 10.), "home");
    }
}

#[test]
fn a_waiting_loop_commits_on_its_first_win_exactly_once() {
    for mode in ["active", "whileTrue", "drop"] {
        for delayed in [true, false] {
            let mut p = make(
                json!({"initialState":"start","events":{"leftDown":"a"},"rules":[
                {"id":"waiting","priority":5,"retry":mode,"when":{"pressed":if delayed{"right"}else{"left"}},
                "clip":"body","choices":["eyes"],"play":"loop","setState":"shown"}]}),
            );
            send(&mut p, LD, 0., 1, 0.);
            let initial = p.seed;
            if delayed {
                send(&mut p, RD, 20., 3, 0.);
            }
            assert_eq!(top(&mut p, 33.), "a");
            assert_eq!(p.state, "start");
            assert_eq!(p.seed, initial);
            let clip = top(&mut p, 111.);
            if mode == "drop" {
                assert_eq!(clip, "home");
                assert_eq!(p.seed, initial);
                assert_eq!(p.state, "start");
            } else {
                assert!(matches!(clip, "body" | "eyes"));
                assert_eq!(p.state, "shown");
                assert_ne!(p.seed, initial);
                let next = p.seed;
                assert_eq!(top(&mut p, 140.), clip);
                assert_eq!(next, p.seed);
            }
        }
    }
}

#[test]
fn sampled_idle_respects_subframe_resets_and_work_selected_button_guards() {
    for (blocked, result) in [
        (json!([]), "eyes"),
        (json!(["right"]), "home"),
        (json!(["middle"]), "eyes"),
    ] {
        let mut p = make(json!({"events":{"inactive":"eyes"},"recognition":{
            "idleClock":"frame","idleResetOn":["press"],"inactiveAfterMs":250,
            "inactiveBlockedBy":blocked
        }}));
        assert_eq!(p.effective()["recognition"]["inactiveBlockedBy"], blocked);
        send(&mut p, RD, 100., 2, 0.);
        assert_eq!(top(&mut p, 150.), "home");
        send(&mut p, TYPING, 180., 0, 1.);
        assert_eq!(top(&mut p, 350.), "home");
        assert_eq!(p.metrics[metric("idleMs").unwrap()], 250.);
        assert!((p.metrics[metric("quietMs").unwrap()] - 170.).abs() < 1e-9);
        assert_eq!(top(&mut p, 360.), result);
        send(&mut p, RU, 370., 0, 0.);
        assert_eq!(top(&mut p, 370.), "eyes");
        p.reset(410., false);
        assert_eq!(top(&mut p, 500.), "home");
        assert_eq!(p.metrics[metric("idleMs").unwrap()], 90.);
    }
}

#[test]
fn sampled_drag_requires_the_button_to_still_be_down() {
    for held in [true, false] {
        let mut p = make(json!({
            "recognition":{"dragClock":"frame","dragMode":"always","entryPriorityUntil":"frame"},
            "events":{"leftDown":"hand","drag":"body","leftClick":"a"},
            "eventOptions":{"drag":{"priority":35},"leftDown":{"priority":40,"activePriority":20,"cancelOn":[]}}
        }));
        send(&mut p, LD, 1., 1, 0.);
        assert_eq!(top(&mut p, 1.), "hand");
        let point = Pt::new(20., 0.);
        p.input(MOTION, 16., point, held as u8, 0., true);
        if !held {
            p.input(LU, 16., point, 0, 0., true);
        }
        assert_eq!(top(&mut p, 16.), if held { "body" } else { "hand" });
    }
}

#[test]
fn sampled_radius_survives_an_interruption_but_not_a_suspension() {
    for (clock, t, locked) in [
        ("frame", 16., true),
        ("input", 16., false),
        ("frame", 700., false),
    ] {
        let mut p = make(json!({
            "events":{"leftDown":"hand","rightDown":"body"},
            "motion":{"follow":{"target":"radius","lockRadiusClock":clock},
                      "clips":{"hand":{"clock":"frame","lockRadius":60}}}
        }));
        p.pos = any2cursor::player::Position::Follow {
            speed: 700.,
            distance: 0.,
            clearance: None,
        };
        send(&mut p, LD, 1., 1, 0.);
        assert_eq!(top(&mut p, 1.), "hand");
        p.input(MOTION, t, Pt::new(30., 0.), 1, 0., true);
        if t < 100. {
            p.input(RD, t, Pt::new(30., 0.), 3, 0., true);
        }
        assert_eq!(top(&mut p, t), if t < 100. { "body" } else { "home" });
        assert_eq!(p.center.x == 0., locked);
        p.frame(t + 16.);
        assert!(p.center.x > 0.);
    }
    for (snap, arrived) in [(0., false), (0.03, true)] {
        let mut p = make(json!({"motion":{"follow":{"target":"radius","snapDistance":snap}}}));
        p.pos = any2cursor::player::Position::Follow {
            speed: 700.,
            distance: 0.,
            clearance: None,
        };
        p.input(MOTION, 16., Pt::new(0.02, 0.), 0, 0., true);
        p.frame(16.);
        assert!(p.center.x > 0.);
        assert_eq!((p.center.x - 0.02).abs() < 1e-9, arrived);
    }
}

#[test]
fn frame_rules_compare_the_pre_step_offset_and_the_resulting_motion() {
    let mut p = make(json!({
        "events":{"leftDown":"hand"},
        "rules":[{"id":"resume","when":{"all":[{"event":"frame"},
            {"playing":"hand"},{"event":"chasing"},
            {"metric":"beforeMoveDistance","op":">=","value":60},
            {"metric":"beforeMoveRadiusRatio","op":"==","value":1.2},
            {"metric":"distance","op":"<","value":60}]},
            "cancelClips":["hand"],"setState":"walking"}]
    }));
    p.pos = any2cursor::player::Position::Follow {
        speed: 700.,
        distance: 0.,
        clearance: None,
    };
    send(&mut p, LD, 1., 1, 0.);
    assert_eq!(top(&mut p, 1.), "hand");
    p.input(MOTION, 15., Pt::new(60., 0.), 1, 0., true);
    assert!(p.metrics[metric("beforeMoveDistance").unwrap()].is_nan());
    assert_eq!(top(&mut p, 16.), "home");
    assert_eq!(p.metrics[metric("beforeMoveDistance").unwrap()], 60.);
    assert_eq!(p.state, "walking");
    send(&mut p, TYPING, 17., 1, 1.);
    assert!(p.metrics[metric("beforeMoveRadiusRatio").unwrap()].is_nan());
}

#[test]
fn blocked_windows_expire_and_restart_the_delay_on_the_first_available_frame() {
    for (start, resume, next) in [(70., 145., 220.), (70., 800., 840.), (120., 800., 840.)] {
        let mut p = make(json!({"rules":[{"id":"occasion","clip":"a","play":"loop",
            "when":{"schedule":{"clock":"timeMs","blockedBy":["systemBusy"],"afterMs":[100,100],
                "durationMs":[80,80],"repeatMs":[40,40]}}}]}));
        assert_ne!(p.program.needs & BUSY, 0);
        assert_eq!(top(&mut p, 0.), "home");
        if start > 100. {
            assert_eq!(top(&mut p, 100.), "a");
        }
        send(&mut p, BUSY, start, 0, 1.);
        for t in [start, (start + resume) / 2., resume - 1.] {
            assert_eq!(top(&mut p, t), "home");
        }
        send(&mut p, BUSY, resume, 0, 0.);
        assert_eq!(
            top(&mut p, resume),
            if resume < 180. { "a" } else { "home" }
        );
        if resume < 180. {
            assert_eq!(top(&mut p, 180.), "home");
        }
        assert_eq!(top(&mut p, next - 1.), "home");
        assert_eq!(top(&mut p, next), "a");
    }
}
