#!/usr/bin/env python3
"""Record how a probe went past a planet, for the stage of a voyage that tells it.

One file per flyby, data/flybys/<voyage>-<planet>.json, which the app
reads and nobody edits by hand. In it, from JPL Horizons and seen from the
planet's centre (ecliptic J2000): the probe's own path and speed, where each
moon really was, and the moments worth stopping at. Between two rows the app
runs a cubic through both positions and both speeds; `error_km` is the most
that misses Horizons by, measured on times that are not in the file.

  python3 scripts/build_flybys.py

To add one, add a line to FLYBYS and the file to lib/flybys.ts.
"""
import json, math, re, time

from fit_moon_elements import CENTRES, MOONS, ROOT, dot, vectors

# voyage, Horizons id, planet, first day, last day
FLYBYS = [("voyager-2", -32, "jupiter", "1979-07-06", "1979-07-13"),
          ("voyager-2", -32, "saturn", "1981-08-23", "1981-08-29"),
          ("voyager-2", -32, "uranus", "1986-01-22", "1986-01-27"),
          ("voyager-2", -32, "neptune", "1989-08-23", "1989-08-28")]

# Where the planet's rings lie: the pole of its equator, ecliptic J2000.
RING_POLE = {"saturn": (0.085478, 0.462463, 0.882508)}

# Horizons counts in TDB, which runs ahead of UTC by 42.184 seconds from the
# first of these days and by one second more from each of the others.
LEAPS = """
1972-01-01 1972-07-01 1973-01-01 1974-01-01 1975-01-01 1976-01-01
1977-01-01 1978-01-01 1979-01-01 1980-01-01 1981-07-01 1982-07-01
1983-07-01 1985-07-01 1988-01-01 1990-01-01 1991-01-01 1992-07-01
1993-07-01 1994-07-01 1996-01-01 1997-07-01 1999-01-01 2006-01-01
2009-01-01 2012-07-01 2015-07-01 2017-01-01
""".split()


def utc(jd):
    """Seconds since 1970, UTC."""
    seconds = (jd - 2440587.5) * 86400
    day = time.strftime("%Y-%m-%d", time.gmtime(seconds))
    if day < LEAPS[0]:
        raise ValueError(f"{day}: before 1972 UTC was kept another way")
    return seconds - 41.184 - sum(since <= day for since in LEAPS)


def between(rows, t):
    """Position at t, by the same cubic as lib/flybys.ts."""
    i = max(0, min(len(rows) - 2, sum(r[0] <= t for r in rows) - 1))
    a, b = rows[i], rows[i + 1]
    h = b[0] - a[0]
    s = (t - a[0]) / h
    return [(1 + 2*s) * (1-s)**2 * a[k] + s * (1-s)**2 * h * a[k+3]
            + s*s * (3 - 2*s) * b[k] + s*s * (s-1) * h * b[k+3] for k in (1, 2, 3)]


def iso(t):
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(round(t)))


def worst(rows, check, start):
    return max(math.dist(between(rows, utc(jd) - start), r) for jd, r, _ in check
               if rows[0][0] <= utc(jd) - start <= rows[-1][0])


def nearest(check, other=None):
    """When, and how far, two things were nearest, on a fine grid and a parabola."""
    gaps = [math.dist(r, other[i][1] if other else (0, 0, 0)) ** 2 for i, (_, r, _) in enumerate(check)]
    i = min(range(len(gaps)), key=gaps.__getitem__)
    if not 0 < i < len(gaps) - 1:
        return None  # it was nearer before or after the days told here
    a, b, c = gaps[i-1:i+2]
    off = (a - c) / (2 * (a - 2*b + c))
    step = check[1][0] - check[0][0]
    return utc(check[i][0] + off * step), math.sqrt(b - (a - c) * off / 4)


def main():
    for voyage, probe, planet, first, last in FLYBYS:
        centre = CENTRES[planet]
        coarse = vectors(probe, centre, first, last, "2h")
        fine = vectors(probe, centre, first, last, "5m")
        start = utc(coarse[0][0])
        middle, km = nearest(fine)
        # Every two hours on the way, every half hour while the path bends, and
        # every ten minutes where it bends most: Neptune was rounded in an hour.
        rows = [r for i, r in enumerate(fine)
                if i % next(n for n, hours in ((2, 3), (6, 18), (24, 1e9)) if abs(utc(r[0]) - middle) < hours * 3600) == 0]
        solar = {round(jd, 6): math.hypot(*v) for jd, _, v in vectors(probe, 10, first, last, "10m")}
        craft = [[round(utc(jd) - start, 3), *(round(x, 1) for x in r), *(round(x, 5) for x in v),
                  round(solar[round(jd, 6)], 3)] for jd, r, v in rows]
        errors = [worst(craft, fine, start)]
        moments = [{"at": iso(middle), "km": round(km)}]
        pole = RING_POLE.get(planet)
        if pole:
            for (j0, r0, _), (j1, r1, _) in zip(fine, fine[1:]):
                a, b = dot(r0, pole), dot(r1, pole)
                if a * b < 0 and abs(utc(j0) - middle) < 18 * 3600:
                    f = a / (a - b)
                    at = [x + (y - x) * f for x, y in zip(r0, r1)]
                    moments.append({"at": iso(utc(j0 + (j1 - j0) * f)), "km": round(math.hypot(*at)), "rings": True})
        moons = {}
        for key, (home, _, target, _, _) in MOONS.items():
            if home != planet:
                continue
            seen = vectors(target, centre, first, last, "5m")
            moons[key] = [[round(utc(jd) - start, 3), *(round(x, 1) for x in r), *(round(x, 5) for x in v)]
                          for jd, r, v in seen[::24]]
            errors.append(worst(moons[key], seen, start))
            met = nearest(fine, seen)
            if met:
                moments.append({"at": iso(met[0]), "km": round(met[1]), "moon": key})
        moments.sort(key=lambda m: m["at"])
        for m in moments:
            print(voyage, m)
        print("error, km", [round(e, 1) for e in errors], len(craft), "rows")
        out = {
            "_source": "JPL Horizons vectors, seen from the planet's centre, ecliptic J2000, by scripts/build_flybys.py. "
                       "Seconds from `start`, UTC; km; km/s; for the probe, last, its speed round the Sun.",
            "voyage": voyage, "planet": planet, "start": iso(start), "start_ms": round(start * 1000),
            "error_km": math.ceil(max(errors)), "moments": moments, "craft": craft, "moons": moons,
        }
        text = json.dumps(out, indent=1)
        # A row to a line: the numbers are read by nobody, the diff by somebody.
        text = re.sub(r"\[\s+(-?[\d.][^\[\]]*?)\s+\]", lambda m: "[" + re.sub(r"\s+", " ", m[1]) + "]", text)
        (ROOT / "data/flybys" / f"{voyage}-{planet}.json").write_text(text + "\n")


if __name__ == "__main__":
    main()
