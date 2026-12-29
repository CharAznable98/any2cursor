"""Copy a validated Any2Cursor ZIP to a new workspace without re-exporting the model."""

import argparse
import os
import subprocess
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from zipfile import BadZipFile, ZipFile

LIMITS = {"manifest.json": 64 * 1024, "model.glb": 32 * 1024 * 1024}


def read_work(archive):
    """Read two fixed data blobs. The caller uses the target player for format validation."""
    with archive.open("rb") as src:
        payload = src.read(33 * 1024 * 1024 + 1)
    if len(payload) > 33 * 1024 * 1024:
        raise ValueError("作品 ZIP 超过 33 MiB")
    with ZipFile(BytesIO(payload)) as data:
        if sorted(data.namelist()) != sorted(LIMITS):
            raise ValueError("作品 ZIP 根目录只应有 manifest.json 和 model.glb")
        result = {}
        for name, maximum in LIMITS.items():
            info = data.getinfo(name)
            if not 1 <= info.file_size <= maximum or info.orig_filename != name:
                raise ValueError(f"{name} 大小或路径不符")
            result[name] = data.read(info)
        return result


def copy(archive, dest, tools):
    if archive.suffix.lower() != ".zip" or not archive.is_file():
        raise ValueError("请选择原作品 ZIP")
    if dest.exists() or dest.is_symlink():
        raise FileExistsError(f"请为工作副本选择新目录，保留 {dest}")
    work = tools.resolve() / ("work.exe" if os.name == "nt" else "work")
    subprocess.run([work, "check", archive], check=True)
    blobs = read_work(archive)
    dest.mkdir(parents=True, exist_ok=False)
    for name, blob in blobs.items():
        with (dest / name).open("xb") as out:
            out.write(blob)
        print(f"{sha256(blob).hexdigest()}  {dest / name}")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("archive", type=Path)
    cli.add_argument("directory", type=Path, help="尚不存在的工作目录")
    cli.add_argument("--tools", type=Path, required=True)
    opt = cli.parse_args()
    try:
        copy(opt.archive, opt.directory, opt.tools)
    except (BadZipFile, OSError, ValueError, subprocess.CalledProcessError) as err:
        cli.exit(1, f"工作副本创建失败 · {err}\n")
