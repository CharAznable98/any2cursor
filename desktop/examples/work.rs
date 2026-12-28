//! Pack and re-open a work using exactly the same validation as the desktop.
use any2cursor::{
    archive,
    library::{hash, read, write, Asset},
    manifest::MAX_ZIP,
    Result,
};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::ExitCode,
};

const USAGE: &str = "用法  work check <作品目录或 ZIP>  或  work pack <作品目录> <输出.zip>";

fn zip(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("zip"))
}
fn run() -> Result<()> {
    let mut args = env::args_os().skip(1);
    let action = args.next().ok_or(USAGE)?;
    let source = PathBuf::from(args.next().ok_or(USAGE)?);
    let dest = args.next().map(PathBuf::from);
    let pack = action == "pack";
    if args.next().is_some()
        || !(pack || action == "check" || action == "title")
        || dest.is_some() != pack
        || !source.is_dir() && (pack || !zip(&source))
        || dest.as_ref().is_some_and(|p| !zip(p))
    {
        return Err(USAGE.into());
    }
    let asset = Asset::import(std::slice::from_ref(&source))?;
    let title = asset.work()["title"].as_str().unwrap_or_default();
    if action == "title" {
        println!("{}", asset.work()["title"]);
        return Ok(());
    }
    println!(
        "{} · {} 段动画 · {} 条规则",
        title,
        asset.model.names.len(),
        asset.work()["rules"].as_array().map_or(0, Vec::len)
    );
    if let Some(ref output) = dest {
        if let Some(dir) = output.parent() {
            fs::create_dir_all(dir).map_err(|err| err.to_string())?
        }
        // Pack the very same bytes validated by the player.
        let packed = archive::pack(&asset.bytes, asset.manifest_bytes())?;
        let copy = Asset::from_zip(&packed)?;
        if copy.manifest_bytes() != asset.manifest_bytes() || copy.id != asset.id {
            return Err("打包期间作品发生了变化。".into());
        }
        write(output, &packed)?;
        if read(output, MAX_ZIP)? != packed {
            return Err("作品包回读不一致。".into());
        }
    }
    let exported = dest.as_deref().unwrap_or(&source);
    if !exported.is_dir() {
        println!(
            "{}  {}",
            hash(&read(exported, MAX_ZIP)?),
            exported.display()
        );
    }
    Ok(())
}
fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(reason) => {
            eprintln!("{reason}");
            ExitCode::FAILURE
        }
    }
}
