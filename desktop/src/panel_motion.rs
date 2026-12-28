//! Author controls use scene node names. A work may mix presets and
//! custom motion fields without the editor replacing the whole object.
use super::*;

impl Panel {
    pub(super) fn motion_controls(&mut self, a: &Asset, x: i32, w: i32, mut y: i32) -> i32 {
        let data = &a.work["motion"];
        let follow = &data["follow"];
        let trail = follow.text("target") == "trail";
        let field = |k| T::Work(K::Motion(k));
        let edit = |k, label: &str| A::Edit(field(k), label.to_owned(), F::Json);
        let heading = |panel: &mut Self, y, label: &str| {
            panel.text(rect(x, y, w - 112, 34), label, 16, INK, BOLD)
        };
        heading(self, y, "跟随方式");
        if !follow.is_null() {
            self.btn(
                rect(x + w - 104, y, 104, 32),
                "详细设置",
                edit("follow", "跟随参数 · JSON"),
                2,
            );
        }
        y += 43;
        let col = (w - 12) / 3;
        for (i, (label, mode)) in [
            ("直线", ""),
            ("弹簧停靠", "radius"),
            ("沿轨迹转身", "trail"),
        ]
        .into_iter()
        .enumerate()
        {
            let selected = if follow.is_null() {
                0
            } else if trail {
                2
            } else {
                1
            };
            let mut next = follow.clone();
            if mode.is_empty() {
                next = V::Null;
            } else if selected != i {
                if next.is_null() {
                    next = json!({});
                }
                next["target"] = json!(mode);
                if mode == "trail" {
                    if next["restYaw"].is_null() {
                        next["restYaw"] = json!(42);
                    }
                } else {
                    if next["response"].is_null() {
                        next["response"] = json!(38);
                    }
                    if next["damping"].is_null() {
                        next["damping"] = json!(0.86);
                    }
                }
            }
            self.btn(
                rect(x + i as i32 * (col + 6), y, col, 37),
                label,
                A::Set(field("follow"), next),
                if i == selected { 2 } else { 0 },
            );
        }
        y += 42;
        let help = if a.work["position"]["mode"] != "follow" {
            "切换到「跟随」后生效，骨骼和姿态仍可预览。"
        } else if follow.is_null() {
            "按设置的速度和停距移动。"
        } else if trail {
            "沿指针轨迹转向，停下后转回观众一侧。"
        } else {
            "追近时减速，指针靠近角色时留在原地。"
        };
        self.text(rect(x, y, w, 30), help, 13, MUTED, 0);
        y += 34;
        let param = |k: &str| T::Work(K::At(format!("/motion/follow/{k}")));
        if !follow.is_null() {
            let capped = follow.get("response").is_some();
            let damped = follow.get("damping").is_some();
            for (k, label, enabled, default, limits) in [
                ("response", "限制最高速度", capped, 38., (1., 100., 1.)),
                ("damping", "保留惯性", damped, 0.86, (0.1, 2., 0.01)),
            ] {
                self.toggle(
                    rect(x, y, w, 34),
                    label,
                    enabled,
                    A::Set(param(k), if enabled { V::Null } else { json!(default) }),
                );
                y += 37;
                if enabled {
                    self.slider(
                        rect(x, y, w, 38),
                        if k == "response" {
                            "响应速度"
                        } else {
                            "阻尼比"
                        },
                        param(k),
                        follow.num(k, default),
                        limits,
                        "",
                    );
                    y += 42;
                }
            }
            if trail {
                for (k, label, default, range, unit) in [
                    ("leash", "转向间距", 0.065, (0., 0.5, 0.005), "ratio"),
                    ("restYaw", "停下朝向", 0., (0., 180., 1.), "°"),
                    ("restAfterMs", "转回延时", 350., (0., 3000., 25.), " ms"),
                    ("turnRate", "转速上限", 15., (1., 60., 1.), " rad/s"),
                ] {
                    self.slider(
                        rect(x, y, w, 38),
                        label,
                        param(k),
                        follow.num(k, default),
                        range,
                        unit,
                    );
                    y += 42;
                }
            }
        }
        for (group, label) in [("springs", "骨骼弹性"), ("drivers", "程序化姿态")] {
            y += 12;
            heading(self, y, label);
            if group == "springs" {
                self.btn(
                    rect(x + w - 104, y, 104, 32),
                    "添加骨骼",
                    A::PickNode("spring"),
                    2,
                );
                y += 39;
                self.text(
                    rect(x, y, w, 28),
                    "给发辫、耳朵或尾巴加上延迟和回弹。",
                    13,
                    MUTED,
                    0,
                );
                y += 32;
            } else {
                y += 42;
                let n = (w - 18) / 4;
                for (i, (key, caption)) in [
                    ("turn", "转弯侧倾"),
                    ("acceleration", "加减速"),
                    ("lookX", "看向指针"),
                    ("wave", "自然摆动"),
                ]
                .into_iter()
                .enumerate()
                {
                    self.btn(
                        rect(x + i as i32 * (n + 6), y, n, 35),
                        caption,
                        A::PickNode(key),
                        2,
                    );
                }
                y += 42;
            }
            for (i, item) in data.items(group).iter().enumerate() {
                let n = item.items("nodes");
                let mut name = n[0].as_str().unwrap_or("").to_owned();
                if n.len() > 1 {
                    name.push_str(&format!(" 等 {} 个", n.len()));
                }
                let path = format!("/motion/{group}/{i}");
                let detail = match item.text("source") {
                    "" => format!("响应 {}  ·  阻尼 {}", item["response"], item["damping"]),
                    "turn" => "转弯".into(),
                    "acceleration" => "加减速".into(),
                    "wave" => "自然摆动".into(),
                    "lookX" => "指针横向".into(),
                    "lookY" => "指针纵向".into(),
                    "push" => "加速".into(),
                    "brake" => "刹车".into(),
                    "stride" => "步伐".into(),
                    "speed" => "移速".into(),
                    "view" => "面向观众".into(),
                    "side" => "朝向".into(),
                    _ => "固定偏移".into(),
                };
                self.fill(rect(x, y, w, 54), PAPER, 10);
                self.text(rect(x + 12, y + 4, w - 145, 23), name, 14, INK, BOLD);
                self.text(rect(x + 12, y + 26, w - 145, 22), detail, 12, MUTED, 0);
                self.btn(
                    rect(x + w - 124, y + 9, 58, 36),
                    "编辑",
                    A::Edit(T::Work(K::At(path)), label.into(), F::Json),
                    4,
                );
                self.btn(
                    rect(x + w - 65, y + 9, 58, 36),
                    "移除",
                    A::RemoveMotion(group, i),
                    4,
                );
                y += 60;
            }
        }
        y + 8
    }
}
