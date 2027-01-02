#!/usr/bin/env python3
"""The years a probe spent in orbit round one planet, from JPL Horizons.

Writes data/tours/<name>.json: the whole path, thinned until a cubic through
what is left is still true to a few thousandths of its distance; the far end of
each turn; and the stops, with what was measured there. Each stop has a file of
its own beside it: the meeting minute by minute, seen from the moon that was met.

    python3 scripts/build_tour.py
"""
import json, math, pathlib, re

from build_flybys import between, iso, nearest, utc
from fit_moon_elements import vectors

ROOT = pathlib.Path(__file__).resolve().parent.parent
CASSINI, HUYGENS, SATURN = -82, -150, 699
# The record ends where the craft did, in the air of Saturn.
FIRST, LAST = "2004-05-15", "2017-09-15 10:30"
# The moons the stops are about: Horizons id, mean radius in km (IAU 2015).
MOONS = {"titan": (606, 2574.7), "enceladus": (602, 252.1)}

# key, moon met, first and last day to look for the meeting in.
STOPS = [
    ("huygens", "titan", "2005-01-13", "2005-01-16"),
    ("enceladus-south", "enceladus", "2005-07-13", "2005-07-15"),
]
# When Huygens did touch the ground, in its own time, from the reconstruction made
# after the mission (Wikipedia, Timeline of Cassini-Huygens).
TOUCHED = "2005-01-14T11:38:11Z"
# Hours told before and after the closest approach.
RIDES = {"huygens": (12, 8), "enceladus-south": (6, 6)}


def thin(rows, slack):
    """Keep as few rows as a cubic through them can do with: the longest step
    each time whose worst miss stays inside `slack(distance)`."""
    kept, i = [rows[0]], 0
    while i < len(rows) - 1:
        step = 1
        for n in (2, 3, 4, 6, 8, 12, 16, 24, 36, 48, 72, 96):
            if i + n >= len(rows):
                break
            ends = [rows[i], rows[i + n]]
            if any(math.dist(between(ends, r[0]), r[1:4]) > slack(math.hypot(*r[1:4])) for r in rows[i+1:i+n]):
                break
            step = n
        i += step
        kept.append(rows[i])
    return kept


def flat(rows, start):
    return [[round(utc(jd) - start, 3), *r, *v] for jd, r, v in rows]


def short(rows, km, speed):
    return [[round(r[0]), *(round(x, km) for x in r[1:4]), *(round(x, speed) for x in r[4:7])] for r in rows]


def path():
    """Hourly, and every ten minutes where an hour is a sixth of a turn: the
    arrival, and the last orbits inside the rings."""
    fine = [("2004-06-30", "2004-07-03"), ("2017-04-22", LAST)]
    years = [FIRST] + [f"{y}-01-01" for y in range(2005, 2018)] + [LAST]
    rows = {}
    for a, b in zip(years, years[1:]):
        rows.update((round(r[0], 6), r) for r in vectors(CASSINI, SATURN, a, b, "1h"))
    for a, b in fine:
        rows.update((round(r[0], 6), r) for r in vectors(CASSINI, SATURN, a, b, "10m"))
    return [rows[k] for k in sorted(rows)]


def main():
    whole = path()
    start = utc(whole[0][0])
    seen = flat(whole, start)
    kept = thin(seen, lambda r: 60 + 0.0015 * r)
    far = [math.hypot(*r[1:4]) for r in seen]
    turns = [seen[i][0] for i in range(1, len(far) - 1) if far[i] > far[i-1] and far[i] >= far[i+1]]
    print(len(seen), "rows,", len(kept), "kept,", len(turns), "turns")

    stops = []
    for key, body, first, last in STOPS:
        centre, radius = MOONS[body]
        fine = vectors(CASSINI, centre, first, last, "1m")
        at, away = nearest(fine)
        speed = math.hypot(*min(fine, key=lambda r: abs(utc(r[0]) - at))[2])
        stops.append({"key": key, "body": body, "at": iso(at), "km": round(away),
                      "above_km": round(away - radius), "km_s": round(speed, 2)})
        print(stops[-1])
        ride(key, body, at, centre, radius)

    save("cassini-saturn", {
        "_source": "JPL Horizons vectors, seen from Saturn's centre, ecliptic J2000, by scripts/build_tour.py. "
                   "Seconds from `start`, UTC; km; km/s.",
        "start_ms": round(start * 1000), "stops": stops,
        "turns": [round(x) for x in turns], "craft": short(kept, 0, 3),
    })


def ride(key, body, at, centre, radius):
    before, after = RIDES[key]
    day = lambda s: iso(s)[:16].replace("T", " ")
    a, b = at - before * 3600, at + after * 3600
    origin = utc(vectors(CASSINI, centre, day(a), day(b), "1m")[0][0])
    craft = flat(vectors(CASSINI, centre, day(a), day(b), "1m"), origin)
    moon = flat(vectors(centre, SATURN, day(a), day(b), "10m"), origin)
    out = {
        "_source": f"JPL Horizons vectors by scripts/build_tour.py: the craft seen from the centre of {body}, and {body} "
                   "from Saturn's, ecliptic J2000. Seconds from `start`, UTC; km; km/s.",
        "body": body, "radius_km": radius, "start_ms": round(origin * 1000),
        "craft": short(thin(craft, lambda r: 0.2 + 0.0002 * r), 1, 5),
        "moon": short(thin(moon, lambda r: 2), 0, 5),
    }
    if key == "huygens":
        # Horizons holds the descent as it was predicted on 6 January 2005, not
        # as it was flown. Once down it goes on at the height of the ground to the
        # end of the record: the first minute there is where the descent ends.
        lander = flat(vectors(HUYGENS, centre, day(a), "2005-01-14 12:06", "1m"), origin)
        high = [math.hypot(*r[1:4]) for r in lander]
        lander = lander[:next(i for i, h in enumerate(high) if h < high[-1] + 0.01) + 1]
        out["lander"] = short(thin(lander, lambda r: 0.2 + 0.0002 * r), 1, 5)
        out["lander_predicted"] = True
        out["lander_touched"] = TOUCHED
    print(key, {k: len(v) for k, v in out.items() if isinstance(v, list)})
    save(f"cassini-{key}", out)


def save(name, out):
    text = json.dumps(out, indent=1)
    text = re.sub(r"\[\s+(-?[\d.][^\[\]]*?)\s+\]", lambda m: "[" + re.sub(r"\s+", " ", m[1]) + "]", text)
    (ROOT / "data/tours").mkdir(exist_ok=True)
    (ROOT / "data/tours" / f"{name}.json").write_text(text + "\n")


if __name__ == "__main__":
    main()
