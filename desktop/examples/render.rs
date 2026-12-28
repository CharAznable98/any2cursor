//! Render individual poses using the desktop CPU renderer.
//! render MODEL.glb HEIGHT [WIDTH] reads lines from stdin in the format
//! CLIP ELAPSED_MS YAW_RADIANS PNG_PATH [EXTENT [OFFSET_X [OFFSET_Y]]].
//! Use tabs between fields for names containing spaces, @0 for the first
//! animation, and '-' as a path to write straight RGBA8 frames to stdout.
use any2cursor::{
    animation::Animator,
    model::Model,
    player::{Pose, Track},
    render::{Raster, View},
    Result,
};
use std::{
    fs,
    io::{self, BufRead, Write},
    process::ExitCode,
};

fn dimension(value: &str) -> Result<u32> {
    value
        .parse()
        .ok()
        .filter(|n| (1..=4096).contains(n))
        .ok_or_else(|| "pixel dimensions must be between 1 and 4096".into())
}

fn run() -> Result<()> {
    let args = std::env::args().collect::<Vec<_>>();
    if !(3..=4).contains(&args.len()) {
        return Err("usage: render MODEL.glb HEIGHT [WIDTH]".into());
    }
    let height = dimension(&args[2])?;
    let width = args.get(3).map_or(Ok(height), |v| dimension(v))?;
    let model = Model::load(&fs::read(&args[1]).map_err(|e| e.to_string())?)?;
    let mut a = Animator::new(&model);
    let mut target = Raster::default();
    let mut camera = View::new(width, height);
    let center = glam::Quat::from_rotation_x(camera.tilt) * model.center;
    eprintln!("bounds {} {} {}", model.size, center.x, center.y);
    let mut out = io::BufWriter::new(io::stdout().lock());
    for (i, line) in io::stdin().lock().lines().enumerate() {
        let input = line.map_err(|e| e.to_string())?;
        if input.trim().is_empty() {
            continue;
        }
        let n = i + 1;
        let v: Vec<_> = if input.contains('\t') {
            input.split('\t').collect()
        } else {
            input.split_ascii_whitespace().collect()
        };
        if !(4..=7).contains(&v.len()) {
            return Err(format!(
                "line {n}: expected CLIP ELAPSED_MS YAW OUTPUT [EXTENT [X [Y]]]"
            ));
        }
        let clip = model
            .names
            .iter()
            .position(|x| x == v[0])
            .or_else(|| {
                v[0].strip_prefix('@')?
                    .parse::<usize>()
                    .ok()
                    .filter(|&i| i < model.names.len())
            })
            .ok_or_else(|| format!("line {n}: unknown clip {:?}", v[0]))?;
        let number = |k: usize, default: f64| -> Result<f64> {
            let Some(field) = v.get(k) else {
                return Ok(default);
            };
            field
                .parse()
                .ok()
                .filter(|x: &f64| (*x as f32).is_finite())
                .ok_or_else(|| format!("line {n}: invalid number {field:?}"))
        };
        let elapsed = number(1, 0.)?;
        let pose = Pose {
            base: Track {
                elapsed,
                ..Track::manual(clip, 0., false)
            },
            yaw: number(2, 0.)?,
            overlay: None,
            ..Pose::default()
        };
        camera.extent = number(4, 1.34)? as f32;
        if camera.extent <= 0. {
            return Err(format!("line {n}: extent must be positive"));
        }
        camera.offset = glam::Vec2::new(number(5, 0.)? as f32, number(6, 0.)? as f32);
        a.clear();
        a.animate(&model, &[], pose, elapsed);
        target.draw(&model, &a, pose, camera);
        if v[3] == "-" {
            out.write_all(&target.pixels).map_err(|e| e.to_string())?;
        } else {
            target.png(fs::File::create(v[3]).map_err(|e| e.to_string())?)?;
        }
    }
    out.flush().map_err(|e| e.to_string())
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
