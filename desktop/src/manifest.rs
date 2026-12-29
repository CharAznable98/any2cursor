//! The desktop and authoring tools validate against the same, local schema.
//! Only the keywords in spec/manifest.schema.json are supported. No URL resolution.
use crate::{Fields, Result};
use serde_json::{json, Value as V};
use std::{collections::HashSet, sync::OnceLock};

pub const MAX_MANIFEST: usize = 64 * 1024;
pub const MAX_MODEL: usize = 32 * 1024 * 1024;
pub const MAX_ZIP: usize = 33 * 1024 * 1024;
pub const EVENTS: [(&str, &str); 31] = [
    ("idle", "待机"),
    ("move", "移动"),
    ("stop", "停止移动"),
    ("inactive", "长时间静止"),
    ("wake", "恢复操作"),
    ("leftDown", "左键按下"),
    ("leftUp", "左键松开"),
    ("rightDown", "右键按下"),
    ("rightUp", "右键松开"),
    ("middleDown", "中键按下"),
    ("middleUp", "中键松开"),
    ("fastOrbit", "快速环绕"),
    ("leftClick", "左键单击"),
    ("leftDoubleClick", "左键双击"),
    ("leftLongPress", "左键长按"),
    ("dragStart", "开始拖动"),
    ("drag", "拖动中"),
    ("dragEnd", "结束拖动"),
    ("wheel", "通用滚轮"),
    ("wheelUp", "向上滚动"),
    ("wheelDown", "向下滚动"),
    ("rightClick", "右键单击"),
    ("rightDoubleClick", "右键双击"),
    ("rightLongPress", "右键长按"),
    ("middleClick", "中键单击"),
    ("middleDoubleClick", "中键双击"),
    ("middleLongPress", "中键长按"),
    ("systemBusy", "系统忙碌"),
    ("volumeChanged", "系统音量变化"),
    ("typing", "键盘活动"),
    ("animationEnd", "单次播放完成"),
];
/// Run before allocating a recursive deserializer. The string scan both bounds
/// nesting and catches duplicate keys (including Unicode escape aliases).
pub fn parse(data: &[u8], limit: usize, depth: usize) -> Result<V> {
    if data.len() > limit {
        return Err("JSON 文件超出大小限制".into());
    }
    let data = data.strip_prefix(&[239, 187, 191]).unwrap_or(data);
    let mut stack: Vec<HashSet<String>> = Vec::new();
    let mut i = 0;
    while i < data.len() {
        match data[i] {
            b'{' | b'[' => {
                if stack.len() >= depth {
                    return Err("JSON 结构过深".into());
                }
                stack.push(HashSet::new());
            }
            b'}' | b']' => {
                stack.pop();
            }
            b'"' => {
                let start = i;
                i += 1;
                while i < data.len() && data[i] != b'"' {
                    if data[i] == b'\\' {
                        i += 1;
                    }
                    i += 1;
                }
                let mut j = i + 1;
                while data.get(j).is_some_and(u8::is_ascii_whitespace) {
                    j += 1;
                }
                if data.get(j) == Some(&b':') {
                    let key = serde_json::from_slice::<String>(&data[start..=i])
                        .map_err(|e| e.to_string())?;
                    if stack.last_mut().is_some_and(|map| !map.insert(key)) {
                        return Err("JSON 含有重复字段".into());
                    }
                }
            }
            _ => {}
        }
        i += 1;
    }
    serde_json::from_slice(data)
        .map_err(|e| format!("JSON 格式错误 · 行 {} 列 {}", e.line(), e.column()))
}

fn schema() -> &'static V {
    static SPEC: OnceLock<V> = OnceLock::new();
    SPEC.get_or_init(|| {
        serde_json::from_str(include_str!("../../spec/manifest.schema.json"))
            .expect("built-in schema")
    })
}
fn check(s: &V, v: &V) -> bool {
    if let Some(r) = s["$ref"].as_str() {
        return check(&schema()["$defs"][r.trim_start_matches("#/$defs/")], v);
    }
    if let Some(b) = s.as_bool() {
        return b;
    }
    if let Some(c) = s.get("const") {
        if c != v {
            return false;
        }
    }
    if let Some(items) = s["enum"].as_array() {
        if !items.contains(v) {
            return false;
        }
    }
    if s.get("not").is_some_and(|n| check(n, v)) {
        return false;
    }
    if let Some(opts) = s["oneOf"].as_array() {
        if opts.iter().filter(|part| check(part, v)).take(2).count() != 1 {
            return false;
        }
    }
    if let Some(opts) = s["anyOf"].as_array() {
        if !opts.iter().any(|part| check(part, v)) {
            return false;
        }
    }
    let between =
        |x: f64, a: &str, b: &str| x >= s.num(a, f64::NEG_INFINITY) && x <= s.num(b, f64::INFINITY);
    match s.text("type") {
        "object" => {
            let Some(map) = v.as_object() else {
                return false;
            };
            if !between(map.len() as f64, "minProperties", "maxProperties")
                || s.items("required")
                    .iter()
                    .any(|x| !map.contains_key(x.as_str().unwrap()))
            {
                return false;
            }
            map.iter().all(|(key, value)| {
                if let Some(n) = s.get("propertyNames") {
                    if !check(n, &V::String(key.clone())) {
                        return false;
                    }
                }
                if let Some(dep) = s["dependentSchemas"].get(key) {
                    if !check(dep, v) {
                        return false;
                    }
                }
                let sub = s["properties"]
                    .get(key)
                    .or_else(|| s.get("additionalProperties"));
                sub.is_none_or(|p| check(p, value))
            })
        }
        "array" => v.as_array().is_some_and(|xs| {
            between(xs.len() as f64, "minItems", "maxItems")
                && xs.iter().enumerate().all(|(i, x)| {
                    (!s.flag("uniqueItems") || !xs[..i].contains(x)) && check(&s["items"], x)
                })
        }),
        "number" | "integer" => v.as_f64().is_some_and(|f| {
            f.is_finite()
                && (s["type"] != "integer" || f.fract() == 0.)
                && between(f, "minimum", "maximum")
        }),
        "boolean" => v.is_boolean(),
        "string" if !v.is_string() => false,
        "string" | "" => {
            if s.items("required")
                .iter()
                .any(|x| v.get(x.as_str().unwrap()).is_none())
            {
                return false;
            }
            if let Some(props) = s["properties"].as_object() {
                if props
                    .iter()
                    .any(|(k, p)| v.get(k).is_some_and(|x| !check(p, x)))
                {
                    return false;
                }
            }
            if let Some(text) = v.as_str() {
                if !between(text.chars().count() as f64, "minLength", "maxLength") {
                    return false;
                }
                match s.text("pattern") {
                    "" => true,
                    "^\\s*$" => text.trim().is_empty(),
                    "^[a-z][a-z0-9.-]*$" => {
                        text.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
                            && text.bytes().all(|b| {
                                b.is_ascii_lowercase()
                                    || b.is_ascii_digit()
                                    || b == b'.'
                                    || b == b'-'
                            })
                    }
                    "^[^\\u0000-\\u001f\\u007f]+$" => {
                        !text.is_empty() && !text.chars().any(|c| c < ' ' || c == '\x7f')
                    }
                    _ => false,
                }
            } else {
                true
            }
        }
        _ => false,
    }
}

/// Locate invalid values without replacing the schema with a second parser.
/// When branches share keys, prefer the discriminator or the most fields in
/// common. Escape names so the result works with JSON Pointer verbatim.
pub fn pointer(s: &str) -> String {
    s.replace('~', "~0").replace('/', "~1")
}
fn bad_path(s: &V, v: &V, path: String) -> String {
    if let Some(name) = s["$ref"].as_str() {
        return bad_path(
            &schema()["$defs"][name.trim_start_matches("#/$defs/")],
            v,
            path,
        );
    }
    if let Some(opts) = s["oneOf"].as_array() {
        let score = |q: &&V| {
            q["properties"].as_object().map_or(0, |m| {
                m.iter()
                    .map(|(k, sub)| {
                        let Some(value) = v.get(k) else { return 0 };
                        if sub.get("const") == Some(value) {
                            1000
                        } else {
                            1
                        }
                    })
                    .sum::<u32>()
            })
        };
        if let Some(q) = opts.iter().max_by_key(score) {
            if score(&q) > 0 {
                return bad_path(q, v, path);
            }
        }
        if let Some((key, _)) = v.as_object().and_then(|m| m.iter().next()) {
            return format!("{path}/{}", pointer(key));
        }
    }
    for k in s.items("required").iter().filter_map(V::as_str) {
        if v.get(k).is_none() {
            return format!("{path}/{}", pointer(k));
        }
    }
    if let Some(fields) = v.as_object() {
        for (key, value) in fields {
            let next = format!("{path}/{}", pointer(key));
            if s.get("propertyNames")
                .is_some_and(|p| !check(p, &V::String(key.clone())))
            {
                return next;
            }
            if let Some(sub) = s["properties"]
                .get(key)
                .or_else(|| s.get("additionalProperties"))
            {
                if !check(sub, value) {
                    return bad_path(sub, value, next);
                }
            }
            if s["dependentSchemas"].get(key).is_some_and(|p| !check(p, v)) {
                return next;
            }
        }
    }
    if let (Some(items), Some(sub)) = (v.as_array(), s.get("items")) {
        for (i, item) in items.iter().enumerate() {
            if !check(sub, item) {
                return bad_path(sub, item, format!("{path}/{i}"));
            }
            if s.flag("uniqueItems") && items[..i].contains(item) {
                return format!("{path}/{i}");
            }
        }
    }
    path
}

fn budget(v: &V, depth: usize, n: &mut usize) -> bool {
    if !v.is_array() && !v.is_object() {
        return true;
    }
    *n += 1;
    depth <= 24
        && *n <= 768
        && match v {
            V::Array(a) => a.iter().all(|x| budget(x, depth + 1, n)),
            V::Object(m) => m.values().all(|x| budget(x, depth + 1, n)),
            _ => true,
        }
}
pub fn decode(bytes: &[u8]) -> Result<V> {
    let mut w = parse(bytes, MAX_MANIFEST, 32)?;
    if let Some(spec) = w.as_object_mut().and_then(|o| o.remove("spec")) {
        let ver = spec.as_str().unwrap_or("");
        if !matches!(ver, "a2c/0.2" | "a2c/0.3" | "a2c/0.4")
            || [
                "rules",
                "recognition",
                "initialState",
                "clipOptions",
                "motion",
                "eventOptions",
                "prop",
            ]
            .iter()
            .any(|k| w.get(*k).is_some())
        {
            return Err("无法识别旧清单".into());
        }
        if ver == "a2c/0.2"
            && w["events"].as_object().is_some_and(|m| {
                m.keys().any(|k| {
                    !matches!(
                        k.as_str(),
                        "idle"
                            | "move"
                            | "stop"
                            | "leftDown"
                            | "rightDown"
                            | "wheel"
                            | "inactive"
                            | "wake"
                    )
                })
            })
        {
            return Err("旧清单包含未知事件".into());
        }
        if w["events"].get("fastOrbit").is_some() {
            if ver != "a2c/0.4" {
                return Err("此旧版清单不支持环绕".into());
            }
            w["recognition"] = json!({"orbit":{"degrees":360,"withinMs":1200}});
        }
    }
    Ok(w)
}
pub fn encode(w: &V) -> Result<Vec<u8>> {
    let pretty = serde_json::to_vec_pretty(w).map_err(|e| e.to_string())?;
    if pretty.len() <= MAX_MANIFEST {
        return Ok(pretty);
    }
    let body = serde_json::to_vec(w).map_err(|e| e.to_string())?;
    if body.len() > MAX_MANIFEST {
        return Err("清单最大为 64 KiB".into());
    }
    Ok(body)
}
pub fn validate(w: &V, names: &[String]) -> Result<()> {
    let mut n = 0;
    if !w.items("rules").iter().all(|rule| budget(rule, 0, &mut n)) {
        return Err("规则结构过深或过多".into());
    }
    if !check(schema(), w) {
        let path = bad_path(schema(), w, String::new());
        if path == "/events/idle" {
            return Err("请在 manifest.json 的 /events/idle 中指定待机动画".into());
        }
        return Err(format!("请检查 manifest.json 中的 {path} 字段"));
    }
    crate::prop::validate(&w["prop"])?;
    let clip = |name: &str| {
        if names.iter().any(|n| n == name) {
            Ok(())
        } else {
            Err(format!("模型没有动画「{name}」"))
        }
    };
    for key in ["clipLabels", "clipOptions"] {
        if let Some(m) = w[key].as_object() {
            for name in m.keys() {
                clip(name).map_err(|e| format!("/{key}/{} · {e}", pointer(name)))?;
            }
        }
    }
    for (event, name) in w["events"].as_object().unwrap() {
        clip(name.as_str().unwrap()).map_err(|e| format!("/events/{event} · {e}"))?;
    }
    if let Some(options) = w["eventOptions"].as_object() {
        for (event, option) in options {
            if w["events"].get(event).is_none() {
                return Err(format!("/eventOptions/{event} · 没有对应的事件绑定"));
            }
            if event == "idle"
                && (option.get("setState").is_some() || option.get("cooldownMs").is_some())
            {
                return Err("默认待机不能触发状态切换或设置冷却".into());
            }
        }
    }
    if let Some(options) = w["clipOptions"].as_object() {
        for (name, option) in options {
            if option.get("bones").is_some() && option.get("nodes").is_some() {
                return Err(format!("/clipOptions/{name} · bones 和 nodes 只能选一个"));
            }
            if option.get("layer").is_some()
                && option.get("bones").is_none()
                && option.get("nodes").is_none()
            {
                return Err(format!(
                    "/clipOptions/{name}/layer · 独立动画层需要指定节点或骨骼分支"
                ));
            }
        }
    }
    let motion = &w["motion"];
    if let Some(clips) = motion["clips"].as_object() {
        for (name, options) in clips {
            clip(name).map_err(|e| format!("/motion/clips/{} · {e}", pointer(name)))?;
            if options.get("strideSync").is_some() && motion.get("gait").is_none() {
                return Err("局部步伐同步需要设置共享步态".into());
            }
        }
    }
    for (i, driver) in motion.items("drivers").iter().enumerate() {
        if driver.get("threshold").is_some() && driver["source"] != "side" {
            return Err(format!(
                "/motion/drivers/{i}/threshold 只适用于 side 朝向信号"
            ));
        }
    }
    for entry in motion
        .items("drivers")
        .iter()
        .chain(motion.items("springs"))
    {
        for name in entry.items("clips") {
            clip(name.as_str().unwrap())?;
        }
    }
    if let Some(g) = motion.get("gait") {
        if !w.items("rules").iter().any(|r| {
            r["id"] == g["rule"] && r["enabled"] != false && r["stride"]["walk"].is_object()
        }) || g.num("minHz", 0.) > g.num("maxHz", 0.)
            || g.num("runMinHz", 0.) > g.num("runMaxHz", 0.)
        {
            return Err("步态需要启用的走跑规则，且最小步频不能超过最大步频".into());
        }
    }
    for (i, r) in w.items("rules").iter().enumerate() {
        for k in ["cancelClips", "choices"] {
            for name in r.items(k) {
                clip(name.as_str().unwrap()).map_err(|e| format!("/rules/{i}/{k} · {e}"))?;
                if k == "choices"
                    && (r["clip"] == *name
                        || r.get("clip").is_none()
                        || r.get("stride").is_some()
                        || w["clipOptions"][r.text("clip")]["layer"]
                            != w["clipOptions"][name.as_str().unwrap()]["layer"])
                {
                    return Err(format!(
                        "/rules/{i}/choices · 随机候选需与主动画不同、同层且不能与步幅组合"
                    ));
                }
            }
        }
        if let Some(stride) = r.get("stride") {
            if (stride.get("minRate").is_none() || stride.get("maxRate").is_none())
                && (motion["gait"]["rule"] != r["id"] || motion["gait"].flag("useRateLimits"))
            {
                return Err(format!(
                    "/rules/{i}/stride · 非共享步态或已启用倍率时需要 minRate 和 maxRate"
                ));
            }
        }
        if let Some(name) = r["clip"].as_str() {
            clip(name).map_err(|e| format!("/rules/{i}/clip · {e}"))?;
        }
        let walk = &r["stride"]["walk"];
        if let Some(name) = walk["clip"].as_str() {
            clip(name).map_err(|e| format!("/rules/{i}/stride/walk/clip · {e}"))?;
            if r["clip"] == name || walk.num("walkAt", 0.) >= walk.num("runAt", 0.) {
                return Err("走跑片段需不同，退回走路的速度应小于起跑速度".into());
            }
        }
    }
    Ok(())
}
pub fn label<'a>(work: &'a V, clip: &'a str) -> &'a str {
    work["clipLabels"][clip].as_str().unwrap_or(clip)
}
