# /// script
# requires-python = ">=3.10"
# dependencies = ["pillow==12.0.0"]
# ///
"""Rebuilds the phone app's and the plugin's icons from the /rc mark in site/brand/.

    uv run tools/app-icons.py

The results are committed; run this only after the mark changes. The mark is cut free of the stray specks the original has
around it and stands in black on vermilion, the same at any hour, small enough for a round mask to keep. badge.png is the mark
alone, in white: Android draws only the shape of a notification's badge.
"""
from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
VERMILION, BLACK = (232, 75, 20), (20, 20, 18)  # --call and --on-call in web/look.css
ICONS = {"web/icon-192.png": 192, "web/icon-512.png": 512, "web/apple-touch-icon.png": 180, ".claude-plugin/icon.png": 1024}
WIDTH = 0.64  # of the icon; a maskable icon's safe zone is a circle 80% across


def mark():
    alpha = Image.open(ROOT / "site/brand/slash-rc.png").getchannel("A")
    solid = alpha.point(lambda v: 255 if v >= 128 else 0).filter(ImageFilter.MinFilter(11)).filter(ImageFilter.MaxFilter(17))
    clean = Image.composite(alpha, Image.new("L", alpha.size, 0), solid)
    return clean.crop(clean.point(lambda v: 255 if v >= 24 else 0).getbbox())


alpha = mark()
for name, size in ICONS.items():
    w = round(size * WIDTH)
    small = alpha.resize((w, round(w * alpha.height / alpha.width)), Image.LANCZOS)
    im = Image.new("RGB", (size, size), VERMILION)
    im.paste(Image.new("RGB", small.size, BLACK), ((size - small.width) // 2, (size - small.height) // 2), small)
    im.quantize(64).save(ROOT / name, optimize=True)
    print(f"{name}: {size}x{size}, {(ROOT / name).stat().st_size} bytes")

small = alpha.resize((92, round(92 * alpha.height / alpha.width)), Image.LANCZOS)
badge = Image.new("L", (96, 96), 0)
badge.paste(small, ((96 - small.width) // 2, (96 - small.height) // 2))
white = Image.new("L", (96, 96), 255)
Image.merge("LA", (white, badge)).save(ROOT / "web/badge.png", optimize=True)
print(f"web/badge.png: 96x96, {(ROOT / 'web/badge.png').stat().st_size} bytes")
