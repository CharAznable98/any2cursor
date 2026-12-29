"""Make a silent 960x540 movie of a short Any2Cursor input replay."""

import argparse
import bisect
import json
import math
import os
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image, ImageDraw, ImageFont

WIDTH, HEIGHT = 960, 540
DOWN = {"leftDown": 1, "middleDown": 4, "rightDown": 2, "1": 1, "25": 4, "3": 2}


def inputs(trace):
    x = y = None
    points, clicks = [], []
    for row in trace:
        x, y = row.get("x", x), row.get("y", y)
        if x is None or y is None:
            raise ValueError("首行需给出 x、y")
        points.append((row["t"], x, y))
        for event in row.get("events", []):
            if isinstance(event, str):
                words = event.split()
                if words == ["reset"]:
                    continue
                if len(words) != 6:
                    raise ValueError("事件缺少坐标，建议使用带 kind 的事件对象")
                kind, cx, cy = words[0], float(words[1]), float(words[2])
                at = float(words[5])
            else:
                kind, cx, cy = event["kind"], event.get("x", x), event.get("y", y)
                at = event.get("t", row["t"])
            if kind in DOWN:
                clicks.append((at, cx, cy, DOWN[kind]))
    clicks.sort(key=lambda item: item[0])
    return points, clicks


def capture(args, folder, trace):
    replay = args.tools.resolve() / ("replay.exe" if os.name == "nt" else "replay")
    cmd = [
        replay,
        "--json",
        args.work,
        "-",
        "--frames",
        folder,
        "--side",
        "384",
        "--size",
        str(args.size),
        "--fps",
        str(args.fps),
        "--all",
        "--seed",
        str(args.seed),
        "--volume",
        str(args.volume),
    ]
    for item in trace:
        item.pop("skipPixels", None)
    data = "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in trace).encode()
    rows = []
    with (folder / "trace").open("w+b") as log:
        subprocess.run(cmd, input=data, stdout=log, check=True)
        log.seek(0)
        held = 0
        for line in log:
            record = json.loads(line)
            if record["decisions"]:
                held = record["decisions"][-1]["buttons"]
            frame = {k: record[k] for k in ("t", "x", "y", "image", "prop")}
            frame["held"] = held
            rows.append(frame)
    return rows


def draw_buttons(draw, font, held, recent):
    for i, (key, bit) in enumerate((("L", 1), ("M", 4), ("R", 2))):
        button_left = 16 + 37 * i
        down = held & bit
        outline = "#7259de" if recent & bit else "#ccd3e0"
        draw.rounded_rectangle(
            (button_left, 10, button_left + 32, 38),
            8,
            fill="#6044cd" if down else "#fcfcff",
            outline="#6044cd" if down else outline,
            width=2,
        )
        draw.text(
            (button_left + 16, 24),
            key,
            font=font,
            anchor="mm",
            fill="#ffffff" if down else "#454868",
        )


def movie_frames(args, rows, points, clicks):
    # The replay emits a square centered on the actor. The native desktop
    # allocates a half-side of ceil(0.82 * size) DIP per host.rs.
    side = 2 * math.ceil(0.82 * args.size)
    bounds = [(x, y, 14) for _, x, y in points]
    bounds.extend((x, y, 14) for _, x, y, _ in clicks)
    for row in rows:
        bounds.append((row["x"], row["y"], side / 2))
        prop = row["prop"]
        if prop and prop.get("image"):
            bounds.append((prop["x"], prop["y"], prop["size"] / 2))
    left, top = [min(b[i] - b[2] for b in bounds) for i in (0, 1)]
    right, bottom = [max(b[i] + b[2] for b in bounds) for i in (0, 1)]
    scale = min((WIDTH - 96) / (right - left), (HEIGHT - 96) / (bottom - top), 3)

    center_x, center_y = (left + right) / 2, (top + bottom) / 2

    def screen(x, y):
        return (
            round(WIDTH / 2 + (x - center_x) * scale),
            round(HEIGHT / 2 + (y - center_y) * scale),
        )

    moments = [r["t"] for r in rows]
    cursor_times = [p[0] for p in points]
    click_times = [p[0] for p in clicks]
    font = ImageFont.load_default(size=16)
    # Inputs can arrive between ticks. Sample the last actual pose on the
    # movie clock instead of slowing the movie by encoding each event.
    count = math.ceil((moments[-1] - moments[0]) * args.fps / 1000 - 1e-7) + 1
    for frame in range(count):
        t = moments[0] + frame * 1000 / args.fps + 1e-6
        pose = rows[bisect.bisect_right(moments, t) - 1]
        canvas = Image.new("RGB", (WIDTH, HEIGHT), args.background)
        for sprite in (pose, pose["prop"]):
            if sprite and sprite.get("image"):
                x, y = screen(sprite["x"], sprite["y"])
                edge = max(1, round(sprite.get("size", side) * scale))
                with Image.open(sprite["image"]) as src:
                    image = src.resize((edge, edge), Image.Resampling.LANCZOS)
                    canvas.paste(image, (x - edge // 2, y - edge // 2), image)
        draw = ImageDraw.Draw(canvas, "RGBA")
        _, x, y = points[bisect.bisect_right(cursor_times, t) - 1]
        index = bisect.bisect_right(click_times, t) - 1
        recent = 0
        while index >= 0:
            at, cx, cy, button = clicks[index]
            phase = (t - at) / 310
            if phase >= 1:
                break
            recent |= button
            draw.circle(
                screen(cx, cy),
                10 + round(phase * 22),
                outline=(111, 80, 225, round(220 * (1 - phase))),
                width=3,
            )
            index -= 1
        draw.circle(screen(x, y), 9, fill="#6851d9", outline="#ffffff", width=3)
        if clicks and not args.no_buttons:
            draw_buttons(draw, font, pose["held"], recent)
        yield canvas.tobytes()


def preview(args):
    if args.output.exists() or args.output.suffix.lower() != ".mp4":
        raise ValueError("请指定新的 MP4 路径")
    if not shutil.which("ffmpeg"):
        raise ValueError("需要支持 libx264 的 FFmpeg")
    trace = [json.loads(s) for s in args.trace.read_text("utf-8").splitlines() if s.strip()]
    points, clicks = inputs(trace)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=args.output.parent) as temp:
        folder = Path(temp).resolve()
        rows = capture(args, folder, trace)
        result = folder / "preview.mp4"
        cmd = [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-s",
            f"{WIDTH}x{HEIGHT}",
            "-r",
            str(args.fps),
            "-i",
            "-",
            "-an",
            "-c:v",
            "libx264",
            "-crf",
            "16",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            "-metadata",
            "title=Any2Cursor · 无声输入回放",
            result,
        ]
        with subprocess.Popen(cmd, stdin=subprocess.PIPE) as encoder:
            with encoder.stdin as pipe:
                for pixels in movie_frames(args, rows, points, clicks):
                    pipe.write(pixels)
            if encoder.wait():
                raise ValueError("视频编码失败")
        with result.open("rb") as src, args.output.open("xb") as dst:
            shutil.copyfileobj(src, dst)
    print(f"无声输入回放 · {args.output}")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("work", type=Path)
    cli.add_argument("trace", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--tools", type=Path, required=True)
    cli.add_argument("--size", type=int, default=96)
    cli.add_argument("--fps", type=int, choices=[30, 60, 120], default=60)
    cli.add_argument("--seed", type=int, default=9)
    cli.add_argument("--volume", type=int, default=70)
    cli.add_argument("--background", default="#edf1fa")
    cli.add_argument("--no-buttons", action="store_true", help="不显示左、中、右键的按住状态")
    try:
        preview(cli.parse_args())
    except (OSError, TypeError, KeyError, ValueError, subprocess.CalledProcessError) as err:
        cli.exit(1, f"未生成演示 · {err}\n")
