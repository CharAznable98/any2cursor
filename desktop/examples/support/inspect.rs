//! Author diagnostics live in the CLI. They never modify a work and are kept
//! out of release binaries. Refer to runtime indices after GLB name resolution.
use any2cursor::{
    library::Asset, manifest::pointer as escape, model::Model, player::Player, rules::*, Result,
};
use glam::DVec2;
use serde_json::{json, Value as V};
use std::collections::{BTreeMap, BTreeSet};

pub fn inventory(m: &Model) -> V {
    let mut names = BTreeMap::new();
    for &i in &m.order {
        *names.entry(&m.nodes[i].name).or_insert(0usize) += 1;
    }
    let mut nodes = Vec::new();
    for &i in &m.order {
        let n = &m.nodes[i];
        nodes.push(
            json!({"index":i,"name":n.name,"parent":n.parent,"joint":n.joint,
            "unique":!n.name.is_empty() && names[&n.name]==1}),
        );
    }
    let mut clips = Vec::new();
    for (i, k) in m.names.iter().enumerate() {
        let animated = m.clips[i]
            .channels
            .iter()
            .map(|c| c.node)
            .collect::<BTreeSet<_>>();
        clips.push(
            json!({"name":k,"index":i,"indexName":k.starts_with('@'),"durationMs":m.durations[i],
            "roots":m.roots(i),"nodeRoots":m.node_roots(i),"nodeIndices":animated}),
        );
    }
    json!({"nodes":nodes,"clips":clips,"bounds":{"center":m.center.to_array(),"size":m.size},
        "meshes":m.meshes.len(),"skins":m.skins.len()})
}

fn warn(list: &mut Vec<V>, path: impl AsRef<str>, code: &str, detail: impl AsRef<str>) {
    list.push(json!({"path":path.as_ref(),"code":code,"message":detail.as_ref()}));
}
fn cursor(v: &V, path: &str, list: &mut Vec<V>) {
    if v.as_str()
        .is_some_and(|s| !matches!(s, "system" | "amber" | "crosshair"))
    {
        warn(
            list,
            path,
            "cursorFallback",
            "未知内置样式，将使用系统指针。自定义图片请填写 file 和 hotspot",
        );
    }
}
fn rules(w: &V) -> &[V] {
    w["rules"].as_array().map_or(&[], Vec::as_slice)
}
fn path(w: &V, r: &Rule) -> String {
    if r.preset {
        format!("/events/{}", r.id)
    } else {
        format!(
            "/rules/{}",
            rules(w).iter().position(|q| q["id"] == r.id).unwrap()
        )
    }
}
fn condition(w: &V, r: &Rule) -> V {
    if r.preset {
        json!({"event":r.id})
    } else {
        w.pointer(&path(w, r)).unwrap()["when"].clone()
    }
}
fn possible(node: &V, states: &BTreeSet<String>) -> bool {
    if let Some(s) = node["state"].as_str() {
        return states.contains(s);
    }
    for key in ["hold", "count"] {
        if let Some(o) = node.get(key) {
            return possible(&o["when"], states);
        }
    }
    if let Some(all) = node["all"].as_array() {
        return all.iter().all(|c| possible(c, states));
    }
    if let Some(any) = node["any"].as_array() {
        return any.iter().any(|c| possible(c, states));
    }
    if let Some(seq) = node["sequence"]["steps"].as_array() {
        return seq.iter().all(|c| possible(c, states));
    }
    true
}
fn regions<'a>(n: &'a V, positive: &mut Vec<&'a V>, negative: &mut Vec<&'a V>) {
    if let Some(r) = n.get("region") {
        positive.push(r);
    }
    if let Some(r) = n["not"].get("region") {
        negative.push(r);
    }
    for key in ["all", "any"] {
        if let Some(children) = n[key].as_array() {
            for child in children {
                regions(child, positive, negative)
            }
        }
    }
}
fn overlap(a: &V, b: &V) -> bool {
    let n = |v: &V, k: &str| v[k].as_f64().unwrap();
    a.get("node") == b.get("node")
        && ["x", "y"]
            .iter()
            .zip(["width", "height"])
            .all(|(pos, span)| 2. * (n(a, pos) - n(b, pos)).abs() < n(a, span) + n(b, span))
}
fn conflicting_regions(a: &V, b: &V) -> bool {
    let (mut ap, mut an, mut bp, mut bn) = (vec![], vec![], vec![], vec![]);
    regions(a, &mut ap, &mut an);
    regions(b, &mut bp, &mut bn);
    ap.iter()
        .any(|x| !bn.contains(x) && bp.iter().any(|y| !an.contains(y) && overlap(x, y)))
}
fn with_defaults(mut defaults: V, config: &V) -> V {
    if let Some(obj) = config.as_object() {
        defaults.as_object_mut().unwrap().extend(obj.clone());
    }
    defaults
}
fn diagnose_condition(w: &V, when: &V, path: &str, warnings: &mut Vec<V>) {
    let mode = &w["position"]["mode"];
    if let Some(object) = when.as_object() {
        for (field, value) in object {
            let ptr = format!("{path}/{}", escape(field));
            let name = value.as_str().unwrap_or("");
            if mode == "attach"
                && (matches!(field.as_str(), "region" | "orbit")
                    || field == "event" && name == "fastOrbit"
                    || field == "metric"
                        && matches!(
                            name,
                            "distance"
                                | "radiusRatio"
                                | "beforeMoveDistance"
                                | "beforeMoveRadiusRatio"
                                | "offsetX"
                                | "offsetY"
                                | "orbitDegrees"
                        ))
            {
                warn(
                    warnings,
                    &ptr,
                    "noRelativePoint",
                    "贴随模式没有相对角色坐标",
                );
            }
            if mode != "follow"
                && (field == "event" && matches!(name, "chasing" | "freeChase")
                    || field == "metric"
                        && matches!(
                            name,
                            "chaseLag" | "chaseTravel" | "actorSpeed" | "chasingMs"
                        ))
            {
                warn(warnings, &ptr, "noTravel", "当前位置模式没有追赶运动");
            }
            if w.get("prop").is_none()
                && (field == "event" && matches!(name, "propPresent" | "propHeld")
                    || field == "metric" && matches!(name, "propSpeed" | "propDistance"))
            {
                warn(
                    warnings,
                    &ptr,
                    "missingProp",
                    "没有配置桌面道具，该信号不可用",
                );
            }
            if field == "blockedBy" {
                for (i, event) in value.as_array().into_iter().flatten().enumerate() {
                    let code = match event.as_str() {
                        Some("propPresent" | "propHeld") if w.get("prop").is_none() => {
                            "missingProp"
                        }
                        Some("chasing" | "freeChase") if mode != "follow" => "noTravel",
                        _ => continue,
                    };
                    warn(
                        warnings,
                        format!("{ptr}/{i}"),
                        code,
                        "当前作品无法产生此信号，计时不会被它阻止",
                    );
                }
            } else if value.is_object() || value.is_array() {
                diagnose_condition(w, value, &ptr, warnings);
            }
        }
    } else if let Some(children) = when.as_array() {
        for (i, child) in children.iter().enumerate() {
            diagnose_condition(w, child, &format!("{path}/{i}"), warnings)
        }
    }
}
fn cursor_value(input: &V) -> V {
    if input.is_object() {
        with_defaults(json!({"hotspot":[16,16]}), input)
    } else if matches!(input.as_str(), Some("amber" | "crosshair")) {
        input.clone()
    } else {
        json!("system")
    }
}
fn cancel_names(bits: u64) -> Vec<&'static str> {
    [
        (MOTION, "motion"),
        (CANCEL_RELEASE, "release"),
        (DRAG_START, "dragStart"),
        (CANCEL_INPUT, "input"),
        (CHASE, "chase"),
    ]
    .into_iter()
    .filter_map(|(b, n)| (bits & b != 0).then_some(n))
    .collect()
}
pub fn report(a: &Asset, size: f64) -> Result<V> {
    let w = a.work();
    let m = &a.model;
    let p = Player::new(w, &m.names, &m.durations, size, DVec2::ZERO, 0.)?;
    let mut result = inventory(m);
    let mut effective = p.effective();
    let mut warnings = vec![];
    let mut expanded = vec![];
    let mut refs = vec![Vec::<String>::new(); m.names.len()];
    let mut once = vec![false; m.names.len()];
    let mut loops = once.clone();
    let mut steps = once.clone();
    let motion = &w["motion"];
    let gait = &motion["gait"];
    let follow = &motion["follow"];
    let trail = follow["target"] == "trail";
    let mode = w["position"]["mode"].as_str().unwrap();
    let mut reachable = BTreeSet::from([p.state.clone()]);
    loop {
        let count = reachable.len();
        for rule in &p.program.rules {
            if let Some(state) = &rule.set_state {
                if possible(&condition(w, rule), &reachable) {
                    reachable.insert(state.clone());
                }
            }
        }
        if reachable.len() == count {
            break;
        }
    }
    for (i, r) in p.program.rules.iter().enumerate() {
        let ptr = path(w, r);
        let when = condition(w, r);
        if !possible(&when, &reachable) {
            warn(
                &mut warnings,
                format!("{ptr}/when"),
                "unreachableState",
                "条件依赖无法进入的状态",
            );
        }
        for other in &p.program.rules[..i] {
            if other.lane != r.lane || other.clip.is_some() != r.clip.is_some() {
                continue;
            }
            let prev = condition(w, other);
            if prev == when {
                warn(
                    &mut warnings,
                    &ptr,
                    "sameCondition",
                    format!(
                        "与 {} 条件相同。两者同时满足时优先选择「{}」",
                        path(w, other),
                        other.id
                    ),
                );
            } else if r.priority == other.priority
                && r.order == other.order
                && conflicting_regions(&prev, &when)
            {
                warn(
                    &mut warnings,
                    &ptr,
                    "possibleOverlap",
                    format!(
                        "区域边界与 {} 重叠。同级同时触发时按声明顺序选择",
                        path(w, other)
                    ),
                );
            }
        }
        if let Some(clip) = r.clip {
            let mut bind = |i: usize, suffix: &str| {
                refs[i].push(format!("{ptr}{suffix}"));
                once[i] |= !r.looping;
                loops[i] |= r.looping;
                steps[i] |= r.stride.is_some_and(|s| s.walk.is_some());
            };
            bind(clip, if r.preset { "" } else { "/clip" });
            for (j, &n) in r.choices.iter().enumerate() {
                bind(n, &format!("/choices/{j}"));
            }
            if let Some(walk) = r.stride.and_then(|s| s.walk) {
                bind(walk, "/stride/walk/clip");
            }
        }
        let src = w.pointer(&ptr).unwrap();
        if r.stride.is_some() && mode != "follow" {
            warn(
                &mut warnings,
                format!("{ptr}/stride"),
                "noTravel",
                "仅跟随模式有追赶步幅",
            );
        }
        if gait["rule"] == r.id && gait["useRateLimits"] != true {
            for key in ["minRate", "maxRate"] {
                if src["stride"].get(key).is_some() {
                    warn(
                        &mut warnings,
                        format!("{ptr}/stride/{key}"),
                        "sharedCadence",
                        "共享步态按 Hz 限速。若还需倍率限制，请启用 motion.gait.useRateLimits",
                    );
                }
            }
        }
        if !r.preset {
            diagnose_condition(w, &when, &format!("{ptr}/when"), &mut warnings);
        } else if mode == "attach" && r.id == "fastOrbit" {
            warn(
                &mut warnings,
                &ptr,
                "noRelativePoint",
                "贴随模式无法识别相对环绕",
            );
        }
        expanded.push(json!({"id":r.id,"path":ptr,"when":when,"priority":r.priority,"activePriority":r.active_priority,"order":r.order,
            "rank":i,"preset":r.preset,"policyPath":if r.preset{format!("/eventOptions/{}",r.id)}else{ptr.clone()},"clip":r.clip.map(|j|&m.names[j]),"layer":r.lane,
            "choices":r.choices.iter().map(|&j|&m.names[j]).collect::<Vec<_>>(),
            "stride":src.get("stride"),"play":if r.clip.is_none(){if r.set_state.is_some(){"state"}else{"cancel"}}else if r.looping{"loop"}else{"once"},
            "retry":r.retry_mode.name(),"rest":r.rest,"holdPosition":r.hold,"blockOrbit":r.block_orbit,
            "cancelOn":cancel_names(r.cancel_on),"cancelClips":src.get("cancelClips"),
            "autoCancelOnDrag":!r.explicit_cancel && (p.program.needs&DRAG!=0||effective["recognition"]["dragMode"]=="always") &&
                r.active_priority<=effective["recognition"]["dragCancelPriority"].as_f64().unwrap(),
            "facing":format!("{:?}",r.facing).to_lowercase(),"restart":format!("{:?}",r.restart).to_lowercase(),
            "cooldownMs":r.cooldown,"setState":r.set_state}));
    }
    for (i, r) in rules(w).iter().enumerate() {
        if r["enabled"] == false {
            warn(
                &mut warnings,
                format!("/rules/{i}/enabled"),
                "disabled",
                "此规则已关闭，不参与触发",
            );
        }
    }
    if let Some(fields) = follow.as_object() {
        for k in fields.keys() {
            if mode != "follow"
                || !trail
                    && matches!(
                        k.as_str(),
                        "restClock"
                            | "leash"
                            | "leashTolerance"
                            | "depth"
                            | "projection"
                            | "offsetY"
                            | "turnPath"
                            | "reverseAngle"
                            | "reverseTarget"
                            | "reverseMid"
                    )
                || follow["turnPath"] == "shortest" && k.starts_with("reverse")
            {
                warn(
                    &mut warnings,
                    format!("/motion/follow/{k}"),
                    "inactiveFollowOption",
                    "当前模式下该跟随参数不参与运动计算",
                );
            }
        }
    }
    cursor(&w["cursor"], "/cursor", &mut warnings);
    let mut unbound = vec![];
    for (i, name) in m.names.iter().enumerate() {
        let clip = &mut result["clips"][i];
        let c = &motion["clips"][name];
        let opts = &w["clipOptions"][name];
        let id = escape(name);
        let path = format!("/motion/clips/{id}");
        let option = format!("/clipOptions/{id}");
        if name.starts_with('@') {
            warn(
                &mut warnings,
                format!("/animations/{i}"),
                "indexName",
                "使用导入器生成的索引名，重新导出模型后可能改变",
            );
        }
        clip["previewOnly"] = json!(opts["previewOnly"] == true);
        if opts["previewOnly"] == true {
            if !refs[i].is_empty() {
                warn(
                    &mut warnings,
                    format!("{option}/previewOnly"),
                    "hasBinding",
                    "标为仅试播的片段仍有自动播放入口",
                );
            }
        } else if refs[i].is_empty() {
            unbound.push(name);
            warn(
                &mut warnings,
                format!("/animations/{i}"),
                "unbound",
                "此片段只有手动试播入口",
            );
        }
        let mask = if opts.get("nodes").is_some() {
            "nodes"
        } else {
            "bones"
        };
        let overlay = opts.get(mask).is_some() && once[i];
        if opts.get(mask).is_some() && !once[i] {
            warn(
                &mut warnings,
                format!("{option}/{mask}"),
                "noOverlay",
                "只有单次动作使用节点或骨骼蒙版",
            );
        }
        if opts.get("interruptDistance").is_some() && opts["interrupt"] != "chase" {
            warn(
                &mut warnings,
                format!("{option}/interruptDistance"),
                "inactiveDistance",
                "仅在追赶打断模式中有效",
            );
        }
        if let Some(fields) = opts.as_object() {
            for key in fields.keys() {
                let valid = match key.as_str() {
                    "interrupt" => once[i] && (opts[key] != "chase" || mode == "follow"),
                    "layer" => overlay,
                    _ => true,
                };
                if !valid {
                    warn(
                        &mut warnings,
                        format!("{option}/{key}"),
                        "inactiveClipOption",
                        format!("「{name}」当前播放方式无法应用该选项"),
                    );
                }
            }
        }
        cursor(&opts["cursor"], &format!("{option}/cursor"), &mut warnings);
        if let Some(fields) = c.as_object() {
            for key in fields.keys() {
                let valid = match key.as_str() {
                    "holdAtMs" | "reenterMs" => once[i],
                    "loopFromMs" => loops[i] && c["clock"] != "wheel" && c["clock"] != "stride",
                    "holdButton" => once[i] && c.get("holdAtMs").is_some(),
                    "overlayMs" => overlay,
                    "wheelGain" | "wheelLimit" | "wheelBase" => c["clock"] == "wheel" && loops[i],
                    "entryYaw" => opts.get("layer").is_none(),
                    "exitShrink" | "blendMs" | "strideSync" => loops[i] || once[i] && !overlay,
                    "lockRadius" => {
                        mode == "follow"
                            && follow.is_object()
                            && once[i]
                            && opts.get("layer").is_none()
                    }
                    "clock" if c["clock"] == "stride" => {
                        loops[i] && (gait.is_object() || steps[i] && mode == "follow")
                    }
                    "clock" if c["clock"] == "step" || c["clock"] == "frame" => once[i],
                    "clock" => loops[i],
                    "springGain" => motion["springs"].as_array().is_some_and(|s| !s.is_empty()),
                    _ => true,
                };
                if !valid {
                    warn(
                        &mut warnings,
                        format!("{path}/{key}"),
                        "inactiveClipOption",
                        format!("「{name}」的播放方式或输入来源不支持此设置"),
                    );
                }
            }
        }
        let tr = &motion["transition"];
        let blend = c
            .get("blendMs")
            .or_else(|| tr.get("blendMs"))
            .and_then(V::as_f64)
            .unwrap_or(110f64.min(m.durations[i] * 0.5));
        let restart = c
            .get("blendMs")
            .or_else(|| tr.get("restartMs"))
            .and_then(V::as_f64)
            .unwrap_or(65f64.min(m.durations[i] * 0.5));
        let fade = c
            .get("overlayMs")
            .or_else(|| c.get("blendMs"))
            .or_else(|| tr.get("overlayMs"))
            .and_then(V::as_f64)
            .unwrap_or(100.);
        clip["bindings"] = json!(refs[i]);
        let clock = match c["clock"].as_str().unwrap_or("clip") {
            "stride" if loops[i] && (gait.is_object() || steps[i] && mode == "follow") => "stride",
            "wheel" | "time" if loops[i] => c["clock"].as_str().unwrap_or("clip"),
            "step" | "frame" if once[i] => c["clock"].as_str().unwrap(),
            _ => "clip",
        };
        clip["effective"] = json!({"baseBlendMs":blend,"restartMs":restart,"overlayMs":overlay.then_some(fade),
            "layer":opts["layer"].as_u64().unwrap_or(0),"bones":opts.get("bones"),"nodes":opts.get("nodes"),"sound":opts.get("sound"),
            "clock":clock,"springGain":c["springGain"].as_f64().unwrap_or(1.),
            "clockRequested":c.get("clock"),"once":once[i],"loop":loops[i],
            "onceClock":once[i].then_some(if matches!(clock,"step"|"frame"){clock}else{"clip"}),
            "loopClock":loops[i].then_some(if matches!(clock,"time"|"stride"|"wheel"){clock}else{"clip"}),
            "holdAtMs":once[i].then_some(&c["holdAtMs"]),
            "holdButton":(once[i]&&c.get("holdAtMs").is_some()).then_some(c["holdButton"].as_str().unwrap_or("trigger")),
            "reenterMs":once[i].then_some(c["reenterMs"].as_f64().unwrap_or(0.)),
            "loopFromMs":(loops[i]&&!matches!(clock,"stride"|"wheel")).then_some(c["loopFromMs"].as_f64().unwrap_or(0.)),
            "lockRadius":c.get("lockRadius"),"entryYaw":c.get("entryYaw"),
            "reflectX":c.get("reflectX"),"exitShrink":c.get("exitShrink"),"strideSync":c.get("strideSync"),
            "interrupt":once[i].then_some(opts["interrupt"].as_str().unwrap_or("never")),
            "interruptDistance":(opts["interrupt"]=="chase").then_some(opts["interruptDistance"].as_f64().unwrap_or(0.)),
            "cursor":cursor_value(opts.get("cursor").unwrap_or(&w["cursor"]))});
        if clock == "wheel" {
            clip["effective"]["wheel"] = json!({"base":c["wheelBase"].as_f64().unwrap_or(4.),
                "gain":c["wheelGain"].as_f64().unwrap_or(1.),"limit":c["wheelLimit"].as_f64().unwrap_or(16.)});
        }
        clip["overrides"] = json!({"motion":c,"clipOptions":opts});
        if opts.get("sound").is_some() {
            clip["effective"]["sound"] = with_defaults(
                json!({"overlap":false,"cooldownMs":0,"delayMs":0,"gain":if opts["sound"].get("file").is_some(){1.}else{0.4}}),
                &opts["sound"],
            );
        }
    }
    let mut shake = json!({"clock":"input","axis":"x","distance":14,"strokeMs":600,"count":5,"withinMs":1300,"cooldownMs":3000,"fastSpeed":1100,
        "blockedBy":effective["recognition"]["shake"]["blockedBy"]});
    if let Some(s) = w["recognition"]["shake"].as_object() {
        shake.as_object_mut().unwrap().extend(s.clone())
    }
    effective["recognition"]["shake"] = shake;
    effective["orbits"] = json!(p
        .program
        .trackers
        .iter()
        .map(|o| o.effective())
        .collect::<Vec<_>>());
    effective["rules"] = json!(expanded);
    effective["motion"]["gait"] = gait.clone();
    let context = json!({"menuScale":0.55,"menuResponse":0.,"fadeResponse":0.,"menuOpacity":0.28,"typingOpacity":0.12});
    effective["motion"]["context"] = with_defaults(context, &motion["context"]);
    let camera = any2cursor::render::View::new(1, 1);
    effective["motion"]["view"] = with_defaults(
        json!({"center":m.center.to_array(),"size":m.size,"tilt":camera.tilt.to_degrees()}),
        &motion["view"],
    );
    effective["motion"]["transition"] = with_defaults(
        json!({"blendMs":110,"restartMs":65,
        "overlayMs":100,"strideMs":effective["motion"]["strideMs"],"mixWalk":effective["motion"]["mixWalk"],
        "mixRun":effective["motion"]["mixRun"]}),
        &motion["transition"],
    );
    effective["cursor"] = cursor_value(&w["cursor"]);
    effective["prop"] = if let Some(prop) = w.get("prop") {
        with_defaults(
            json!({
                "launchX":[120,320],"launchY":[-120,120],"grabButton":"left","dismissButton":"right",
                "spinFactor":1,"dragGain":0.5,"maxSpeed":1200,"hitMargin":0,"hitSpeed":300,
                "hitLimit":800,"hitBias":0,"hitGain":0,"damping":2,"stopSpeed":2,"bounce":0.5
            }),
            prop,
        )
    } else {
        V::Null
    };
    effective["input"] = json!({"systemBusy":p.program.needs&BUSY!=0,"volume":p.program.needs&VOLUME!=0,
        "typing":p.program.needs&TYPING!=0,"drag":p.program.needs&(DRAG_START|DRAG|DRAG_END)!=0||w["recognition"]["dragMode"]=="always"});
    effective["units"] = json!({"position":"DIP","time":"ms","speed":"DIP/s","yaw":"degrees","turnRate":"rad/s",
        "length":"model size","radiusRatio":"radius","beforeMoveDistance":"DIP","beforeMoveRadiusRatio":"radius","volume":"0..1","wheel":effective["recognition"]["wheelUnits"]});
    effective["position"] = w["position"].clone();
    effective["reachableStates"] = json!(reachable);
    effective["subscriptions"] = json!(signal_names(p.program.needs));
    result["title"] = w["title"].clone();
    result["unbound"] = json!(unbound);
    result["effective"] = effective;
    result["manifest"] = w.clone();
    result["warnings"] = json!(warnings);
    Ok(result)
}
