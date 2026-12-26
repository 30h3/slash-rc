# /// script
# requires-python = ">=3.10"
# dependencies = ["pillow==12.0.0", "fonttools==4.60.1", "brotli==1.2.0"]
# ///
"""Rebuilds the site's fonts and marks from the originals in brand/.

    uv run site/tools/assets.py

The results are committed, so building the site needs Node only. Run this after changing a file in brand/.

- Fonts: the supplied subsets (renamed derivatives of IBM Plex Sans and DM Mono, SIL OFL 1.1) repacked as WOFF2. Same
  glyphs, same names, no change to the outlines. fonts/coverage.json lists the characters each one has; the build
  refuses text they can't show.
- Mark: cut free of the stray specks the original has around it, set in the exact brand colour, trimmed, scaled down and
  stored as a lossless PNG (one colour, 256 levels of transparency).
"""
import json
from pathlib import Path

from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFilter

SITE = Path(__file__).resolve().parent.parent
BRAND, FONTS, IMAGES = SITE / "brand", SITE / "src" / "fonts", SITE / "src" / "images"
VERMILION, PAPER = (232, 75, 20), (247, 245, 239)


def fonts():
    coverage = {}
    for name in ("panel-reference-regular", "panel-reference-bold", "panel-mono-regular"):
        font = TTFont(BRAND / f"{name}.woff")
        font.flavor = "woff2"
        out = FONTS / f"{name}.woff2"
        font.save(out)
        coverage[name] = "".join(chr(c) for c in sorted(font.getBestCmap()))
        print(f"{out.relative_to(SITE)}: {out.stat().st_size} bytes, {len(coverage[name])} characters")
    (FONTS / "coverage.json").write_text(json.dumps(coverage, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def mark_alpha():
    alpha = Image.open(BRAND / "slash-rc.png").getchannel("A")
    # Shapes narrower than 11 pixels are specks, not letters. What survives, grown back with a margin, is the mask.
    solid = alpha.point(lambda v: 255 if v >= 128 else 0).filter(ImageFilter.MinFilter(11)).filter(ImageFilter.MaxFilter(17))
    clean = Image.composite(alpha, Image.new("L", alpha.size, 0), solid)
    return clean.crop(clean.point(lambda v: 255 if v >= 24 else 0).getbbox())


def flat(alpha, path):
    """One colour with 256 levels of transparency: a palette PNG, lossless and tiny."""
    im = Image.new("P", alpha.size)
    im.putdata(list(alpha.getdata()))
    im.putpalette(list(VERMILION) * 256)
    im.save(path, transparency=bytes(range(256)), optimize=True)
    print(f"{path.relative_to(SITE)}: {im.width}x{im.height}, {path.stat().st_size} bytes")


def on_paper(alpha, size, inset, path):
    w = round(size * (1 - 2 * inset))
    small = alpha.resize((w, round(w * alpha.height / alpha.width)), Image.LANCZOS)
    im = Image.new("RGB", (size, size), PAPER)
    im.paste(Image.new("RGB", small.size, VERMILION), ((size - small.width) // 2, (size - small.height) // 2), small)
    im.quantize(64).save(path, optimize=True)
    print(f"{path.relative_to(SITE)}: {size}x{size}, {path.stat().st_size} bytes")


def favicon():
    # The slash alone: three letters don't survive 16 pixels.
    slash = [(20, 2), (27, 2), (12, 30), (5, 30)]
    (IMAGES / "favicon.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="#e84b14" d="M20 2h7L12 30H5Z"/></svg>\n')
    big = Image.new("L", (32 * 16, 32 * 16), 0)
    ImageDraw.Draw(big).polygon([(x * 16, y * 16) for x, y in slash], fill=255)
    a = big.resize((32, 32), Image.LANCZOS)
    im = Image.new("RGBA", (32, 32), VERMILION + (0,))
    im.putalpha(a)
    im.save(IMAGES / "favicon.ico", sizes=[(16, 16), (32, 32)])
    print(f"src/images/favicon.ico: {(IMAGES / 'favicon.ico').stat().st_size} bytes")


def main():
    IMAGES.mkdir(parents=True, exist_ok=True)
    fonts()
    alpha = mark_alpha()
    print(f"mark: trimmed to {alpha.width}x{alpha.height}")
    flat(alpha.resize((192, round(192 * alpha.height / alpha.width)), Image.LANCZOS), IMAGES / "mark.png")
    on_paper(alpha, 180, 0.14, IMAGES / "apple-touch-icon.png")
    favicon()


main()
