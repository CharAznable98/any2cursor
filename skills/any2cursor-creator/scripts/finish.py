"""Release one work locally after deterministic source and archive replays."""

import argparse
import json
import os
import shutil
import subprocess
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory, TemporaryFile
from zipfile import BadZipFile

from work_copy import read_work


def changed_paths(before, after, path=""):
    """Return JSON Pointers. An added or removed subtree counts once at its root."""
    if isinstance(before, list) and isinstance(after, list):
        before, after = dict(enumerate(before)), dict(enumerate(after))
    if isinstance(before, dict) and isinstance(after, dict):
        for key in before.keys() | after.keys():
            child = path + "/" + str(key).replace("~", "~0").replace("/", "~1")
            if key not in before or key not in after:
                yield child
            else:
                yield from changed_paths(before[key], after[key], child)
    elif type(before) is not type(after) or before != after:
        yield path


def verify_changes(work, src, changes):
    baseline, *pointers = changes
    path = Path(baseline)
    if path.suffix.lower() == ".zip":
        subprocess.run([work, "check", path], check=True)
        raw = read_work(path)["manifest.json"]
    elif path.suffix.lower() == ".json" and path.stat().st_size <= 64 * 1024:
        raw = path.read_bytes()
    else:
        raise ValueError("--changes 需要原清单 JSON 或原作品 ZIP")
    current = (src / "manifest.json").read_bytes()
    actual = set(changed_paths(json.loads(raw), json.loads(current)))
    expected = set(pointers)
    if expected != actual:
        raise ValueError(
            f"清单有未预期的改动 {sorted(actual - expected)}，缺少约定的改动 {sorted(expected - actual)}"
        )
    return current


def test_case(path):
    data = path.read_bytes()
    checked = False
    for line, text in enumerate(data.decode("utf-8").splitlines(), 1):
        if not text.strip():
            continue
        entry = json.loads(text)
        if not isinstance(entry, dict):
            raise TypeError(f"{path}:{line} 需要一条输入记录")
        expected = entry.get("expect")
        if isinstance(expected, dict) and any(
            key not in ("t", "seed") and value != {} for key, value in expected.items()
        ):
            checked = True
    if not checked:
        raise ValueError(f"{path} 没有行为断言。请至少给一条输入写明 expect，例如 clip 或 state。")
    return data


def exclusions(work, src, options):
    """Reject misspelled clips and exclusions that aren't attached to a test."""
    forbidden = {p.resolve(): set() for p in options.case}
    if options.absent:
        info = json.loads(subprocess.check_output([work, "inspect", src]))
        names = {c["name"] for c in info["clips"]}
        for trace, clip in options.absent:
            path = Path(trace).resolve()
            if path not in forbidden:
                raise ValueError(f"{trace} 还需通过 --case 指定")
            if clip not in names:
                raise ValueError(f"找不到片段 {clip}，请使用 work inspect 返回的 clips[].name")
            forbidden[path].add(clip)
    return forbidden


def replay(binary, src, trace, options, forbidden):
    args = [
        binary,
        "--json",
        src,
        "-",
        "--all",
        "--fps",
        str(options.fps),
        "--size",
        str(options.size),
        "--seed",
        str(options.seed),
        "--volume",
        str(options.volume),
    ]
    # Stream even long waits. Don't retain a potentially huge decision log.
    with TemporaryFile() as inputs:
        inputs.write(trace)
        inputs.seek(0)
        digest = sha256()
        seen = False
        with subprocess.Popen(args, stdin=inputs, stdout=subprocess.PIPE) as run:
            for line in run.stdout:
                digest.update(line)
                seen = True
                if forbidden:
                    row = json.loads(line)
                    visible = {row["clip"], row["base"]}
                    visible.update(layer["clip"] for layer in row["layers"])
                    hit = forbidden & visible
                    if hit:
                        run.kill()
                        raise ValueError(f"{row['t']:g} ms 误播了 {sorted(hit)}")
            if run.wait():
                raise subprocess.CalledProcessError(run.returncode, args)
        if not seen:
            raise ValueError("回放没有输出")
        return digest.hexdigest()


def finish(args):
    ext = ".exe" if os.name == "nt" else ""
    tools = args.tools.resolve()
    work = tools / ("work" + ext)
    player = tools / ("replay" + ext)
    src = args.source.resolve()
    dest = args.zip.absolute()
    if not src.is_dir() or dest.suffix.lower() != ".zip":
        raise ValueError("需要作品目录和 .zip 输出路径")
    if dest.exists() or dest.is_symlink():
        raise FileExistsError(f"{dest} 已存在，请指定新文件名")
    subprocess.run([work, "check", src, "--strict"], check=True)
    checked_manifest = verify_changes(work, src, args.changes) if args.changes else None
    original = None
    if args.same_model:
        path = args.same_model
        if not path.is_file():
            raise ValueError("--same-model 需要原 GLB 或作品 ZIP 文件")
        if path.suffix.lower() == ".zip":
            subprocess.run([work, "check", path], check=True)
            original = read_work(path)["model.glb"]
        elif path.suffix.lower() == ".glb" and path.stat().st_size <= 32 * 1024 * 1024:
            original = path.read_bytes()
        else:
            raise ValueError("--same-model 需要原 GLB（≤ 32 MiB）或作品 ZIP 文件")
        if original != (src / "model.glb").read_bytes():
            raise ValueError("工作目录中的 model.glb 已改变，请复核保留项")
    forbidden = exclusions(work, src, args)
    cases = []
    for path in args.case:
        print(f"验证源目录 · {path}", flush=True)
        data = test_case(path)
        exclude = forbidden[path.resolve()]
        cases.append((path, data, exclude, replay(player, src, data, args, exclude)))
    dest.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=dest.parent) as temp:
        packed = Path(temp) / "work.zip"
        subprocess.run([work, "pack", src, packed], check=True)
        subprocess.run([work, "check", packed, "--strict"], check=True)
        if checked_manifest is not None and read_work(packed)["manifest.json"] != checked_manifest:
            raise ValueError("作品包中的清单与复核过的清单不一致")
        if original is not None:
            if original != read_work(packed)["model.glb"]:
                raise ValueError("打包后的 model.glb 有变化。请检查媒体嵌入及允许修改的范围")
            print("成品保留了原模型字节", flush=True)
        for path, data, exclude, reference in cases:
            print(f"验证作品包 · {path}", flush=True)
            if replay(player, packed, data, args, exclude) != reference:
                raise ValueError(f"{path} 目录与 ZIP 的回放不同")
        digest = sha256(packed.read_bytes()).hexdigest()
        with packed.open("rb") as staged, dest.open("xb") as output:
            shutil.copyfileobj(staged, output)
        if sha256(dest.read_bytes()).hexdigest() != digest:
            raise OSError("写入后的 ZIP 与已验证内容不同")
        print(f"{digest}  {dest}")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("source", type=Path)
    cli.add_argument("zip", type=Path)
    cli.add_argument("--tools", type=Path, required=True, help="包含 work 与 replay 的目录")
    cli.add_argument(
        "--case", type=Path, action="append", required=True, help="带 expect 的 JSONL，可多次使用"
    )
    cli.add_argument(
        "--same-model", type=Path, help="可选，要求工作目录与成品逐字节保留指定 GLB 或 ZIP 中的模型"
    )
    cli.add_argument(
        "--changes",
        nargs="+",
        metavar="VALUE",
        help="原清单或作品 ZIP，后接本次应当变化的全部 JSON Pointer。省略路径表示清单不变。",
    )
    cli.add_argument(
        "--absent",
        nargs=2,
        action="append",
        metavar=("CASE", "CLIP"),
        help="指定的 --case 中全程不应播放该片段，含叠加层。使用实际片段名，可重复。",
    )
    cli.add_argument("--size", type=int, default=96)
    cli.add_argument("--fps", type=int, choices=[30, 60, 120], default=60)
    cli.add_argument("--seed", type=int, default=9)
    cli.add_argument("--volume", type=int, default=70)
    try:
        finish(cli.parse_args())
    except (BadZipFile, OSError, TypeError, ValueError, subprocess.CalledProcessError) as err:
        cli.exit(1, f"成品复核未通过 · {err}\n")
