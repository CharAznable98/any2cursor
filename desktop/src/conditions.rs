//! Data-only menus for the recursive rule editor. Paths are generated from
//! the schema locally. A change must pass Asset::edited before it is visible.
use crate::{manifest::EVENTS, rules::METRICS, Fields};
use serde_json::{json, Value};

pub const KINDS: [(&str, &str); 13] = [
    ("event", "事件"),
    ("metric", "数值比较"),
    ("pressed", "按住按键"),
    ("region", "角色区域"),
    ("orbit", "环绕手势"),
    ("state", "当前状态"),
    ("all", "同时满足"),
    ("any", "任一满足"),
    ("not", "条件取反"),
    ("hold", "持续满足"),
    ("count", "限时计数"),
    ("sequence", "依次触发"),
    ("script", "条件表达式"),
];
pub const ORBIT: [(&str, &str, f64); 7] = [
    ("degrees", "累计角度 °", 720.),
    ("withinMs", "时限 ms", 2400.),
    ("minRadius", "最小半径", 0.5),
    ("maxRadius", "最大半径", 2.),
    ("consistency", "方向一致性", 0.8),
    ("maxGapMs", "最大采样间隔 ms", 200.),
    ("rearmMs", "重新识别间隔 ms", 400.),
];
const MEASURES: [&str; 27] = [
    "指针速度 · DIP/s",
    "指针加速度 · DIP/s²",
    "指针方向 · °",
    "转向角度 · °",
    "指针距离 · DIP",
    "相对半径",
    "剩余追赶距离 · DIP",
    "追赶路程 · DIP",
    "角色速度 · DIP/s",
    "水平距离 · DIP",
    "垂直距离 · DIP",
    "指针 X · DIP",
    "指针 Y · DIP",
    "水平位移 · DIP",
    "垂直位移 · DIP",
    "水平速度 · DIP/s",
    "垂直速度 · DIP/s",
    "无操作时长 · ms",
    "指针静止 · ms",
    "连续移动 · ms",
    "连续追赶 · ms",
    "按住左键 · ms",
    "按住右键 · ms",
    "按住中键 · ms",
    "状态持续 · ms",
    "有向环绕角 · °",
    "滚轮纵向增量",
];
pub fn choices(key: &str) -> Vec<(&'static str, &'static str)> {
    match key {
        "event" => EVENTS
            .iter()
            .copied()
            .chain([
                ("motion", "每次移动采样"),
                ("chasing", "正在追赶"),
                ("freeChase", "松开按键追赶"),
                ("scroll", "每次滚动"),
                ("scrolling", "持续滚动"),
                ("gentleShake", "轻摇"),
                ("strongShake", "快速摇晃"),
            ])
            .collect(),
        "metric" => METRICS.into_iter().zip(MEASURES).collect(),
        "op" => vec![
            (">=", "大于等于"),
            (">", "大于"),
            ("<=", "小于等于"),
            ("<", "小于"),
            ("==", "等于"),
            ("!=", "不等于"),
        ],
        "pressed" => vec![("left", "左键"), ("right", "右键"), ("middle", "中键")],
        "shape" => vec![("rect", "矩形"), ("ellipse", "椭圆")],
        "direction" => vec![("either", "任意方向"), ("cw", "顺时针"), ("ccw", "逆时针")],
        "unit" => vec![("radius", "角色半径"), ("dip", "屏幕 DIP")],
        "wave" => vec![("sine", "正弦波"), ("triangle", "三角波")],
        _ => vec![],
    }
}
pub fn label<'a>(key: &str, value: &'a str) -> &'a str {
    choices(key)
        .into_iter()
        .find(|(k, _)| *k == value)
        .map_or(value, |(_, name)| name)
}
pub fn kind(node: &Value) -> (&'static str, &'static str) {
    KINDS
        .iter()
        .copied()
        .find(|(k, _)| node.get(*k).is_some())
        .unwrap_or(("", "条件"))
}
pub fn summary(node: &Value) -> String {
    let (k, title) = kind(node);
    let p = &node[k];
    match k {
        "event" => label(k, node.text(k)).to_string(),
        "metric" => format!(
            "{} {} {}",
            label(k, node.text(k)),
            node.text("op"),
            node["value"]
        ),
        "pressed" => format!("按住{}", label(k, node.text(k))),
        "region" => format!("{}区域", label("shape", p.text("shape"))),
        "state" => format!("状态 · {}", node.text(k)),
        "orbit" => format!(
            "{} ms 内环绕 {}°",
            p.num("withinMs", 2400.),
            p.num("degrees", 720.)
        ),
        "all" | "any" => format!("{title} · {} 项", node.items(k).len()),
        "hold" => format!("持续 {} ms", p["ms"]),
        "count" => format!("{} ms 内 {} 次", p["withinMs"], p["times"]),
        "sequence" => format!(
            "{} ms 内依次触发 {} 项",
            p["withinMs"],
            p.items("steps").len()
        ),
        _ => title.to_string(),
    }
}
pub fn parent(path: &str) -> Option<&str> {
    for suffix in ["/not", "/hold/when", "/count/when"] {
        if let Some(parent) = path.strip_suffix(suffix) {
            return Some(parent);
        }
    }
    let (path, idx) = path.rsplit_once('/')?;
    idx.parse::<usize>().ok()?;
    ["/all", "/any", "/sequence/steps"]
        .iter()
        .find_map(|suffix| path.strip_suffix(suffix))
}
pub fn wrap(node: &Value, k: &str) -> Value {
    if node.get(k).is_some() {
        return node.clone();
    }
    let children = match kind(node).0 {
        "any" => node.items("any").to_vec(),
        "all" => node.items("all").to_vec(),
        "sequence" => node["sequence"].items("steps").to_vec(),
        _ => vec![node.clone()],
    };
    match k {
        "event" => json!({"event":"move"}),
        "metric" => json!({"metric":"speed","op":">=","value":500}),
        "pressed" => json!({"pressed":"left"}),
        "region" => json!({"region":{"shape":"ellipse","x":0.5,"y":0.5,"width":0.8,"height":0.8}}),
        "orbit" => json!({"orbit":{"degrees":720,"withinMs":2400}}),
        "state" => json!({"state":"idle"}),
        "script" => json!({"script":"speed >= 500"}),
        "all" | "any" => json!({(k):children}),
        "not" => json!({"not":node}),
        "hold" => json!({"hold":{"ms":500,"when":node}}),
        "count" => json!({"count":{"times":2,"withinMs":800,"when":node}}),
        "sequence" => {
            let mut steps = children;
            if steps.len() < 2 {
                steps.push(json!({"event":"leftClick"}))
            }
            json!({"sequence":{"steps":steps,"withinMs":1500}})
        }
        _ => node.clone(),
    }
}
