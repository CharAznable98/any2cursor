"""Inspect exported GLB clips with the Any2Cursor CPU renderer. Requires Pillow."""

import argparse
import json
import math
import os
import subprocess
from pathlib import Path

from PIL import Image, ImageDraw


def sheet(clips, options, render, dest):
    side = options.side
    cols, label = 6, 42
    height = side + label
    canvas = Image.new("RGB", (cols * side, height * 2 * len(clips)), "#182239")
    draw = ImageDraw.Draw(canvas)
    for index, clip in enumerate(clips):
        duration = clip["durationMs"]
        samples = [(duration * i / (cols - 1), options.yaw) for i in range(cols)]
        samples += [(duration * options.pose, deg) for deg in (0, 45, 90, 180, -90, -45)]
        lines = "".join(f"@{clip['index']}\t{at}\t{math.radians(yaw)}\t-\n" for at, yaw in samples)
        stream = subprocess.run(
            [render, options.model, str(side)],
            input=lines.encode(),
            stdout=subprocess.PIPE,
            check=True,
        ).stdout
        length = side * side * 4
        if len(stream) != len(samples) * length:
            raise ValueError("渲染输出不完整，请确认使用同版本的 render 和 work。")
        for i, (ms, yaw) in enumerate(samples):
            x, y = (i % cols) * side, (index * 2 + i // cols) * height
            title = f"@{clip['index']}   {yaw:g} deg"
            draw.text((x + 6, y + 3), title, fill="#a1bbed")
            draw.text((x + 6, y + 19), f"{ms:.1f} ms", fill="white")
            frame = Image.frombytes("RGBA", (side, side), stream[i * length : (i + 1) * length])
            draw.rectangle((x, y + label, x + side - 1, y + height - 1), fill=options.background)
            canvas.paste(frame, (x, y + label), frame)
    canvas.save(dest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path, help="model.glb")
    parser.add_argument("output", type=Path, help="新目录")
    parser.add_argument("--tools", type=Path, required=True, help="包含 work 与 render 的目录")
    parser.add_argument("--clip", action="append", help="片段名或 @索引，可多次使用")
    parser.add_argument("--side", type=int, default=160, help="格子像素边长")
    parser.add_argument("--pose", type=float, default=0.4, help="多角度取样时刻，0 到 1")
    parser.add_argument("--yaw", type=float, default=0, help="时间序列视角，度")
    parser.add_argument("--background", default="#eef1f8", help="背景颜色")
    args = parser.parse_args()
    if args.model.suffix.lower() != ".glb" or not 96 <= args.side <= 512:
        parser.error("请提供 GLB 文件，格子边长使用 96–512。")
    if not 0 <= args.pose <= 1 or not -360 <= args.yaw <= 360:
        parser.error("时刻或角度不在范围内。")
    ext = ".exe" if os.name == "nt" else ""
    tools = args.tools.resolve()
    data = subprocess.check_output([tools / ("work" + ext), "inspect", args.model])
    inventory = json.loads(data)
    lookup = {tag: c for c in inventory["clips"] for tag in [c["name"], f"@{c['index']}"]}
    if missing := set(args.clip or []) - lookup.keys():
        parser.error(f"未找到片段 {sorted(missing)}")
    clips = [lookup[k] for k in args.clip] if args.clip else inventory["clips"]
    print("只取样 GLB 原始片段。请再用完整作品回放核实视角、驱动与分层。")
    args.output.mkdir(parents=True, exist_ok=False)
    (args.output / "inventory.json").write_bytes(data)
    for start in range(0, len(clips), 3):
        group = clips[start : start + 3]
        path = args.output / f"sheet-{start // 3 + 1:02}.png"
        sheet(group, args, tools / ("render" + ext), path)
        print(path.name, " | ".join(f"@{c['index']} {c['name']}" for c in group))


if __name__ == "__main__":
    main()
