#!/usr/bin/env python3
"""Orbis, the mark of the atlas.

The medieval T-O map: the world as a disc, its three lands parted by a T of
sea, inside the ring of the ocean. The T is the name's own initial, and with
its flared ends it also reads as a lighthouse, the tower and its two beams.

The drawing is this script. It writes both cuts to public/brand/, the favicon
to app/icon.svg and the path data components/Mark.tsx draws. Change a number
here and run it again; never edit one of those paths by hand.

  display cut  the ocean ring and a flared T; from 32px up
  small cut    no ring, a wider and plain T; below 32px
"""
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
C = 128
INK, BRASS_ON_DARK = "#2B2117", "#D8B25C"


def chord(r, y):
    return math.sqrt(r * r - (y - C) ** 2)


def display():
    ro, ri = 120, 106          # the ocean ring
    r = 92                     # the disc the lands are cut from
    g, fl, yb = 14, 9, 92      # width of the sea, its flare, top of the T's bar
    y1, y2, h = yb, yb + g, g / 2
    yt, yl = y1 - fl, y2 + fl
    yf = C + math.sqrt(r * r - (h + fl) ** 2)
    ring = (f"M{C-ro} {C}A{ro} {ro} 0 1 1 {C+ro} {C}A{ro} {ro} 0 1 1 {C-ro} {C}Z"
            f"M{C-ri} {C}A{ri} {ri} 0 1 0 {C+ri} {C}A{ri} {ri} 0 1 0 {C-ri} {C}Z")
    top = (f"M{C-chord(r, yt):.2f} {yt}A{r} {r} 0 0 1 {C+chord(r, yt):.2f} {yt}"
           f"L{C+40} {y1}L{C-40} {y1}Z")
    left = (f"M{C-chord(r, yl):.2f} {yl}L{C-40} {y2}L{C-h:g} {y2}L{C-h:g} {yf-26:.2f}"
            f"L{C-h-fl:g} {yf:.2f}A{r} {r} 0 0 1 {C-chord(r, yl):.2f} {yl}Z")
    right = (f"M{C+chord(r, yl):.2f} {yl}L{C+40} {y2}L{C+h:g} {y2}L{C+h:g} {yf-26:.2f}"
             f"L{C+h+fl:g} {yf:.2f}A{r} {r} 0 0 0 {C+chord(r, yl):.2f} {yl}Z")
    return ring + top + left + right


def small():
    r, g, yb = 116, 22, 92
    y1, y2, h = yb, yb + g, g / 2
    yf = C + math.sqrt(r * r - h * h)
    top = f"M{C-chord(r, y1):.2f} {y1}A{r} {r} 0 0 1 {C+chord(r, y1):.2f} {y1}Z"
    left = (f"M{C-chord(r, y2):.2f} {y2}L{C-h:g} {y2}L{C-h:g} {yf:.2f}"
            f"A{r} {r} 0 0 1 {C-chord(r, y2):.2f} {y2}Z")
    right = (f"M{C+chord(r, y2):.2f} {y2}L{C+h:g} {y2}L{C+h:g} {yf:.2f}"
             f"A{r} {r} 0 0 0 {C+chord(r, y2):.2f} {y2}Z")
    return top + left + right


def svg(title, path, style=""):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" role="img" aria-labelledby="t">'
            f'<title id="t">{title}</title>{style}'
            f'<path class="m" fill="{INK}" fill-rule="evenodd" d="{path}"/></svg>\n')


def main():
    d, s = display(), small()
    (ROOT / "components/markPaths.ts").write_text(
        "/* Written by art/orbis.py. Do not edit: change the drawing there and run it again. */\n"
        f'export const MARK_DISPLAY = "{d}";\n'
        f'export const MARK_SMALL = "{s}";\n')
    (ROOT / "public/brand/orbis.svg").write_text(svg("Terraveler, Orbis", d))
    (ROOT / "public/brand/orbis-small.svg").write_text(svg("Terraveler, Orbis", s))
    dark = f"<style>@media (prefers-color-scheme: dark){{.m{{fill:{BRASS_ON_DARK}}}}}</style>"
    (ROOT / "app/icon.svg").write_text(svg("Terraveler", s, dark))


if __name__ == "__main__":
    main()
