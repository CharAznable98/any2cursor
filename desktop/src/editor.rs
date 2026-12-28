//! All editor operations produce ordinary protocol fields. Neither templates
//! nor the live preview can overwrite a stored work until explicitly applied.
use crate::{
    library::Asset,
    manifest,
    player::{Player, Pose, Position, Track},
    preview::{Picture, Scene},
    render::View,
    rules::MOTION,
    Fields, Result,
};
use glam::DVec2 as Pt;
use serde_json::{json, Value as V};

#[derive(Clone, Debug, PartialEq)]
pub enum Field {
    Root(&'static str),
    Position(&'static str),
    Event(usize),
    Label(usize),
    Option(usize, &'static str),
    Recognition(&'static str),
    Orbit(&'static str),
    Motion(&'static str),
    Rule(usize, &'static str),
    At(String),
    EntireRule(usize),
    Manifest,
}
impl Field {
    pub fn get<'a>(&self, a: &'a Asset) -> &'a V {
        let w = &a.work;
        match *self {
            Self::Root(k) => &w[k],
            Self::Position(k) => &w["position"][k],
            Self::Event(i) => &w["events"][manifest::EVENTS[i].0],
            Self::Label(i) => &w["clipLabels"][&a.model.names[i]],
            Self::Option(i, k) => &w["clipOptions"][&a.model.names[i]][k],
            Self::Recognition(k) => &w["recognition"][k],
            Self::Orbit(k) => &w["recognition"]["orbit"][k],
            Self::Motion(k) => &w["motion"][k],
            Self::Rule(i, k) => &w["rules"][i][k],
            Self::EntireRule(i) => &w["rules"][i],
            Self::At(ref path) => w.pointer(path).unwrap_or(&V::Null),
            Self::Manifest => w,
        }
    }
    pub fn put(&self, a: &Asset, v: V) -> Result<V> {
        let mut w = a.work.clone();
        let (parent, key) = match *self {
            Self::Root(k) => (&mut w, k),
            Self::Position(k) => (&mut w["position"], k),
            Self::Event(i) => (&mut w["events"], manifest::EVENTS[i].0),
            Self::Label(i) => (&mut w["clipLabels"], a.model.names[i].as_str()),
            Self::Option(i, k) => (&mut w["clipOptions"][&a.model.names[i]], k),
            Self::Recognition(k) => (&mut w["recognition"], k),
            Self::Orbit(k) => (&mut w["recognition"]["orbit"], k),
            Self::Motion(k) => (&mut w["motion"], k),
            Self::Rule(i, k) => (w["rules"].get_mut(i).ok_or("找不到规则")?, k),
            Self::At(ref path) => {
                // Generated JSON pointers select an object field or a whole
                // existing subtree. Only optional object keys may be removed.
                if !v.is_null() {
                    if let Some(slot) = w.pointer_mut(path) {
                        *slot = v;
                        return Ok(w);
                    }
                }
                let (parent, key) = path.rsplit_once('/').ok_or("无效的设置")?;
                let map = w
                    .pointer_mut(parent)
                    .and_then(V::as_object_mut)
                    .ok_or("找不到设置")?;
                if v.is_null() {
                    map.remove(key);
                } else {
                    map.insert(key.to_owned(), v);
                }
                return Ok(w);
            }
            Self::EntireRule(i) => {
                let rules = w["rules"].as_array_mut().ok_or("找不到规则")?;
                if i >= rules.len() {
                    return Err("找不到规则".into());
                }
                if v.is_null() {
                    rules.remove(i);
                    if rules.is_empty() {
                        w.as_object_mut().unwrap().remove("rules");
                    }
                } else {
                    rules[i] = v
                }
                return Ok(w);
            }
            Self::Manifest => return Ok(v),
        };
        if v.is_null() {
            if let Some(map) = parent.as_object_mut() {
                map.remove(key);
            }
        } else {
            parent[key] = v
        }
        if let Some(options) = w["clipOptions"].as_object_mut() {
            options.retain(|_, o| o.as_object().is_some_and(|r| !r.is_empty()))
        }
        for k in ["clipLabels", "clipOptions", "recognition", "motion"] {
            if w[k].as_object().is_none_or(|m| m.is_empty()) {
                w.as_object_mut().unwrap().remove(k);
            }
        }
        Ok(w)
    }
}

pub fn movement(mode: &str) -> V {
    match mode {
        "attach" => json!({"mode":"attach"}),
        "fixed" => json!({"mode":"fixed","x":0.5,"y":0.5}),
        _ => json!({"mode":"follow","speed":480,"distance":80}),
    }
}
pub const QUICK: [&str; 5] = ["跑步", "走路", "轻触角色", "中键招手", "空闲小动作"];
#[derive(Default)]
pub struct Quick {
    pub choices: [Option<usize>; 5],
    pub wait: u32,
}
impl Quick {
    pub fn new() -> Self {
        Self {
            wait: 4000,
            ..Self::default()
        }
    }
    pub fn build(&self, a: &Asset) -> Result<V> {
        let [run, walk, touch, wave, rest] =
            self.choices.map(|i| i.map(|j| a.model.names[j].as_str()));
        if self.choices.iter().all(Option::is_none) {
            return Err("请至少选择一个动作。".into());
        }
        if walk.is_some() && run.is_none() {
            return Err("请为走跑切换再选一段跑步动画。".into());
        }
        if run.is_some() && a.work["position"]["mode"] != "follow" {
            return Err("请先切换到跟随模式。".into());
        }
        if run.is_some() && run == walk {
            return Err("走路和跑步需要两个不同的片段。".into());
        }
        let mut w = a.work.clone();
        let mut list = w.items("rules").to_vec();
        if let Some(clip) = run {
            let mut stride = json!({"length":1.75,"minRate":0.25,"maxRate":2.25});
            if let Some(c) = walk {
                stride["walk"] = json!({"clip":c,"length":0.92,"runAt":1.85,"walkAt":1.35});
            }
            list.push(json!({"id":"跟随脚步","when":{"all":[{"event":"chasing"},{"metric":"chaseTravel","op":">=","value":2}]},"clip":clip,"play":"loop","priority":4,"facing":"pointer","stride":stride}));
        }
        if let Some(clip) = touch {
            list.push(json!({"id":"轻触角色","when":{"all":[{"event":"leftClick"},{"region":{"shape":"ellipse","x":0.5,"y":0.5,"width":0.8,"height":1}}]},"clip":clip,"priority":40,"holdPosition":true}));
            if w["clipOptions"][clip]["interrupt"].is_null() {
                w["clipOptions"][clip]["interrupt"] = json!("chase")
            }
        }
        if let Some(clip) = wave {
            w["events"]["middleDown"] = json!(clip)
        }
        if let Some(clip) = rest {
            if self.wait as f64 >= w["recognition"].num("inactiveAfterMs", 6500.) {
                return Err("空闲小动作需要早于长时间静止。".into());
            }
            list.push(json!({"id":"空闲小动作","when":{"all":[{"event":"idle"},{"metric":"idleMs","op":">=","value":self.wait},{"not":{"pressed":"left"}},{"not":{"pressed":"right"}},{"not":{"pressed":"middle"}}]},"clip":clip,"priority":11}));
            if w["clipOptions"][clip]["interrupt"].is_null() {
                w["clipOptions"][clip]["interrupt"] = json!("input")
            }
        }
        if !list.is_empty() {
            w["rules"] = V::Array(list);
        }
        Ok(w)
    }
}
pub fn template(w: &V, kind: usize) -> V {
    let when = match kind {
        1 => {
            json!({"all":[{"event":"leftClick"},{"region":{"shape":"ellipse","x":0.5,"y":0.4,"width":0.8,"height":0.6}}]})
        }
        2 => {
            json!({"orbit":{"degrees":720,"withinMs":2400,"minRadius":0.5,"maxRadius":2,"direction":"either"}})
        }
        3 => json!({"all":[{"event":"motion"},{"metric":"speed","op":">=","value":900}]}),
        4 => json!({"hold":{"when":{"pressed":"left"},"ms":600}}),
        5 => json!({"all":[{"event":"idle"},{"metric":"idleMs","op":">=","value":3000}]}),
        6 => json!({"event":"chasing"}),
        _ => json!({"event":"middleDown"}),
    };
    let label = [
        "自定义事件",
        "点按区域",
        "快速环绕",
        "快速移动",
        "按住左键",
        "空闲动作",
        "跟随脚步",
    ][kind];
    let mut name = label.to_owned();
    let mut n = 2;
    while w.items("rules").iter().any(|r| r["id"] == name) {
        name = format!("{label} {n}");
        n += 1;
    }
    let mut rule = json!({"id":name,"when":when,"clip":w["events"]["idle"],"priority":50});
    if kind == 6 {
        rule["play"] = json!("loop");
        rule["facing"] = json!("pointer");
        rule["stride"] = json!({"length":1.75,"minRate":0.25,"maxRate":2.25});
        rule["priority"] = json!(4);
    }
    rule
}

/// Match the first region of the selected condition. Selecting a child in
/// an "any" group narrows the edit to that branch, including nested negations.
pub fn first_region(when: &V) -> Option<&V> {
    if let Some(r) = when.get("region") {
        return Some(r);
    }
    match when {
        V::Array(a) => a.iter().find_map(first_region),
        V::Object(o) => o.values().find_map(first_region),
        _ => None,
    }
}

/// Replace the first region in a compound condition without discarding its
/// sibling tests. Only add a conjunct if no existing region can be edited.
pub fn draw_region(when: &V, start: Pt, end: Pt, ellipse: bool) -> Result<V> {
    let mut next = when.clone();
    let mut d = (end - start).abs();
    let mut mid = (start + end) * 0.5;
    let moving = d.max_element() < 0.015;
    if moving {
        let old = first_region(when).ok_or("请拖动鼠标框选一个区域。")?;
        d = Pt::new(old.num("width", 0.), old.num("height", 0.));
        mid = end;
    }
    if !d.is_finite()
        || !mid.is_finite()
        || d.min_element() < if moving { 0.001 } else { 0.01 }
        || d.max_element() > 2.
        || mid.min_element() < 0.
        || mid.max_element() > 1.
    {
        return Err("请在角色身上拖出一个范围。".into());
    }
    let n = |v: f64| (v * 1000.).round() / 1000.;
    let region = json!({"shape":if ellipse{"ellipse"}else{"rect"},"x":n(mid.x),"y":n(mid.y),"width":n(d.x),"height":n(d.y)});
    fn update(v: &mut V, r: &V) -> bool {
        if v.get("region").is_some() {
            v["region"] = r.clone();
            return true;
        }
        match v {
            V::Array(a) => a.iter_mut().any(|c| update(c, r)),
            V::Object(o) => o.values_mut().any(|c| update(c, r)),
            _ => false,
        }
    }
    if !update(&mut next, &region) {
        next = json!({"all":[when,{"region":region}]});
    }
    Ok(next)
}

pub struct Preview {
    pub player: Player,
    pub turn: f64,
    pub(crate) scene: std::sync::Arc<Scene>,
    pub picture: Picture,
    pub area: Pt,
    pub manual: Option<Track>,
    pub pose: Pose,
    pub size: f64,
    pub audio: Option<Vec<u8>>,
    previous: Option<(usize, f64)>,
    pub painting: bool,
}
impl Preview {
    pub fn new(asset: &Asset, at: f64, area: Pt) -> Result<Self> {
        let size = (area.y * 0.72).min(area.x * 0.70).clamp(70., 210.);
        let pos = Position::from_work(&asset.work);
        let start = if matches!(pos, Position::Fixed(_)) {
            pos.initial(area, area / 2., size)
        } else {
            area / 2.
        };
        let mut player = Player::new(
            &asset.work,
            &asset.model.names,
            &asset.model.durations,
            size,
            start,
            at,
        )?;
        let pose = player.frame(at);
        Ok(Self {
            turn: 0.,
            scene: Scene::new(asset),
            picture: Picture::default(),
            player,
            area,
            manual: None,
            pose,
            size,
            audio: None,
            previous: None,
            painting: false,
        })
    }
    pub fn play(&mut self, clip: usize, now: f64) {
        self.manual = Some(Track::manual(clip, now, false));
        self.previous = None;
    }
    pub fn reset_pose(&mut self) {
        self.scene = std::sync::Arc::new((*self.scene).clone());
    }
    pub fn input(&mut self, kind: u64, now: f64, p: Pt, buttons: u8, dy: f64) {
        if self.painting {
            return;
        }
        if self.manual.take().is_some() {
            self.reset_pose();
        }
        self.player.input(kind, now, p, buttons, dy, true)
    }
    pub fn center(&self) -> Pt {
        if self.manual.is_some() || self.painting {
            self.area / 2.
        } else {
            self.player.center
        }
    }
    pub fn frame(&mut self, a: &Asset, now: f64, volume: u8, interactive: bool) -> View {
        if self.painting {
            self.pose = Pose {
                base: Track::manual(
                    self.player.program.rules[self.player.program.idle]
                        .clip
                        .unwrap(),
                    now,
                    true,
                ),
                overlay: None,
                yaw: 0.,
                ..Pose::default()
            }
        } else if let Some(mut track) = self.manual {
            track.elapsed = now - track.started;
            if track.elapsed < a.model.durations[track.clip] {
                self.pose = Pose {
                    base: track,
                    overlay: None,
                    yaw: 0.,
                    ..Pose::default()
                };
            } else {
                self.manual = None;
                self.player.reset(now, false);
                self.player.center = self.area / 2.;
                self.pose = self.player.frame(now);
            }
        } else {
            self.pose = self.player.frame(now);
        }
        self.pose.motion.view = a.rig.camera;
        if !interactive {
            self.pose.yaw = self.turn;
        }
        let top = self.pose.top();
        if !self.painting && self.previous != Some((top.clip, top.started)) {
            self.previous = Some((top.clip, top.started));
            if volume > 0 && (interactive || self.manual.is_some()) {
                self.audio = Some(crate::audio::chime(
                    &a.work["clipOptions"][&a.model.names[top.clip]]["sound"],
                    volume,
                    now - top.started,
                ));
            }
        }
        let mut view = View::new(self.area.x as u32, self.area.y as u32);
        let center = if interactive {
            self.center()
        } else {
            self.area / 2.
        };
        view.offset = (center - self.area / 2.).as_vec2();
        view.extent = (self.area.y / self.size) as f32;
        view
    }
    pub fn restart(&mut self, now: f64) {
        self.turn = 0.;
        self.manual = None;
        self.painting = false;
        self.player.reset(now, false);
        self.player.center = self.area / 2.;
        self.reset_pose();
        self.previous = None;
        self.audio = None;
    }
    pub fn leave(&mut self, now: f64) {
        if !self.painting && self.manual.is_none() {
            self.player
                .input(MOTION, now, self.player.center, 0, 0., true)
        }
    }
}
