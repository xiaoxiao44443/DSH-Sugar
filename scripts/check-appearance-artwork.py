"""Verify packaged appearance artwork. Requires Pillow; no Android build or device needed.

Optional --source-root checks that the approved PNGs were only resized/encoded,
including exact alpha and composited pixels over both dark and light backgrounds.
"""
from argparse import ArgumentParser
from pathlib import Path
import hashlib

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
DRAWABLE = ROOT / "app/src/main/res/drawable-nodpi"
ASSETS = ROOT / "app/src/main/assets/sugar-appearance"
ARTWORK = (
    ("joy-phone-badge-v2.png", DRAWABLE / "mobile_mascot_joy_badge.webp", (384, 384), True, 300_000),
    ("joy-phone-panel-v3.png", DRAWABLE / "mobile_mascot_joy_phone.webp", (384, 512), True, 400_000),
    ("joy-peek-v2-generated.png", DRAWABLE / "mobile_mascot_joy_peek.webp", (512, 256), True, 300_000),
    ("joy-cover.png", ASSETS / "joy-cover.webp", (1024, 379), False, 700_000),
)


def composite(image, color):
    image = image.convert("RGBA")
    return Image.alpha_composite(Image.new("RGBA", image.size, color), image).convert("RGB").tobytes()


def check(source_root=None):
    for source, path, size, transparent, byte_limit in ARTWORK:
        with Image.open(path) as image:
            image.load()
            assert image.format == "WEBP", f"{path.name}: must be WebP"
            assert image.size == size, f"{path.name}: wrong packaged dimensions {image.size}"
            assert path.stat().st_size <= byte_limit, f"{path.name}: unexpectedly large payload"
            if transparent:
                assert "A" in image.getbands(), f"{path.name}: missing alpha"
                low, high = image.getchannel("A").getextrema()
                assert low == 0 and high >= 250, f"{path.name}: broken transparent/opaque range"
                assert sum(image.getchannel("A").histogram()[1:255]) > 0, f"{path.name}: lost smooth alpha"
            else:
                assert "A" not in image.getbands() or image.getchannel("A").getextrema() == (255, 255), \
                    f"{path.name}: cover must be opaque"
            if source_root is not None:
                with Image.open(source_root / source) as approved:
                    approved.thumbnail((max(size), max(size)), Image.Resampling.LANCZOS)
                    approved = approved.convert("RGBA" if transparent else "RGB")
                    assert approved.size == image.size, f"{path.name}: approved composition changed"
                    if transparent:
                        assert approved.getchannel("A").tobytes() == image.getchannel("A").tobytes(), \
                            f"{path.name}: alpha changed during encoding"
                    for background in ("#181824", "#ffffff"):
                        assert composite(approved, background) == composite(image, background), \
                            f"{path.name}: visible pixels changed over {background}"
    classic = ASSETS / "classic-cover.webp"
    original = DRAWABLE / "mobile_mascot_phone.webp"
    assert hashlib.sha256(classic.read_bytes()).digest() == hashlib.sha256(original.read_bytes()).digest(), \
        "classic-cover.webp must preserve the existing illustration without cropping or stretching"
    print("PASS appearance artwork: dimensions, payload limits, transparency, classic source" +
          (", and approved-source pixels on dark/light backgrounds" if source_root is not None else ""))


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--source-root", type=Path, help="Directory holding the four approved Joy PNGs")
    check(parser.parse_args().source_root)
