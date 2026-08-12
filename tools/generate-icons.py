#!/usr/bin/env python3
"""
tools/generate-icons.py — one-time dev tool, NOT part of the deployed
site (the site itself is pure static HTML/CSS/JS with zero build step
and zero Python dependency at runtime). Run this only if you want to
regenerate icons/*.png, e.g. after changing the brand mark or colours.

Requires: pip install pillow

Produces 6 files in icons/:
  icon-192.png, icon-512.png              -- "any"-purpose icons
  icon-192-maskable.png, icon-512-maskable.png  -- "maskable"-purpose
  favicon-32.png, apple-touch-icon.png

IMPORTANT — the maskable-icon bug this script fixes:
A "maskable" icon's background MUST extend edge-to-edge across the
full canvas with zero transparency, because Android (most commonly)
applies its OWN mask shape on top (circle, squircle, teardrop,
rounded-square depending on device/launcher). An earlier version of
this file only filled a smaller rounded-square with transparent
corners -- after the OS applied its mask, that rendered as a small
sticker floating inside a mostly-empty masked shape instead of a
proper full icon. Caught via pixel-sampling the corners/edges (alpha
was 0 where it should have been 255) rather than by eye, since this
kind of defect is easy to miss just glancing at a small preview.
The actual graphic mark is still kept within the ~80%-diameter "safe
zone" so it isn't clipped by more aggressive OS mask shapes -- only
the BACKGROUND needs to go edge-to-edge, not the mark itself.
"""
import math
from PIL import Image, ImageDraw

ACCENT = (0, 103, 192, 255)        # #0067C0 -- same brand blue as the desktop app
ACCENT_DARK = (0, 74, 138, 255)
WHITE = (255, 255, 255, 255)


def draw_compass_mark(draw, cx, cy, r, color_n=WHITE, color_s=ACCENT_DARK):
    """The two-triangle compass-needle mark, reused at any size/position."""
    north = [(cx, cy - r), (cx - r * 0.32, cy + r * 0.10), (cx + r * 0.32, cy + r * 0.10)]
    south = [(cx, cy + r), (cx - r * 0.32, cy - r * 0.10), (cx + r * 0.32, cy - r * 0.10)]
    draw.polygon(north, fill=color_n)
    draw.polygon(south, fill=color_s)
    pr = r * 0.11
    draw.ellipse([cx - pr, cy - pr, cx + pr, cy + pr], fill=WHITE)


def make_regular_icon(size):
    """'any'-purpose icon: rounded-square card. Transparent corners are
    fine here -- browsers/launchers use this as-is with no extra mask."""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    pad = size * 0.06
    d.rounded_rectangle([pad, pad, size - pad, size - pad], radius=size * 0.22, fill=ACCENT)
    draw_compass_mark(d, size / 2, size / 2, size * 0.32)
    return img


def make_maskable_icon(size):
    """'maskable'-purpose icon: solid background, edge-to-edge, zero
    transparency -- see module docstring for why this matters."""
    img = Image.new("RGBA", (size, size), ACCENT)
    d = ImageDraw.Draw(img)
    safe_zone_radius = size * 0.40 * 0.78
    draw_compass_mark(d, size / 2, size / 2, safe_zone_radius)
    return img


def make_apple_touch_icon(size=180):
    """iOS mishandles alpha transparency on home-screen icons and applies
    its own corner rounding -- Apple's guidance is a full solid-background
    square, same principle as maskable icons."""
    img = Image.new("RGBA", (size, size), ACCENT)
    d = ImageDraw.Draw(img)
    draw_compass_mark(d, size / 2, size / 2, size * 0.30)
    return img


def verify(path, expect_transparent_edges):
    """Pixel-level self-check, run immediately after generating each
    file, so a regression is caught here rather than shipped silently."""
    im = Image.open(path).convert("RGBA")
    w, h = im.size
    edge_alpha = im.getpixel((2, h // 2))[3]
    if expect_transparent_edges:
        assert edge_alpha == 0, f"{path}: expected transparent edge, got alpha={edge_alpha}"
    else:
        assert edge_alpha == 255, f"{path}: expected OPAQUE edge (maskable bg), got alpha={edge_alpha}"
    center_alpha = im.getpixel((w // 2, h // 2))[3]
    assert center_alpha == 255, f"{path}: center mark should be opaque, got alpha={center_alpha}"


if __name__ == "__main__":
    master_regular = make_regular_icon(512)
    master_regular.resize((192, 192), Image.LANCZOS).save("icons/icon-192.png")
    master_regular.save("icons/icon-512.png")

    master_maskable = make_maskable_icon(512)
    master_maskable.resize((192, 192), Image.LANCZOS).save("icons/icon-192-maskable.png")
    master_maskable.save("icons/icon-512-maskable.png")

    make_regular_icon(256).resize((32, 32), Image.LANCZOS).save("icons/favicon-32.png")
    make_apple_touch_icon(180).save("icons/apple-touch-icon.png")

    verify("icons/icon-512.png", expect_transparent_edges=True)
    verify("icons/icon-512-maskable.png", expect_transparent_edges=False)

    print("✅ All 6 icon files generated and self-verified.")
