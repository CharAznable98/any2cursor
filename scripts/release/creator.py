"""Pack the standalone creator Skill or check it against the release checkout."""

import argparse
import re
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[2]
NAME = "any2cursor-creator"
SOURCE = ROOT / "skills" / NAME

# Never include an author's works, caches or experiments from the local directory.
FILES = (
    "SKILL.md",
    "agents/openai.yaml",
    "references/animation.md",
    "references/behavior.md",
    "references/delivery.md",
    "references/dialogue.md",
    "references/inventory.md",
    "references/modeling.md",
    "references/observations.md",
    "scripts/contact_sheet.py",
    "scripts/export_glb.py",
    "scripts/finish.py",
    "scripts/geometry.py",
    "scripts/preview.py",
    "scripts/rig_parts.py",
    "scripts/work_copy.py",
)


def sources():
    files = {SOURCE / name: name for name in FILES}
    files[ROOT / "LICENSE"] = "LICENSE"
    result = {}
    for path, name in files.items():
        if path.resolve() != path or not path.is_file():
            raise ValueError(f"Expected a regular file: {path}")
        data = path.read_bytes()
        if name.endswith(".py"):
            compile(data, name, "exec")
        if name.endswith(".md"):
            for link in re.findall(r"\]\(([^)]+)\)", data.decode("utf-8")):
                target = link.split("#", 1)[0]
                if (
                    target
                    and not target.startswith("https://")
                    and (path.parent / target).resolve() not in files
                ):
                    raise ValueError(f"Missing Skill reference: {name} -> {link}")
        result[f"{NAME}/{name}"] = data
    return result


def pack(output, files):
    with ZipFile(output, "x") as archive:
        for name, data in sorted(files.items()):
            info = ZipInfo(name, (2000, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)


def verify(output, files):
    with ZipFile(output) as archive:
        if sorted(archive.namelist()) != sorted(files):
            raise ValueError("Unexpected or missing Skill files")
        for item in archive.infolist():
            expected = files[item.filename]
            if (
                item.orig_filename != item.filename
                or item.external_attr >> 16 != 0o100644
                or item.file_size != len(expected)
                or archive.read(item) != expected
            ):
                raise ValueError(f"Skill differs from checkout: {item.filename}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["pack", "verify"])
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    content = sources()
    if args.action == "pack":
        pack(args.archive, content)
    verify(args.archive, content)
