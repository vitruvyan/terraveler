#!/usr/bin/env python3
"""The years a probe spent in orbit round one planet, from JPL Horizons.

Writes data/tours/<name>.json: the whole path, thinned until a cubic through
what is left is still true to a few thousandths of its distance; the far end of
each turn; and the stops, with what was measured there. Each stop has a file of
its own beside it: the meeting minute by minute, seen from the moon that was met,
or from the planet where it was the planet.

    python3 scripts/build_tour.py
"""
import calendar, json, math, pathlib, re, time

from build_flybys import between, iso, nearest, utc
from fit_moon_elements import cross, dot, unit, vectors

ROOT = pathlib.Path(__file__).resolve().parent.parent
CASSINI, HUYGENS, SATURN = -82, -150, 699
# The record ends where the craft did, in the air of Saturn: the last signal it
# sent left it in this minute (received at 11:55:46, 83 minutes later; NASA).
# Horizons counts on a clock 69 seconds ahead of UTC.
FIRST, LAST = "2004-05-15", "2017-09-15 10:33"
# What the stops are about: Horizons id and mean radius in km (IAU 2015). Saturn's
# is that of its equator.
BODIES = {"saturn": (SATURN, 60268), "titan": (606, 2574.7), "enceladus": (602, 252.1),
          "iapetus": (608, 734.3), "phoebe": (609, 106.5)}
# Two that are not round, which is what "above" has to know: half-axes toward the
# planet, along the orbit and toward the pole (IAU 2015). The passes of Enceladus
# were so low that its four kilometres count, and it shares Saturn's axis to within
# a degree. The same figures are in lib/tours.ts.
SHAPE, POLE = {"saturn": (60268, 60268, 54364), "enceladus": (256.6, 251.4, 248.3)}, (0.085478, 0.462463, 0.882508)

# key, body met, first and last day to look for the meeting in, hours told before
# and after it. A stage that tells two meetings has its own key after the slash.
STOPS = [
    ("phoebe", "phoebe", "2004-06-11", "2004-06-13", 6, 6),
    ("arrival", "saturn", "2004-06-30", "2004-07-02", 7, 7),
    ("huygens", "titan", "2005-01-13", "2005-01-16", 12, 8),
    ("enceladus-south", "enceladus", "2005-07-13", "2005-07-15", 6, 6),
    ("titan-lakes", "titan", "2006-07-21", "2006-07-23", 6, 6),
    ("iapetus", "iapetus", "2007-09-09", "2007-09-12", 10, 10),
    ("plume/2008", "enceladus", "2008-10-09", "2008-10-10", 4, 4),
    ("earth", "saturn", "2013-07-19", "2013-07-21", 3.5, 5.5),
    ("plume/2015", "enceladus", "2015-10-28", "2015-10-29", 4, 4),
    ("finale/dive", "saturn", "2017-04-25", "2017-04-27", 7, 7),
    ("finale/end", "saturn", "2017-09-14", LAST, 9, 0),
]
# Not a meeting but a look back. The hour given for the picture, 21:27 (Wikipedia,
# The Day the Earth Smiled), has to be Earth's: in its own time Cassini was not in
# the shadow until after 22:00. The light took 80.4 minutes, and this is when it came.
LOOKED = {"earth": "2013-07-19T22:47:25Z"}
# When Huygens did touch the ground, in its own time, from the reconstruction made
# after the mission (Wikipedia, Timeline of Cassini-Huygens).
TOUCHED = "2005-01-14T11:38:11Z"
# Phoebe has no circle in data/moons.json to stand on for the rest of the tour:
# its orbit is the least like one. So its place is kept for the whole approach.
APPROACH = ("2004-05-15", "2004-08-01")


def above(body, r, moon):
    """Height over the ground, or over Saturn's clouds, at the point below."""
    away = math.hypot(*r)
    if body not in SHAPE:
        return away - BODIES[body][1]
    toward = [-c for c in moon] if any(moon) else cross(POLE, (0, 0, 1))
    side = unit(cross(POLE, toward))
    axes = (cross(side, POLE), side, POLE)
    return away - 1 / math.sqrt(sum((dot(r, axis) / away / half) ** 2 for axis, half in zip(axes, SHAPE[body])))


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
    fine = [("2004-06-30", "2004-07-03", "10m"), ("2017-04-22", LAST, "10m"), ("2017-09-15 10:00", LAST, "1m")]
    years = [FIRST] + [f"{y}-01-01" for y in range(2005, 2018)] + [LAST]
    rows = {}
    for a, b in zip(years, years[1:]):
        rows.update((round(r[0], 6), r) for r in vectors(CASSINI, SATURN, a, b, "1h"))
    for a, b, step in fine:
        rows.update((round(r[0], 6), r) for r in vectors(CASSINI, SATURN, a, b, step))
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
    for key, body, first, last, before, after in STOPS:
        centre, _ = BODIES[body]
        fine = vectors(CASSINI, centre, first, last, "1m")
        if key in LOOKED:
            at = calendar.timegm(time.strptime(LOOKED[key], "%Y-%m-%dT%H:%M:%SZ"))
        else:
            # Where it was still coming nearer when the record ends, its end.
            at = (nearest(fine) or [utc(fine[-1][0])])[0]
        r = between(flat(fine, at), 0)
        moon = (0, 0, 0) if body == "saturn" else [-c for c in vectors(SATURN, centre, iso(at)[:16].replace("T", " "), iso(at + 60)[:16].replace("T", " "), "1m")[0][1]]
        near = min(fine, key=lambda row: abs(utc(row[0]) - at))
        stops.append({"key": key, "body": body, "at": iso(at), "km": round(math.hypot(*r)),
                      "above_km": round(above(body, r, moon)), "km_s": round(math.hypot(*near[2]), 2)})
        print(stops[-1])
        ride(stops[-1], at, before, after)

    save("cassini-saturn", {
        "_source": "JPL Horizons vectors, seen from Saturn's centre, ecliptic J2000, by scripts/build_tour.py. "
                   "Seconds from `start`, UTC; km; km/s.",
        "start_ms": round(start * 1000), "stops": stops,
        "turns": [round(x) for x in turns], "craft": short(kept, 0, 3),
    })


def burn(rows):
    """First and last minute of an engine firing. Left alone a craft keeps the sum
    of its speed and its height; this one lost it at every minute of a stretch."""
    mu, j2, radius = 37931206.2, 0.01629, BODIES["saturn"][1]
    def energy(row):
        far = math.hypot(*row[1])
        up = dot(row[1], POLE) / far
        return dot(row[2], row[2]) / 2 - mu / far * (1 - j2 * (radius / far) ** 2 * (3 * up * up - 1) / 2)
    held = [energy(row) for row in rows]
    lost = [i for i in range(len(rows) - 1) if held[i + 1] - held[i] < -0.03]
    return rows[lost[0]], rows[lost[-1] + 1]


def ride(stop, at, before, after):
    key, body = stop["key"], stop["body"]
    centre, radius = BODIES[body]
    day = lambda s: iso(s)[:16].replace("T", " ")
    a, b = at - before * 3600, at + after * 3600 + 60
    seen = vectors(CASSINI, centre, day(a), day(b) if after else LAST, "1m")
    origin = utc(seen[0][0])
    out = {
        "_source": f"JPL Horizons vectors by scripts/build_tour.py: the craft seen from the centre of {body}, and {body} "
                   "from Saturn's, ecliptic J2000. Seconds from `start`, UTC; km; km/s.",
        "body": body, "radius_km": radius, "start_ms": round(origin * 1000),
        # Round the planet the distances are long and the heights told are short.
        "craft": short(thin(flat(seen, origin), lambda r: 0.2 + (0.00001 if body == "saturn" else 0.0002) * r), 1, 5),
    }
    if body == "phoebe":
        out["moon"] = short(thin(flat(vectors(centre, SATURN, *APPROACH, "3h"), origin), lambda r: 50), 0, 5)
    elif body != "saturn":
        out["moon"] = short(thin(flat(vectors(centre, SATURN, day(a), day(b), "10m"), origin), lambda r: 2), 0, 5)
    if key == "arrival":
        out["burn"] = [iso(utc(row[0])) for row in burn(seen)]
        print("engine on", out["burn"])
    if key in LOOKED:
        # What was looked at, and what the planet hid.
        for name, target in (("earth", 399), ("sun", 10)):
            out[name] = short(flat(vectors(target, SATURN, day(a), day(b), "2h"), origin), 0, 5)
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
    save(f"cassini-{key.replace('/', '-')}", out)


def save(name, out):
    text = json.dumps(out, indent=1)
    text = re.sub(r"\[\s+(-?[\d.][^\[\]]*?)\s+\]", lambda m: "[" + re.sub(r"\s+", " ", m[1]) + "]", text)
    (ROOT / "data/tours").mkdir(exist_ok=True)
    (ROOT / "data/tours" / f"{name}.json").write_text(text + "\n")


if __name__ == "__main__":
    main()
