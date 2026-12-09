#!/usr/bin/env python3
"""Sun Rose, the mark of the atlas. Run from the repository root:

    python3 art/sun-rose.py

It writes the two cuts to public/brand/, the favicon to app/icon.svg and the
path data the Mark component draws to components/markPaths.ts. The drawing is
this script: change a number here and run it again, never edit a path by hand.

The construction, on a 256 box centred on (128, 128), bearings clockwise from
north:

  - the sun is a disc of radius SUN inside a clear halo of radius HALO;
  - four cardinal points reach R1 and four ordinal points reach R2; each is a
    kite whose shoulders sit on the neighbouring 45-degree bearing, cut off
    where it meets the halo;
  - the shoulders are placed so every edge runs at a clean angle: 12 degrees
    off its axis for the cardinals, 30 degrees off the horizontal or vertical
    for the ordinals;
  - the display cut prints only the half of each point that a chart would
    shade, and the eye finishes the star; the small cut prints both halves,
    because under 32 px half a point is a hair.
"""
import math
from pathlib import Path

C, R1, R2, HALO, SUN = 128.0, 125.0, 84.0, 40.0, 26.0
Q1 = 30.99                              # cardinal shoulder radius: edge 12 degrees off the axis
Q2 = 0.42265 * R2 / math.sqrt(2)        # ordinal shoulder radius: edge at 30 degrees
INK = "#2B2117"

def polar(r, deg):
    a = math.radians(deg)
    return (C + r * math.sin(a), C - r * math.cos(a))

def fmt(p):
    return f"{p[0]:.2f} {p[1]:.2f}"

def on_halo(p, q):
    """Where the edge p -> q crosses the halo."""
    px, py, dx, dy = p[0] - C, p[1] - C, q[0] - p[0], q[1] - p[1]
    a, b, c = dx * dx + dy * dy, 2 * (px * dx + py * dy), px * px + py * py - HALO * HALO
    t = (-b - math.sqrt(b * b - 4 * a * c)) / (2 * a)
    return (p[0] + t * dx, p[1] + t * dy)

def half(bearing, reach, shoulder, side):
    tip, corner, foot = polar(reach, bearing), polar(shoulder, bearing + side * 45), polar(HALO, bearing)
    sweep = 0 if side > 0 else 1
    return f"M{fmt(foot)}L{fmt(tip)}L{fmt(on_halo(tip, corner))}A{HALO:g} {HALO:g} 0 0 {sweep} {fmt(foot)}Z"

def points(sides):
    out = [half(b, R1, Q1, s) for b in (0, 90, 180, 270) for s in sides]
    out += [half(b, R2, Q2, s) for b in (45, 135, 225, 315) for s in sides]
    return "".join(out)

DISPLAY, SMALL = points((+1,)), points((+1, -1))
SUN_DISC = f'<circle cx="{C:g}" cy="{C:g}" r="{SUN:g}"/>'

def svg(d, title, fill=INK, style=""):
    cls = ' class="m"' if style else ""
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" role="img" aria-labelledby="t">'
            f'<title id="t">{title}</title>{style}<g fill="{fill}"{cls}>{SUN_DISC}<path d="{d}"/></g></svg>\n')

root = Path(__file__).resolve().parent.parent
(root / "public/brand/sun-rose.svg").write_text(svg(DISPLAY, "Terraveler, Sun Rose"))
(root / "public/brand/sun-rose-small.svg").write_text(svg(SMALL, "Terraveler, Sun Rose, small cut"))
# The favicon stands on a ground the site does not choose, so it carries both brasses.
(root / "app/icon.svg").write_text(svg(SMALL, "Terraveler", fill="#A9772F",
    style="<style>@media (prefers-color-scheme: dark){.m{fill:#D8B25C}}</style>"))
(root / "components/markPaths.ts").write_text(
    "/* Written by art/sun-rose.py. Do not edit: change the drawing there and run it again. */\n"
    f"export const MARK_SUN = {{ cx: {C:g}, cy: {C:g}, r: {SUN:g} }};\n"
    f'export const MARK_DISPLAY = "{DISPLAY}";\n'
    f'export const MARK_SMALL = "{SMALL}";\n')
print("sun rose written")
