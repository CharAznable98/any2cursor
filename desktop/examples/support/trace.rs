//! JSON-only CLI for deterministic black-box tests. Drives the very same Stage
//! as the native adapter, including its display pacing and audio policy.
use any2cursor::{
    host::{Sample, Screen, Stage},
    library::{Asset, Prefs},
    player::Player,
    render::{Raster, View},
    rules::{signal_names, METRICS, MOTION, SYSTEM},
    Result,
};
use serde::Deserialize;
use serde_json::{json, Value as V};
use std::{
    ffi::OsString,
    fs::{self, File},
    io::{self, BufRead, BufReader, Write},
    path::{Path, PathBuf},
};

// JSON and textual packet timestamps can round the last bit differently.
const TIME_EPS: f64 = 1e-6;
const USAGE:&str="work replay <作品目录或 ZIP> <轨迹.jsonl 或 -> [--seed 整数] [--fps 30|60|120] [--size DIP] [--volume 0..100] [--frames 目录] [--side 像素] [--all]";
#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Record {
    t: f64,
    prop: Option<bool>,
    context: Option<String>,
    x: Option<f64>,
    y: Option<f64>,
    #[serde(default)]
    events: Vec<Event>,
    expect: Option<V>,
    #[serde(default)]
    skip_pixels: bool,
}
#[derive(Deserialize)]
#[serde(untagged)]
enum Event {
    Text(String),
    Object(Input),
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    kind: String,
    x: Option<f64>,
    y: Option<f64>,
    value: Option<f64>,
    buttons: Option<u8>,
    t: Option<f64>,
}
fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}
pub fn layers(pose: any2cursor::player::Pose, names: &[String]) -> Vec<V> {
    std::iter::once(pose.overlay)
        .chain(pose.layers)
        .enumerate()
        .filter_map(|(i, v)| v.map(|t| json!({"layer":i,"clip":names[t.clip],"elapsed":t.elapsed})))
        .collect()
}
fn decisions(p: &mut Player, clips: &[String]) -> Vec<V> {
    let mut out = Vec::new();
    let names = |mask: u128| {
        p.program
            .rules
            .iter()
            .enumerate()
            .filter_map(|(i, r)| (mask & (1 << i) != 0).then_some(&r.id))
            .collect::<Vec<_>>()
    };
    for row in p.trace.as_mut().unwrap().drain(..) {
        let mut metrics = V::Object(Default::default());
        for (k, n) in METRICS.iter().zip(row.metrics) {
            metrics[*k] = json!(n);
        }
        let hit = row.hit.map(|h| {
            let center = h.point - h.delta;
            let anchors = p
                .program
                .anchors
                .iter()
                .zip(&h.anchors)
                .map(|(key, rel)| (key.clone(), json!((center + *rel * h.size).to_array())))
                .collect::<serde_json::Map<_, _>>();
            json!({"at":h.at,"button":match h.button{1=>"left",2=>"right",_=>"middle"},
                "point":h.point.to_array(),"size":h.size,
                "center":center.is_finite().then(||center.to_array()),"anchors":anchors})
        });
        out.push(json!({"at":row.at,"buttons":row.held,"hit":hit,"signals":signal_names(row.events),"before":row.before,"after":row.after,
            "finished":row.finished.map(|i|&clips[i]),"metrics":metrics,"matched":names(row.matched),
            "eligible":names(row.candidates),"entered":names(row.entered),"selected":names(row.selected),
            "cooldown":names(row.cooling),"blockedByActive":names(row.blocked),
            "outprioritized":names(row.candidates&!(row.selected|row.blocked))}));
    }
    out
}
fn check(expected: &V, actual: &V, path: &str) -> Result<()> {
    if let (Some(a), Some(b)) = (expected.as_f64(), actual.as_f64()) {
        if (a - b).abs() <= 1e-6 {
            return Ok(());
        }
    }
    if let (Some(a), Some(b)) = (expected.as_array(), actual.as_array()) {
        if a.len() == b.len() {
            for (i, (e, v)) in a.iter().zip(b).enumerate() {
                check(e, v, &format!("{path}/{i}"))?
            }
            return Ok(());
        }
    }
    if let Some(fields) = expected.as_object().filter(|_| actual.is_object()) {
        for (key, value) in fields {
            let at = format!("{path}/{key}");
            check(
                value,
                actual.get(key).ok_or_else(|| format!("{at} 字段不存在"))?,
                &at,
            )?;
        }
    } else if actual != expected {
        return Err(format!("{path} 预期 {expected}，实际 {actual}"));
    }
    Ok(())
}
fn png(path: &Path, side: u32, pixels: &[u8]) -> Result<()> {
    let mut encoder = png::Encoder::new(File::create_new(path).map_err(error)?, side, side);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().map_err(error)?;
    writer.write_image_data(pixels).map_err(error)?;
    writer.finish().map_err(error)
}
struct Replay {
    stage: Stage,
    screen: Vec<Screen>,
    prefs: Prefs,
    frames: Option<PathBuf>,
    side: u32,
    context: u8,
    raster: Raster,
    point: [f64; 2],
    buttons: u8,
    serial: usize,
    steps: u32,
}
impl Replay {
    fn tick(&mut self, rec: &Record, emit: bool, output: &mut impl Write) -> Result<()> {
        self.steps += 1;
        if self.steps > 2_000_000 {
            return Err("回放超过 200 万帧".into());
        }
        let [px, py] = self.point;
        let x = rec.x.unwrap_or(px);
        let y = rec.y.unwrap_or(py);
        if !x.is_finite() || !y.is_finite() {
            return Err("首帧需要 x 和 y 坐标".into());
        }
        let mut packet = format!("{x} {y}\n");
        // A coordinate-only change is a movement at the frame timestamp.
        // Place it after earlier events, but before buttons at that same time.
        let mut motion =
            (px.is_finite() && (x != px || y != py)).then_some((packet.len(), self.buttons));
        self.point = [x, y];
        let mut previous = 0.;
        for e in &rec.events {
            let line = match e {
                Event::Text(s) => s.clone(),
                Event::Object(e) => {
                    let buttons = e.buttons.unwrap_or(match e.kind.as_str() {
                        "leftDown" => self.buttons | 1,
                        "leftUp" => self.buttons & !1,
                        "rightDown" => self.buttons | 2,
                        "rightUp" => self.buttons & !2,
                        "middleDown" => self.buttons | 4,
                        "middleUp" => self.buttons & !4,
                        _ => self.buttons,
                    });
                    format!(
                        "{} {} {} {buttons} {} {}",
                        e.kind,
                        e.x.unwrap_or(x),
                        e.y.unwrap_or(y),
                        e.value.unwrap_or(0.),
                        e.t.unwrap_or(rec.t)
                    )
                }
            };
            let sample = Sample::decode(&line).ok_or_else(|| format!("无效输入「{line}」"))?;
            if line.contains(['\n', '\r'])
                || sample.kind != 0
                    && (sample.stamp < 0.
                        || sample.stamp + TIME_EPS < previous
                        || sample.stamp > rec.t + TIME_EPS)
            {
                return Err(format!("事件时间或格式无效「{line}」"));
            }
            if sample.kind & SYSTEM == 0 {
                self.buttons = sample.buttons;
            }
            if sample.kind != 0 {
                previous = sample.stamp;
            }
            packet.push_str(&line);
            packet.push('\n');
            if sample.kind == MOTION {
                motion = None;
            } else if motion.is_some() && (sample.kind == 0 || sample.stamp + TIME_EPS < rec.t) {
                motion = Some((packet.len(), self.buttons));
            }
        }
        if let Some((index, buttons)) = motion {
            if rec.events.len() == 512 {
                return Err("包含自动移动在内每帧最多 512 个事件".into());
            }
            packet.insert_str(index, &format!("motion {x} {y} {buttons} 0 {}\n", rec.t));
        }
        if let Some(context) = &rec.context {
            self.context = match context.as_str() {
                "clear" => 0,
                "typing" => 1,
                "menu" => 2,
                _ => return Err("context 仅接受 clear、typing、menu".into()),
            }
        }
        if let Some(show) = rec.prop {
            if show && self.stage.asset.work().get("prop").is_none() {
                return Err("这个作品没有定义 /prop".into());
            }
            self.stage.prop.show(show);
        }
        let f = self
            .stage
            .tick(&self.screen, &self.prefs, self.context, rec.t, &packet)?;
        let p = &mut self.stage.run.as_mut().unwrap().player;
        if !emit {
            p.trace.as_mut().unwrap().clear();
            return Ok(());
        }
        let names = &self.stage.asset.model.names;
        let top = f.pose.top();
        let tracks = layers(f.pose, names);
        let records = decisions(p, names);
        let mut desc = json!({"t":rec.t,"x":p.center.x,"y":p.center.y,"yaw":p.yaw,"clip":names[top.clip],
            "event":p.program.rules[top.rule].id,"base":names[f.pose.base.clip],"layers":tracks,
            "elapsed":top.elapsed,"baseElapsed":f.pose.base.elapsed,"phase":f.pose.base.phase,"rate":f.pose.base.rate,
            "mirror":top.mirror,"redraw":f.draw,"rest":f.rest,"state":p.state,
            "opacity":f.opacity,"zoom":f.zoom,
            "prop":self.stage.prop.body.as_ref().map(|b|json!({"x":b.center.x,"y":b.center.y,"speed":b.reading().speed,
                "vx":b.velocity.x,"vy":b.velocity.y,"held":b.held,"spin":b.spin,"distance":b.reading().distance})),
            "sound":f.audio.is_some(),"wav":f.audio.as_ref().map_or(0,Vec::len),
            "seed":self.stage.seed,"decisions":records});
        if let Some(expected) = &rec.expect {
            check(expected, &desc, "")?;
        }
        if let Some(dir) = &self.frames {
            let name = format!("{:06}", self.serial);
            if !rec.skip_pixels {
                let mut view = View::new(self.side, self.side);
                view.opacity = f.opacity;
                view.zoom = f.zoom;
                self.raster
                    .draw(&self.stage.asset.model, &self.stage.animator, f.pose, view);
                let file = dir.join(format!("{name}.png"));
                png(&file, self.side, &self.raster.pixels)?;
                desc["image"] = json!(file);
                if let Some(surface) = self.stage.prop.surface(&self.stage.asset, 2) {
                    let file = dir.join(format!("{name}-prop.png"));
                    let mut rgba = surface.bgra.to_vec();
                    for px in rgba.chunks_exact_mut(4) {
                        px.swap(0, 2);
                        let alpha = px[3] as u32;
                        for c in &mut px[..3] {
                            *c = (u32::from(*c) * 255 + alpha / 2)
                                .checked_div(alpha)
                                .unwrap_or(0)
                                .min(255) as u8;
                        }
                    }
                    png(&file, surface.pixels as u32, &rgba)?;
                    desc["prop"]["image"] = json!(file);
                    desc["prop"]["size"] = json!(surface.side);
                }
            }
            if let Some(wav) = f.audio {
                let file = dir.join(format!("{name}.wav"));
                File::create_new(&file)
                    .and_then(|mut f| f.write_all(&wav))
                    .map_err(error)?;
                desc["audio"] = json!(file);
            }
        }
        self.serial += 1;
        writeln!(output, "{desc}").map_err(error)
    }
}
pub fn replay(mut args: impl Iterator<Item = OsString>) -> Result<()> {
    let path = PathBuf::from(args.next().ok_or(USAGE)?);
    let src = args.next().ok_or(USAGE)?;
    let mut prefs = Prefs {
        size: 96,
        fps: 60,
        volume: 100,
        ..Prefs::default()
    };
    let mut seed = 0x9e3779b9u32;
    let mut frames = None;
    let mut side = 256;
    let mut all = false;
    while let Some(k) = args.next() {
        if k == "--all" {
            all = true;
            continue;
        }
        let v = args.next().ok_or(USAGE)?;
        let value = v.to_str().unwrap_or_default();
        match k.to_str() {
            Some("--frames") => frames = Some(PathBuf::from(v)),
            Some("--size") => prefs.size = value.parse().map_err(|_| USAGE)?,
            Some("--fps") => prefs.fps = value.parse().map_err(|_| USAGE)?,
            Some("--volume") => prefs.volume = value.parse().map_err(|_| USAGE)?,
            Some("--side") => side = value.parse().map_err(|_| USAGE)?,
            Some("--seed") => seed = value.parse().map_err(|_| USAGE)?,
            _ => return Err(USAGE.into()),
        }
    }
    prefs.check()?;
    if seed == 0 || !(16..=2048).contains(&side) {
        return Err(USAGE.into());
    }
    let input: Box<dyn BufRead> = if src == "-" {
        Box::new(io::stdin().lock())
    } else {
        Box::new(BufReader::new(File::open(src).map_err(error)?))
    };
    let mut stage = Stage::new(Asset::import(&[path])?);
    stage.seed = Some(seed);
    stage.trace = true;
    let screen = Screen::layout(r#"[{"id":1,"x":0,"y":0,"width":4096,"height":2160,"scale":1}]"#)?;
    if let Some(dir) = &frames {
        fs::create_dir_all(dir).map_err(error)?;
    }
    let frame_ms = 1000. / f64::from(prefs.fps);
    let mut run = Replay {
        stage,
        screen,
        prefs,
        frames,
        side,
        context: 0,
        raster: Raster::default(),
        point: [f64::NAN; 2],
        buttons: 0,
        serial: 0,
        steps: 0,
    };
    let mut out = io::BufWriter::new(io::stdout().lock());
    let mut last = 0.;
    let mut next = None;
    for (index, line) in input.lines().enumerate() {
        let line = line.map_err(error)?;
        if line.trim().is_empty() {
            continue;
        }
        let detail = |e: String| format!("第 {} 行 · {e}", index + 1);
        let rec: Record = serde_json::from_str(&line).map_err(|e| detail(e.to_string()))?;
        if rec.t < last || rec.t > 86_400_000. || rec.events.len() > 512 {
            return Err(detail(
                "时间需递增，范围 0–86400000 ms，每帧最多 512 个事件".into(),
            ));
        }
        if let Some(mut t) = next {
            while t < rec.t - TIME_EPS {
                run.tick(
                    &Record {
                        t,
                        ..Default::default()
                    },
                    all,
                    &mut out,
                )
                .map_err(detail)?;
                t += frame_ms;
            }
            if t <= rec.t + TIME_EPS {
                t += frame_ms;
            }
            next = Some(t);
        } else {
            next = Some(rec.t + frame_ms);
        }
        last = rec.t;
        run.tick(&rec, true, &mut out).map_err(detail)?;
    }
    if next.is_none() {
        return Err("空轨迹".into());
    }
    out.flush().map_err(error)
}
