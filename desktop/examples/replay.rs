//! Deterministic, offline work playback for interaction tests and motion review.
//! cargo run --release --example replay -- WORK SIZE [PIXEL_SIDE] [VOLUME] [FPS]
//! Input is JSONL with {"t":ms,"x":dip,"y":dip,"events":["leftDown 32 64 1 0 20"]}.
//! Each line of output is followed by the indicated number of WAV bytes
//! (zero by default), then a square of straight RGBA8 if pixels is true.
//! Set skipPixels in the input to advance without exporting a frame.
//! Coordinates use a 4096 x 2160 logical display. No input monitor is installed.
//! Set A2C_TRACK_NODES to comma-separated node names to export each
//! displayed joint origin in absolute DIP, for example to measure foot slip.
#[path = "support/trace.rs"]
mod trace;
use any2cursor::{
    host::{Screen, Stage},
    library::{Asset, Prefs},
    render::Raster,
    Result,
};
use serde::Deserialize;
use serde_json::json;
use std::{
    env,
    io::{self, BufRead, Write},
    path::PathBuf,
    process::ExitCode,
};

#[derive(Deserialize)]
struct Record {
    t: f64,
    x: f64,
    y: f64,
    #[serde(default)]
    events: Vec<String>,
    #[serde(default, rename = "skipPixels")]
    skip_pixels: bool,
}
fn run() -> Result<()> {
    let mut args = env::args_os().skip(1).peekable();
    if args.peek().is_some_and(|x| x == "--json") {
        return trace::replay(args.skip(1));
    }
    let path = PathBuf::from(args.next().ok_or("missing work directory or ZIP")?);
    let size = args
        .next()
        .and_then(|v| v.to_str()?.parse().ok())
        .unwrap_or(96);
    let side: u32 = args
        .next()
        .and_then(|v| v.to_str()?.parse().ok())
        .unwrap_or(0);
    let volume = args
        .next()
        .and_then(|v| v.to_str()?.parse().ok())
        .unwrap_or(0);
    let fps = args
        .next()
        .map(|v| v.to_string_lossy().parse::<u8>().map_err(|_| "invalid fps"))
        .transpose()?
        .unwrap_or(60);
    if side > 2048 || args.next().is_some() {
        return Err("invalid arguments".into());
    }
    let mut stage = Stage::new(Asset::import(&[path])?);
    if let Ok(seed) = env::var("A2C_REPLAY_SEED") {
        stage.seed = Some(seed.parse::<u32>().map_err(|_| "invalid seed")?.max(1));
    }
    let mut probes = Vec::new();
    for name in env::var("A2C_TRACK_NODES")
        .unwrap_or_default()
        .split(',')
        .filter(|n| !n.is_empty())
    {
        let m = &stage.asset.model;
        let mut it = m.order.iter().copied().filter(|&i| m.nodes[i].name == name);
        let node = it.next().ok_or_else(|| format!("missing node {name}"))?;
        if it.next().is_some() {
            return Err(format!("ambiguous node {name}"));
        }
        probes.push((name.to_owned(), node));
    }
    let prefs = Prefs {
        size,
        volume,
        fps,
        ..Prefs::default()
    };
    prefs.check()?;
    let display = Screen::layout(r#"[{"id":1,"x":0,"y":0,"width":4096,"height":2160,"scale":1}]"#)?;
    let mut pixels = Raster::default();
    let mut out = io::BufWriter::new(io::stdout().lock());
    let mut last = 0.;
    for line in io::stdin().lock().lines() {
        let rec: Record =
            serde_json::from_str(&line.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        if !rec.t.is_finite() || rec.t < last {
            return Err("expected a monotonic clock".into());
        }
        last = rec.t;
        let packet = format!("{} {}\n{}", rec.x, rec.y, rec.events.join("\n"));
        let f = stage.tick(&display, &prefs, 0, rec.t, &packet)?;
        let p = &stage.run.as_ref().unwrap().player;
        let top = f.pose.top();
        let wav = f.audio.as_deref().unwrap_or_default();
        let render = side != 0 && !rec.skip_pixels;
        let mut desc = json!({
            "t":rec.t,"x":p.center.x,"y":p.center.y,"yaw":p.yaw,
            "clip":stage.asset.model.names[top.clip],"base":stage.asset.model.names[f.pose.base.clip],
            "event":p.program.rules[top.rule].id,"mirror":top.mirror,"phase":f.pose.base.phase,
            "layers":trace::layers(f.pose,&stage.asset.model.names),"elapsed":top.elapsed,"redraw":f.draw,"rest":f.rest,"state":p.state,
            "pixels":render,"wav":wav.len()
        });
        if !probes.is_empty() && f.draw {
            let camera = any2cursor::render::View::new(1, 1).transform(&stage.asset.model, f.pose);
            for (name, i) in &probes {
                let v = (camera * stage.animator.world[*i]).w_axis * f.zoom * size as f32;
                desc["nodes"][name] =
                    json!([p.center.x + v.x as f64, p.center.y - v.y as f64, v.z]);
            }
            let m = f.pose.motion;
            desc["motion"] = json!({"turn":m.turn,"acceleration":m.acceleration,"speed":m.speed,"phase":m.phase});
        }
        writeln!(out, "{desc}").map_err(|e| e.to_string())?;
        out.write_all(wav).map_err(|e| e.to_string())?;
        if render {
            if f.draw || pixels.pixels.is_empty() {
                let mut v = any2cursor::render::View::new(side, side);
                v.opacity = f.opacity;
                v.zoom = f.zoom;
                pixels.draw(&stage.asset.model, &stage.animator, f.pose, v);
            }
            out.write_all(&pixels.pixels).map_err(|e| e.to_string())?;
        } else if f.draw {
            pixels.pixels.clear();
        }
    }
    out.flush().map_err(|e| e.to_string())
}
fn main() -> ExitCode {
    match run() {
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
        Ok(()) => ExitCode::SUCCESS,
    }
}
