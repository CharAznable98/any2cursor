"""Measure the panel preview and wait for its asynchronous first frame on macOS."""
import subprocess
import sys
import time
from pathlib import Path

from PIL import Image


def client_top(welcome, scale):
    # Windows captures the client area. AppKit includes the title bar and a
    # one-point separator over the top row of the content view.
    first = next(y for y in range(round(70 * scale)) if welcome.getpixel((100, y)) == (250, 250, 255))
    return max(0, first - round(scale))


def preview_colors(image, scale, y0):
    preview = image.crop((85 * scale, y0 + 180 * scale, 297 * scale, y0 + 329 * scale))
    colors = preview.getcolors(preview.width * preview.height)
    gold = sum(n for n, (r, g, b) in colors if r > 200 and g > 150 and r > b + 35 and g > b + 12)
    dark = sum(n for n, (r, g, b) in colors if max(r, g, b) < 80)
    return gold, dark, preview.width * preview.height * .02


def capture(window, output):
    welcome = Image.open(output.with_name("welcome.png")).convert("RGB")
    scale = welcome.width / 968
    y0 = client_top(welcome, scale)
    start = time.monotonic()
    while True:
        subprocess.run(["screencapture", "-x", "-o", "-l", window, output], check=True, timeout=5)
        gold, dark, minimum = preview_colors(Image.open(output).convert("RGB"), scale, y0)
        elapsed = time.monotonic() - start
        print(f"{output} at {elapsed:.2f}s: gold {gold}, dark {dark}", flush=True)
        # Stop on either character. check.py must still reject the wrong one.
        if max(gold, dark) > minimum:
            return
        if elapsed >= 10:
            raise TimeoutError(f"No preview appeared in {output}")
        time.sleep(.4)


if __name__ == "__main__":
    capture(sys.argv[1], Path(sys.argv[2]))
