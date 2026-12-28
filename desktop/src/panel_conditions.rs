//! The rule editor visits one level of a condition at a time. Drawing a hit
//! region while viewing a child changes only that child's coordinates.
use super::*;
use crate::conditions::{self as cond, ORBIT};

pub(super) fn back(app: &App, i: usize) -> A {
    cond::parent(&app.branch).map_or(A::Page(Page::Rule(i)), |parent| {
        A::Visit(i, parent.to_owned())
    })
}
fn field(path: &str) -> T {
    T::Work(K::At(path.to_owned()))
}
fn replace(path: &str, value: V) -> A {
    A::Set(field(path), value)
}

impl Panel {
    fn measure(&mut self, area: Rect, path: &str, title: &str, value: impl Into<String>) {
        self.select(
            area,
            title,
            value,
            A::Edit(field(path), title.to_owned(), F::Number),
        )
    }
    fn choice(&mut self, area: Rect, path: &str, title: &str, value: &str) {
        let key = path.rsplit('/').next().unwrap_or_default();
        self.select(area, title, cond::label(key, value), A::Choose(field(path)))
    }
    pub(super) fn condition(&mut self, app: &App, asset: &Asset, i: usize, area: Rect) -> i32 {
        let Rect { x, mut y, w, .. } = area;
        let path = app.branch.as_str();
        let Some(node) = asset.work.pointer(path) else {
            return y;
        };
        let (kind, title) = cond::kind(node);
        let obj = &node[kind];
        let row = |y| rect(x, y, w, 41);
        let location = |key: &str| format!("{path}/{key}");
        self.select(row(y), "条件类型", title, A::ConditionType);
        y += 48;
        match kind {
            "event" | "pressed" => {
                self.choice(
                    row(y),
                    &location(kind),
                    if kind == "event" {
                        "触发事件"
                    } else {
                        "按键"
                    },
                    node.text(kind),
                );
                y += 46;
            }
            "metric" => {
                for (k, name) in [("metric", "判断数值"), ("op", "比较方式")] {
                    self.choice(row(y), &location(k), name, node.text(k));
                    y += 46;
                }
                self.measure(
                    row(y),
                    &location("value"),
                    "阈值",
                    node["value"].to_string(),
                );
                y += 46;
            }
            "state" | "script" => {
                let (title, format) = if kind == "state" {
                    ("状态名称", F::Text)
                } else {
                    ("条件表达式", F::Code)
                };
                self.select(
                    row(y),
                    title,
                    node.text(kind),
                    A::Edit(field(&location(kind)), title.into(), format),
                );
                y += 46;
                if kind == "script" {
                    self.text(
                        row(y),
                        "示例　speed > 500 && !pressed('left')",
                        14,
                        MUTED,
                        0,
                    );
                    y += 42;
                }
            }
            "orbit" => {
                for (k, title, default) in [
                    ("direction", "环绕方向", "either"),
                    ("unit", "半径单位", "radius"),
                ] {
                    self.choice(
                        row(y),
                        &location(&format!("orbit/{k}")),
                        title,
                        or(obj.text(k), default),
                    );
                    y += 46;
                }
                for (k, title, default) in ORBIT {
                    self.measure(
                        row(y),
                        &location(&format!("orbit/{k}")),
                        title,
                        obj.num(k, default).to_string(),
                    );
                    y += 46;
                }
            }
            "region" => {
                let bw = (w - 8) / 2;
                self.btn(rect(x, y, bw, 38), "画椭圆区域", A::Paint(true), 0);
                self.btn(
                    rect(x + bw + 8, y, bw, 38),
                    "画矩形区域",
                    A::Paint(false),
                    0,
                );
                y += 48;
                self.choice(row(y), &location("region/shape"), "形状", obj.text("shape"));
                y += 46;
                for (k, title) in [
                    ("x", "中心 X"),
                    ("y", "中心 Y"),
                    ("width", "宽度"),
                    ("height", "高度"),
                ] {
                    self.measure(
                        row(y),
                        &location(&format!("region/{k}")),
                        title,
                        obj[k].to_string(),
                    );
                    y += 46;
                }
            }
            "hold" | "count" | "not" => {
                if kind == "hold" {
                    self.measure(
                        row(y),
                        &location("hold/ms"),
                        "持续时间 ms",
                        obj["ms"].to_string(),
                    );
                    y += 46;
                }
                if kind == "count" {
                    self.measure(
                        row(y),
                        &location("count/times"),
                        "触发次数",
                        obj["times"].to_string(),
                    );
                    y += 46;
                    self.measure(
                        row(y),
                        &location("count/withinMs"),
                        "时限 ms",
                        obj["withinMs"].to_string(),
                    );
                    y += 46;
                }
                let child = if kind == "not" {
                    location("not")
                } else {
                    location(&format!("{kind}/when"))
                };
                if let Some(c) = asset.work.pointer(&child) {
                    self.select(row(y), "编辑子条件", cond::summary(c), A::Visit(i, child));
                    y += 46;
                    self.btn(row(y), "只保留子条件", replace(path, c.clone()), 0);
                    y += 46;
                }
            }
            "all" | "any" | "sequence" => {
                let ordered = kind == "sequence";
                let (key, list) = if ordered {
                    self.measure(
                        row(y),
                        &location("sequence/withinMs"),
                        "时限 ms",
                        obj["withinMs"].to_string(),
                    );
                    y += 47;
                    ("sequence/steps", obj.items("steps"))
                } else {
                    (kind, node.items(kind))
                };
                let collection = location(key);
                for (index, c) in list.iter().enumerate() {
                    // Only visible rows have actions, even for deeply nested documents.
                    if row(y).meets(self.body) {
                        let title = format!("{}   {}", index + 1, cond::summary(c));
                        self.btn(
                            rect(x, y, w - 156, 39),
                            title,
                            A::Visit(i, format!("{collection}/{index}")),
                            0,
                        );
                        if index > 0 {
                            let mut moved = list.to_vec();
                            moved.swap(index, index - 1);
                            self.btn(
                                rect(x + w - 149, y, 62, 39),
                                "上移",
                                replace(&collection, V::Array(moved)),
                                2,
                            );
                        }
                        if list.len() > 1 {
                            let mut remaining = list.to_vec();
                            remaining.remove(index);
                            let remove = if remaining.len() == 1 && ordered {
                                replace(path, remaining.remove(0))
                            } else {
                                replace(&collection, V::Array(remaining))
                            };
                            self.btn(rect(x + w - 80, y, 80, 39), "移除", remove, 3);
                        } else {
                            self.btn(
                                rect(x + w - 80, y, 80, 39),
                                "展开",
                                replace(path, c.clone()),
                                2,
                            );
                        }
                    }
                    y += 46;
                }
                let mut added = list.to_vec();
                added.push(json!({"metric":"speed","op":">=","value":0}));
                self.btn(
                    row(y),
                    if ordered {
                        "添加下一步"
                    } else {
                        "添加子条件"
                    },
                    replace(&collection, V::Array(added)),
                    2,
                );
                y += 50;
            }
            _ => (),
        }
        self.btn(
            row(y),
            "查看或编辑这段条件的 JSON",
            A::Edit(field(path), "触发条件 · JSON".into(), F::Json),
            4,
        );
        y + 48
    }

    pub(super) fn sound_controls(&mut self, index: usize, name: &str, o: &V, area: Rect) -> i32 {
        let Rect { x, mut y, w, .. } = area;
        let row = |y| rect(x, y, w, 41);
        let sound = &o["sound"];
        let active = sound.is_object();
        let option = T::Work(K::Option(index, "sound"));
        self.toggle(
            row(y),
            "动作提示音",
            active,
            A::Set(
                option.clone(),
                if active {
                    V::Null
                } else {
                    json!({"notes":[587,784,880],"noteMs":90,"gain":0.4})
                },
            ),
        );
        y += 46;
        if active {
            // Clip names are arbitrary JSON keys. Escape both path delimiters.
            let name = name.replace('~', "~0").replace('/', "~1");
            let path = |k: &str| format!("/clipOptions/{name}/sound/{k}");
            let desc = sound
                .items("notes")
                .iter()
                .map(V::to_string)
                .collect::<Vec<_>>()
                .join(", ");
            self.select(
                row(y),
                "音高 Hz",
                desc,
                A::Edit(
                    field(&path("notes")),
                    "音高 Hz，使用逗号分隔".into(),
                    F::Notes,
                ),
            );
            y += 46;
            self.choice(
                row(y),
                &path("wave"),
                "波形",
                or(sound.text("wave"), "sine"),
            );
            y += 46;
            for (k, title, default) in [
                ("noteMs", "每音时长 ms", 90.),
                ("delayMs", "延时 ms", 0.),
                ("gain", "增益", 0.4),
            ] {
                self.measure(row(y), &path(k), title, sound.num(k, default).to_string());
                y += 46;
            }
            self.btn(
                row(y),
                "编辑音效 JSON",
                A::Edit(option, "音效 · JSON，留空关闭".into(), F::Json),
                4,
            );
            y += 46;
        }
        y
    }
    pub(super) fn stride_controls(&mut self, i: usize, node: &V, asset: &Asset, area: Rect) -> i32 {
        let Rect { x, mut y, w, .. } = area;
        let row = |y| rect(x, y, w, 41);
        let stride = &node["stride"];
        let active = stride.is_object();
        let path = |key: &str| format!("/rules/{i}/stride/{key}");
        if node["play"] != "loop" || node["clip"].is_null() {
            return y;
        }
        let setup = json!({"length":1.5,"minRate":0.3,"maxRate":2.});
        self.toggle(
            row(y),
            "按移动距离推进步态",
            active,
            A::Set(
                T::Work(K::Rule(i, "stride")),
                if active { V::Null } else { setup },
            ),
        );
        y += 46;
        if !active {
            return y;
        }
        for (k, title) in [
            ("length", "每周期距离 / 角色高度"),
            ("minRate", "最低倍速"),
            ("maxRate", "最高倍速"),
        ] {
            self.measure(row(y), &path(k), title, stride[k].to_string());
            y += 46;
        }
        let walk = &stride["walk"];
        let use_walk = walk.is_object();
        if let Some(other) = asset.model.names.iter().find(|name| node["clip"] != **name) {
            self.toggle(
                row(y),
                "在走路和跑步之间过渡",
                use_walk,
                replace(
                    &path("walk"),
                    if use_walk {
                        V::Null
                    } else {
                        json!({"clip":other,"length":0.5,"runAt":1.5,"walkAt":1.})
                    },
                ),
            );
            y += 46;
        }
        if use_walk {
            self.select(
                row(y),
                "走路动作",
                label(&asset.work, walk.text("clip")),
                A::Choose(field(&path("walk/clip"))),
            );
            y += 46;
            for (k, title) in [
                ("length", "走路每周期距离"),
                ("runAt", "开始跑步的速度"),
                ("walkAt", "恢复走路的速度"),
            ] {
                self.measure(
                    row(y),
                    &path(&format!("walk/{k}")),
                    title,
                    walk[k].to_string(),
                );
                y += 46;
            }
        }
        y
    }
}
