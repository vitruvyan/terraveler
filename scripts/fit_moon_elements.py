#!/usr/bin/env python3
"""Fit the moons of the orrery to JPL Horizons, and measure a probe's passes.

Writes two files, which the app reads and nobody edits by hand:

  data/moons.json             one circular orbit per moon, in ecliptic J2000
  data/probe-moon-passes.json when and how near each probe passed each moon

A moon here is a circle: mean distance, pole, phase and rate. `error_deg` is
the largest angle between that circle and Horizons over the fitted years, so
the cost of the simplification is on record beside the number it affects.

  python3 scripts/fit_moon_elements.py            both files
  python3 scripts/fit_moon_elements.py --passes   only the probe passes

To add a probe, add it to PROBES. Horizons asks for one request at a time.
"""
import csv, io, json, math, pathlib, sys, time, urllib.parse, urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
API = "https://ssd.jpl.nasa.gov/api/horizons.api"
J2000 = 2451545.0
FIRST, LAST = "1977-01-01", "2030-01-01"

# key: (planet, name, Horizons id, centre, mean radius in km)
MOONS = {
    "moon": ("earth", "Moon", 301, 399, 1737.4),
    "phobos": ("mars", "Phobos", 401, 499, 11.1),
    "deimos": ("mars", "Deimos", 402, 499, 6.2),
    "io": ("jupiter", "Io", 501, 599, 1821.5),
    "europa": ("jupiter", "Europa", 502, 599, 1560.8),
    "ganymede": ("jupiter", "Ganymede", 503, 599, 2631.2),
    "callisto": ("jupiter", "Callisto", 504, 599, 2410.3),
    "mimas": ("saturn", "Mimas", 601, 699, 198.2),
    "enceladus": ("saturn", "Enceladus", 602, 699, 252.1),
    "tethys": ("saturn", "Tethys", 603, 699, 531.0),
    "dione": ("saturn", "Dione", 604, 699, 561.4),
    "rhea": ("saturn", "Rhea", 605, 699, 763.5),
    "titan": ("saturn", "Titan", 606, 699, 2574.8),
    "iapetus": ("saturn", "Iapetus", 608, 699, 734.3),
    "ariel": ("uranus", "Ariel", 701, 799, 578.9),
    "umbriel": ("uranus", "Umbriel", 702, 799, 584.7),
    "titania": ("uranus", "Titania", 703, 799, 788.9),
    "oberon": ("uranus", "Oberon", 704, 799, 761.4),
    "miranda": ("uranus", "Miranda", 705, 799, 235.8),
    "triton": ("neptune", "Triton", 801, 899, 1352.6),
}
CENTRES = {"earth": 399, "mars": 499, "jupiter": 599, "saturn": 699, "uranus": 799, "neptune": 899}

# Mimas and Tethys hold each other in a resonance: Mimas runs up to 44 degrees
# ahead of its mean place and as far behind it, over some seventy years. No
# steady rate can follow that, so these two carry one slow swing as well.
SWINGING = {"mimas", "tethys"}

# slug: (Horizons id, [(planet, first day, last day), ...])
PROBES = {
    "voyager-2": (-32, [
        ("jupiter", "1979-07-07", "1979-07-12"),
        ("saturn", "1981-08-23", "1981-08-29"),
        ("uranus", "1986-01-22", "1986-01-27"),
        ("neptune", "1989-08-23", "1989-08-28"),
    ]),
}


def vectors(target, centre, start, stop, step):
    """[(julian day, position km, velocity km/s)], ecliptic J2000."""
    query = {
        "format": "text", "COMMAND": f"'{target}'", "CENTER": f"'500@{centre}'",
        "EPHEM_TYPE": "'VECTORS'", "START_TIME": f"'{start}'", "STOP_TIME": f"'{stop}'",
        "STEP_SIZE": f"'{step}'", "REF_PLANE": "'ECLIPTIC'", "REF_SYSTEM": "'ICRF'",
        "VEC_TABLE": "'2'", "VEC_CORR": "'NONE'", "OUT_UNITS": "'KM-S'",
        "CSV_FORMAT": "'YES'", "OBJ_DATA": "'NO'",
    }
    for wait in (2, 6, None):
        try:
            with urllib.request.urlopen(f"{API}?{urllib.parse.urlencode(query)}", timeout=60) as reply:
                text = reply.read().decode()
            break
        except OSError:  # a dropped connection, not a refusal
            if wait is None:
                raise
            time.sleep(wait)
    if "$$SOE" not in text:
        raise SystemExit(f"Horizons refused {target}@{centre}: {text[-600:]}")
    body = text.split("$$SOE")[1].split("$$EOE")[0].strip()
    rows = []
    for row in csv.reader(io.StringIO(body)):
        n = [float(v) for v in row[2:8]]
        rows.append((float(row[0]), n[:3], n[3:]))
    return rows


def dot(a, b): return sum(x * y for x, y in zip(a, b))
def cross(a, b): return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]
def unit(a):
    m = math.sqrt(dot(a, a))
    return [x / m for x in a]


def line(xs, ys):
    """Least squares: value at 0, slope."""
    mx, my = sum(xs) / len(xs), sum(ys) / len(ys)
    slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sum((x - mx) ** 2 for x in xs)
    return my - slope * mx, slope


def solve(rows, ys):
    """Least squares by the normal equations; the columns here are few."""
    n = len(rows[0])
    m = [[sum(r[i] * r[j] for r in rows) for j in range(n)] + [sum(r[i] * y for r, y in zip(rows, ys))]
         for i in range(n)]
    for i in range(n):
        p = max(range(i, n), key=lambda k: abs(m[k][i]))
        m[i], m[p] = m[p], m[i]
        for k in range(n):
            if k != i:
                f = m[k][i] / m[i][i]
                m[k] = [a - f * b for a, b in zip(m[k], m[i])]
    return [m[i][n] / m[i][i] for i in range(n)]


def swing_fit(samples):
    """phase, rate, and a slow swing: amplitude, period, phase at J2000."""
    samples = samples[::6]
    best = None
    for tenths in range(600, 801, 2):  # the period, in tenths of a year
        w = 2 * math.pi / (tenths / 10 * 365.25)
        rows = [[1, d / 1e4, math.cos(w * d), math.sin(w * d)] for d, _ in samples]
        c = solve(rows, [a for _, a in samples])
        miss = sum((dot(row, c) - a) ** 2 for row, (_, a) in zip(rows, samples))
        if best is None or miss < best[0]:
            best = (miss, c, tenths / 10)
    _, c, years = best
    return c[0], c[1] / 1e4, (math.hypot(c[2], c[3]), years * 365.25, math.atan2(c[3], c[2]))


def frame(pole):
    """Zero of phase: the vernal equinox, laid into the orbit's own plane."""
    k = pole[0]
    u = unit([1 - k * pole[0], -k * pole[1], -k * pole[2]])
    return u, cross(pole, u)


def fit(target, centre, swinging=False):
    # Close together first, to learn the rate; then across the years, where
    # the rate says how many whole turns went by between two samples.
    near = vectors(target, centre, "2003-06-01", "2003-06-11", "20m")
    far = vectors(target, centre, FIRST, LAST, "9d")
    poles = [unit(cross(r, v)) for _, r, v in far]
    days = [jd - J2000 for jd, _, _ in far]
    raw = [line([d / 36525 for d in days], [p[i] for p in poles]) for i in range(3)]
    def pole_at(d): return unit([c + s * d / 36525 for c, s in raw])

    def angle(d, r):
        u, w = frame(pole_at(d))
        return math.atan2(dot(r, w), dot(r, u))

    def unwrap(rows, rate=None):
        out, last_d = [], None
        for jd, r, _ in rows:
            d, a = jd - J2000, angle(jd - J2000, r)
            if out:
                guess = out[-1][1] + (rate or 0) * (d - last_d)
                a += 2 * math.pi * round((guess - a) / (2 * math.pi))
            out.append((d, a))
            last_d = d
        return out

    _, rate = line(*zip(*unwrap(near)))
    # Refine over ever longer spans, so no turn is miscounted. Period known to
    # a part in a few thousand would already lose Phobos in nine days.
    mid = min(range(len(far)), key=lambda i: abs(far[i][0] - J2000 - 1250))
    month = vectors(target, centre, "2003-06-01", "2003-09-01", "6h")
    _, rate = line(*zip(*unwrap(month, rate)))
    for reach in (20, 80, 320, len(far)):
        span = far[max(0, mid - reach): mid + reach]
        phase, rate = line(*zip(*unwrap(span, rate)))
    swing = None
    if swinging:
        phase, rate, swing = swing_fit(unwrap(far, rate))
    worst = 0
    for jd, r, _ in far:
        d = jd - J2000
        pole = pole_at(d)
        u, w = frame(pole)
        a = phase + rate * d
        if swing:
            a += swing[0] * math.cos(2 * math.pi * d / swing[1] - swing[2])
        model = [math.cos(a) * x + math.sin(a) * y for x, y in zip(u, w)]
        worst = max(worst, math.degrees(math.acos(max(-1, min(1, dot(model, unit(r)))))))
    mean = sum(math.sqrt(dot(r, r)) for _, r, _ in far) / len(far)
    return {
        "a_km": round(mean),
        "pole": [round(c, 6) for c, _ in raw],
        "pole_per_century": [round(s, 6) for _, s in raw],
        "phase_deg": round(math.degrees(phase) % 360, 3),
        "deg_per_day": round(math.degrees(rate), 7),
        **({"swing": {"deg": round(math.degrees(swing[0]), 3), "period_days": round(swing[1]),
                      "phase_deg": round(math.degrees(swing[2]), 3)}} if swing else {}),
        "error_deg": round(worst, 1),
    }


def iso(jd):
    seconds = round((jd - 2440587.5) * 86400 / 60) * 60
    return time.strftime("%Y-%m-%dT%H:%MZ", time.gmtime(seconds))


def closest(probe, centre, first, last):
    rows = vectors(probe, centre, first, last, "2m")
    i = min(range(len(rows)), key=lambda k: dot(rows[k][1], rows[k][1]))
    assert 0 < i < len(rows) - 1, "closest approach lies outside the dates given"
    # Straight-line refinement inside the two-minute step.
    jd, r, v = rows[i]
    dt = -dot(r, v) / dot(v, v)
    at = [x + y * dt for x, y in zip(r, v)]
    return jd + dt / 86400, math.sqrt(dot(at, at))


def main():
    if "--passes" not in sys.argv:
        moons = {}
        for key, (planet, name, target, centre, radius) in MOONS.items():
            moons[key] = {"planet": planet, "name": name, "radius_km": radius, **fit(target, centre, key in SWINGING)}
            print(key, moons[key], flush=True)
        write("moons.json", {
            "_source": "Circular orbits fitted to JPL Horizons vectors (ecliptic J2000, planet-centred), "
                       f"{FIRST} to {LAST}, by scripts/fit_moon_elements.py. Mean radii: JPL Solar System "
                       "Dynamics, Planetary Satellite Physical Parameters.",
            "_error": "error_deg is the largest angle between the circle and Horizons over those years.",
            "moons": moons,
        })
    probes = {}
    for slug, (probe, visits) in PROBES.items():
        probes[slug] = []
        for planet, first, last in visits:
            jd, km = closest(probe, CENTRES[planet], first, last)
            visit = {"planet": planet, "closest": iso(jd), "km_from_centre": round(km), "moons": {}}
            for key, (home, _, target, _, _) in MOONS.items():
                if home != planet:
                    continue
                jd, km = closest(probe, target, first, last)
                visit["moons"][key] = {"closest": iso(jd), "km_from_centre": round(km)}
            probes[slug].append(visit)
            print(slug, visit, flush=True)
    write("probe-moon-passes.json", {
        "_source": "Closest approaches measured on JPL Horizons trajectories by scripts/fit_moon_elements.py. "
                   "Geometric, centre to centre, times in Horizons' own scale, TDB, which runs about a minute ahead of UTC.",
        "probes": probes,
    })


def write(name, value):
    (ROOT / "data" / name).write_text(json.dumps(value, indent=1) + "\n")


if __name__ == "__main__":
    main()
