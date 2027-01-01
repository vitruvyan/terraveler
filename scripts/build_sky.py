#!/usr/bin/env python3
"""Pack the real sky for the orrery: naked-eye stars and constellation figures.

Reads three files of d3-celestial (github.com/ofrohn/d3-celestial, data/, BSD-3):
stars.6.json, constellations.lines.json and constellations.json. Writes

  public/sky/stars.bin            8 bytes a star, brightest first, little-endian:
                                  ra and dec as int16 (90 degrees = 16384),
                                  magnitude + 2 and B-V + 1 as uint16 hundredths
  public/sky/constellations.json  the lines, and a name with its place for each

Positions are J2000 right ascension and declination, turned into the map's own
frame (ecliptic J2000) by lib/sky.ts. Sources and terms: public/sky/CREDITS.md.

  python3 scripts/build_sky.py <folder with the three files>
"""
import json, pathlib, struct, sys

OUT = pathlib.Path(__file__).resolve().parent.parent / "public" / "sky"


def main(folder):
    read = lambda name: json.loads((pathlib.Path(folder) / name).read_text())["features"]
    OUT.mkdir(exist_ok=True)
    stars = sorted(read("stars.6.json"), key=lambda s: s["properties"]["mag"])
    turn = lambda deg: max(-32768, min(32767, round(deg / 90 * 16384)))
    packed = b""
    for s in stars:
        ra, dec = s["geometry"]["coordinates"]
        # Two stars have no measured colour: they are drawn white.
        colour = float(s["properties"]["bv"] or 0.4)
        packed += struct.pack("<hhHH", turn(ra), turn(dec), round((s["properties"]["mag"] + 2) * 100),
                              round((max(-1, colour) + 1) * 100))
    (OUT / "stars.bin").write_bytes(packed)
    trim = lambda p: [round(p[0], 2), round(p[1], 2)]
    figures = {
        "lines": [[trim(p) for p in run] for f in read("constellations.lines.json") for run in f["geometry"]["coordinates"]],
        "names": [[f["properties"]["name"], *trim(f["geometry"]["coordinates"]), int(f["properties"]["rank"])]
                  for f in read("constellations.json")],
    }
    (OUT / "constellations.json").write_text(json.dumps(figures, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(len(stars), "stars,", len(packed), "bytes;", len(figures["names"]), "names")


if __name__ == "__main__":
    main(sys.argv[1])
