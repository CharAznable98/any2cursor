"""Check painted pixels, including native font metrics and alignment enums."""
from pathlib import Path
from PIL import Image

shots = Path("desktop/release/publish/shots")
welcome = Image.open(shots / "welcome.png").convert("RGB")
settings = Image.open(shots / "settings.png").convert("RGB")
assert welcome.width == settings.width, (welcome.size, settings.size)
scale = welcome.width / 968
assert scale in (1, 1.25, 1.5, 1.75, 2), ("unexpected display scale", welcome.size)
# Windows captures the client area. AppKit includes the title bar and a
# one-point separator over the top row of the content view. The visible
# screen height can change between launches as the Dock adjusts.
first_row = next(y for y in range(round(70 * scale)) if welcome.getpixel((100, y)) == (250, 250, 255))
y0 = max(0, first_row - round(scale))
w = 968
for name, image in [("welcome", welcome), ("settings", settings)]:
    height = round((image.height - y0) / scale)
    assert 580 <= height <= 704, (name, w, height)
    print(name, "client area", w, height, "scale", scale)
h = round((welcome.height - y0) / scale)


def bounds(image, box, select):
    l, t, r, b = box
    area = image.crop((l * scale, y0 + t * scale, r * scale, y0 + b * scale))
    mask = area.convert("L").point(lambda v: 255 if select(v) else 0)
    rect = mask.getbbox()
    assert rect, ("missing content", box)
    a, c, d, f = [v / scale for v in rect]
    return (l + a, t + c, l + d, t + f)


def centered(name, image, box, x, y, min_width, select=lambda v: v < 175):
    a, b, c, d = bounds(image, box, select)
    print(name, a, b, c, d)
    assert c - a >= min_width and d - b >= 10, (name, "clipped or missing")
    assert abs((a + c) / 2 - x) <= 3, (name, "horizontal alignment")
    assert abs((b + d) / 2 - y) <= 4, (name, "vertical alignment")


top = (h - 300) // 2 - 9
centered("illustration", welcome, (0, top, w, top + 148), 484, top + 75, 150, lambda v: v < 232)
centered("title", welcome, (0, top + 155, w, top + 199), 484, top + 178, 204)
centered("hint", welcome, (0, top + 200, w, top + 232), 484, top + 215, 205)
centered("button", welcome, (0, top + 245, w, top + 307), 484, top + 277, 178)
centered("label", welcome, (400, top + 258, 568, top + 296), 484, top + 277, 52, lambda v: v > 200)
assert welcome.crop((8 * scale, welcome.height - 56 * scale, welcome.width - 8 * scale, welcome.height - 4 * scale)).getextrema() == (
    (250, 250), (250, 250), (255, 255)), "unexpected footer"
centered("work", settings, (38, 92, 354, 128), 196, 111, 75)
centered("pause", settings, (835, 17, 936, 50), 886, 34, 48, lambda v: v > 200)
right = bounds(settings, (841, 226, 937, 250), lambda v: v < 164)[2]
assert abs(right - 926) <= 3, ("right alignment", right)
# Check that the preview contains the actual character, not a blank surface.
preview = settings.crop((85 * scale, y0 + 180 * scale, 297 * scale, y0 + 329 * scale))
assert preview.convert("L").getextrema()[0] < 80, "character was not drawn"
