//! Measure a work without a display server. This exercises the real stage
//! (including rule selection, pose sampling and skin palettes) and times the
//! software path separately. It measures neither GPU work nor presentation.
use any2cursor::{
    host::{Screen, Stage},
    library::{Asset, Prefs},
    render::{Raster, View},
    Result,
};
use serde_json::{json, Value};
use std::{env, hint::black_box, path::PathBuf, process::ExitCode, time::Instant};

fn statistics(samples: &mut [f64]) -> Value {
    samples.sort_by(f64::total_cmp);
    json!({"median_ms":samples[samples.len()/2],"p95_ms":samples[(samples.len()*95).div_ceil(100)-1]})
}
fn run() -> Result<()> {
    let mut args = env::args_os().skip(1);
    let path = PathBuf::from(
        args.next()
            .ok_or("profile WORK [SIZE_IN_DIP] [PIXEL_SIDE]")?,
    );
    let size = args.next().map_or(Ok(96), |s| {
        s.to_string_lossy().parse().map_err(|_| "Invalid size")
    })?;
    let side = args
        .next()
        .map_or(Ok((size as f64 * 1.64).ceil() as u32), |s| {
            s.to_string_lossy()
                .parse()
                .map_err(|_| "Invalid pixel size")
        })?;
    if args.next().is_some() || !(1..=2048).contains(&side) {
        return Err("profile WORK [SIZE_IN_DIP] [PIXEL_SIDE]".into());
    }
    let prefs = Prefs {
        size,
        ..Prefs::default()
    };
    prefs.check()?;
    let screen = Screen::layout(r#"[{"id":1,"width":1920,"height":1080,"scale":1,"x":0,"y":0}]"#)?;
    let start = Instant::now();
    let mut stage = Stage::new(Asset::import(&[path])?);
    let loaded = start.elapsed().as_secs_f64() * 1000.;
    let mut raster = Raster::default();
    let mut steps = Vec::new();
    let mut renders = Vec::new();
    let mut view = View::new(side, side);
    for i in 0..330 {
        let now = i as f64 * 1000. / 60.;
        let x = 960. + 500. * (now / 670.).sin();
        let y = 540. + 235. * (now / 560.).cos();
        let input = format!("{x} {y}\nmotion {x} {y} 0 0 {now}");
        let start = Instant::now();
        let f = stage.tick(&screen, &prefs, 0, now, &input)?;
        let elapsed = start.elapsed().as_secs_f64() * 1000.;
        if i >= 30 {
            steps.push(elapsed);
        }
        view.zoom = f.zoom;
        view.opacity = f.opacity;
        let start = Instant::now();
        raster.draw(&stage.asset.model, &stage.animator, f.pose, view);
        black_box(&raster.pixels);
        if i >= 30 {
            renders.push(start.elapsed().as_secs_f64() * 1000.);
        }
    }
    println!(
        "{}",
        json!({"import_ms":loaded,"size_dip":size,"side_px":side,"samples":steps.len(),
        "stage":statistics(&mut steps),"software":statistics(&mut renders)})
    );
    Ok(())
}
fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}
