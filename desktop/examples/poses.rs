//! Compare against the authoring SDK without a display. A destination path
//! gets first-skin matrices. With --surface, stdout contains a JSONL header
//! then sampled, fully deformed world positions (little-endian f32).
use any2cursor::{
    animation::Animator,
    library::Asset,
    model::xyz,
    player::{Pose, Track},
    Result,
};
use std::{
    env,
    io::{self, Write},
    path::PathBuf,
    process::ExitCode,
};
const FRAMES: usize = 60;
fn run() -> Result<()> {
    let mut args = env::args_os().skip(1);
    let source = PathBuf::from(args.next().ok_or("poses WORK [DESTINATION | --surface]")?);
    let target = args.next();
    let surface = target.as_deref() == Some("--surface".as_ref());
    let asset = Asset::import(&[source])?;
    let m = &*asset.model;
    let mut a = Animator::new(m);
    let mut out = io::BufWriter::new(io::stdout().lock());
    let mut palette = vec![];
    let meshes = m
        .meshes
        .iter()
        .map(|p| {
            [
                p.node,
                p.vertices.len(),
                p.vertices.len().div_ceil(64).max(1),
            ]
        })
        .collect::<Vec<_>>();
    let header = serde_json::json!({"frames":FRAMES,"meshes":meshes,"size":m.size,"clips":m.names,"durations":m.durations});
    let error = |e: io::Error| e.to_string();
    if surface {
        writeln!(out, "{header}").map_err(error)?;
    }
    for id in 0..m.names.len() {
        a.clear();
        for i in 0..FRAMES {
            let elapsed = (i as f64 + 0.375) / FRAMES as f64 * m.durations[id];
            a.animate(
                m,
                &asset.layers,
                Pose {
                    base: Track {
                        elapsed,
                        ..Track::manual(id, 0., true)
                    },
                    ..Pose::default()
                },
                elapsed,
            );
            if surface {
                for (index, mesh) in m.meshes.iter().enumerate() {
                    for v in a.vertices(index, mesh).iter().step_by(meshes[index][2]) {
                        let p = a.skin(mesh, v).transform_point3(xyz(v.p));
                        if !p.is_finite() {
                            return Err("Invalid sampled vertex".into());
                        }
                        for x in p.to_array() {
                            out.write_all(&x.to_le_bytes()).map_err(error)?;
                        }
                    }
                }
            } else if let Some(mesh) = m.meshes.iter().find(|p| p.skin.is_some()) {
                for mat in a.palette(mesh) {
                    for v in mat.to_cols_array() {
                        if !v.is_finite() {
                            return Err("Invalid joint matrix".into());
                        }
                        palette.extend(v.to_le_bytes());
                    }
                }
            }
        }
    }
    if !surface {
        writeln!(
            out,
            "{} clips, {} meshes, {} vertices, {} palette bytes",
            m.names.len(),
            m.meshes.len(),
            m.meshes.iter().map(|p| p.vertices.len()).sum::<usize>(),
            palette.len()
        )
        .map_err(error)?;
        if let Some(path) = target {
            std::fs::write(path, palette).map_err(error)?;
        }
    }
    out.flush().map_err(error)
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
