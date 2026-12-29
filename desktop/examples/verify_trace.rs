// Feed with node tests/trace.mjs. No windowing backend is needed.
use any2cursor::{
    player::Player,
    prop::Reading,
    rules::{signal, BUSY, HORIZONTAL, VOLUME, VOLUME_INIT},
};
use glam::DVec2;
use serde_json::Value;
use std::io::{self, BufRead};
fn main() {
    let mut run = None;
    let mut frames = 0;
    let mut cases = 0;
    let mut errors = 0;
    let mut tag = String::new();
    for l in io::stdin().lock().lines() {
        let v: Value = serde_json::from_str(&l.unwrap()).unwrap();
        if let Some(work) = v.get("work") {
            let (names, d): (Vec<String>, Vec<f64>) =
                serde_json::from_value::<Vec<(String, f64)>>(v["durations"].clone())
                    .unwrap()
                    .into_iter()
                    .unzip();
            let p = Player::new(
                work,
                &names,
                &d,
                v["size"].as_f64().unwrap(),
                DVec2::new(2048., 1080.),
                0.,
            )
            .unwrap();
            cases += 1;
            tag = format!("{} {} {}", work["title"], v["size"], v["hz"]);
            run = Some((p, names));
            continue;
        }
        let (p, names) = run.as_mut().unwrap();
        let t = v[0].as_f64().unwrap();
        for e in v[1].as_array().unwrap() {
            p.input(
                match e[0].as_str().unwrap() {
                    "busy" => BUSY,
                    "volume" => VOLUME,
                    "volumeInit" => VOLUME_INIT,
                    "wheelX" => HORIZONTAL,
                    key => signal(key).unwrap(),
                },
                t,
                DVec2::new(e[1].as_f64().unwrap(), e[2].as_f64().unwrap()),
                e.get(3).and_then(Value::as_u64).unwrap_or(0) as u8,
                e.get(4).and_then(Value::as_f64).unwrap_or(0.),
                true,
            );
        }
        p.prop = v[18].as_object().map(|q| Reading {
            held: q["held"].as_bool().unwrap(),
            speed: q["speed"].as_f64().unwrap(),
            distance: q["distance"].as_f64().unwrap(),
        });
        let pose = p.frame(t);
        let top = pose.top();
        frames += 1;
        let close = |i: usize, z: f64| (v[i].as_f64().unwrap() - z).abs() < 0.00001;
        let opt = |i: usize, z: Option<f64>| z.map_or_else(|| v[i].is_null(), |n| close(i, n));
        if !close(2, p.center.x)
            || !close(3, p.center.y)
            || !close(4, p.yaw)
            || v[5] != p.program.rules[top.rule].id
            || v[6] != names[top.clip]
            || v[7].as_str() != pose.overlay.map(|_| names[pose.base.clip].as_str())
            || !opt(8, pose.base.phase)
            || !opt(9, pose.base.partner.map(|p| p.1))
            || v[10] != p.state
            || v[11] != top.looping
            || !close(12, top.started)
            || v[13] != top.mirror
            || !close(14, pose.base.elapsed)
            || !close(15, pose.base.rate)
            || !close(17, top.elapsed)
            || pose
                .layers
                .iter()
                .enumerate()
                .any(|(i, track)| match track {
                    Some(t) => {
                        v[16][i][0] != names[t.clip]
                            || v[16][i][1]
                                .as_f64()
                                .is_none_or(|x| (x - t.elapsed).abs() > 1e-5)
                    }
                    None => !v[16][i].is_null(),
                })
        {
            errors += 1;
            if errors <= 5 {
                eprintln!(
                    "case {cases} {tag}: {v} actual {:?} {:?} {}",
                    p.center, pose, p.state
                );
            }
        }
    }
    println!("{cases} independent replays, {frames} frames, {errors} differences");
    assert!(frames > 0 && errors == 0);
}
