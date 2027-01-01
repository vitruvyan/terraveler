#!/usr/bin/env python3
"""Fit Pluto's and Ceres's orbits to JPL Horizons, and sample the planets.

JPL's table of approximate elements (lib/planet-ephemeris.ts) stops at Neptune.
This gives the two dwarf planets of the map the same thing in the same form:
six elements and their rates per century, ecliptic J2000, for 1800 to 2050.

Writes data/dwarf-elements.json, and the vectors the tests check every body
against, test/fixtures/horizons-planets.json. Nobody edits either by hand.

  python3 scripts/fit_dwarf_elements.py
"""
import json

import numpy as np

from fit_moon_elements import J2000, ROOT, vectors, write

AU = 149597870.7
FIRST, LAST = "1800-01-05", "2050-12-20"
DWARFS = {"ceres": ("1;", [2.77, 0.076, 10.6, 160.0, 153.9, 80.3], 4.604),
          "pluto": ("9", [39.5, 0.249, 17.1, 238.9, 224.1, 110.3], 247.9)}
PLANETS = {"mercury": 199, "venus": 299, "earth": 399, "mars": 499,
           "jupiter": 5, "saturn": 6, "uranus": 7, "neptune": 8}


def place(p, days):
    """Heliocentric ecliptic position, au. p: a e I L peri node, then rates."""
    T = days / 36525
    a, e, inc, L, peri, node = (p[i] + p[i + 6] * T for i in range(6))
    M = np.radians(np.mod(L - peri + 180, 360) - 180)
    E = M + e * np.sin(M)
    for _ in range(12):
        E = E - (E - e * np.sin(E) - M) / (1 - e * np.cos(E))
    x, y = a * (np.cos(E) - e), a * np.sqrt(1 - e * e) * np.sin(E)
    w, n, i = np.radians(peri - node), np.radians(node), np.radians(inc)
    cw, sw, cn, sn, ci, si = np.cos(w), np.sin(w), np.cos(n), np.sin(n), np.cos(i), np.sin(i)
    return np.stack([(cw*cn - sw*sn*ci)*x + (-sw*cn - cw*sn*ci)*y,
                     (cw*sn + sw*cn*ci)*x + (-sw*sn + cw*cn*ci)*y,
                     sw*si*x + cw*si*y], axis=1)


def refine(p, days, want, free=12):
    """Gauss-Newton with a numerical Jacobian, distances relative to the Sun's.
    `free` 6 holds the rates still, for a stretch too short to show them."""
    weight = 1 / np.linalg.norm(want, axis=1, keepdims=True)
    step = np.array([1e-5, 1e-6, 1e-4, 1e-4, 1e-4, 1e-4] * 2)
    for _ in range(40):
        miss = ((want - place(p, days)) * weight).ravel()
        J = np.stack([((place(p + step * (k == np.arange(12)), days) - place(p, days)) * weight).ravel() / step[k]
                      for k in range(free)], axis=1)
        change = np.linalg.lstsq(J, miss, rcond=1e-9)[0]
        p = p + np.pad(change, (0, 12 - free))
        if np.max(np.abs(change)) < 1e-7:
            break
    return p


def degrees_off(a, b):
    c = np.sum(a * b, axis=1) / np.linalg.norm(a, axis=1) / np.linalg.norm(b, axis=1)
    return np.degrees(np.arccos(np.clip(c, -1, 1)))


def main():
    out, fixture = {}, {}
    for key, (target, guess, years) in DWARFS.items():
        rows = vectors(target, 10, FIRST, LAST, "40d")
        days = np.array([jd - J2000 for jd, _, _ in rows])
        want = np.array([r for _, r, _ in rows]) / AU
        p = np.array(guess + [0, 0, 0, 0, 0, 0], float)
        p[9] = 36000 / years
        # From the middle outward, so the mean longitude never slips a turn.
        best = None
        for L in range(0, 360, 15):
            q = p.copy(); q[3] = L
            near = abs(days) < 2500
            miss = degrees_off(place(q, days[near]), want[near]).max()
            if best is None or miss < best[0]:
                best = (miss, q)
        p = best[1]
        for reach, free in ((9000, 6), (30000, 6), (1e9, 12)):
            near = abs(days) < reach
            p = refine(p, days[near], want[near], free)
        off = degrees_off(place(p, days), want).max()
        far = np.abs(np.linalg.norm(place(p, days), axis=1) / np.linalg.norm(want, axis=1) - 1).max()
        out[key] = {"elements": [round(float(v), 8) for v in p[:6]], "per_century": [round(float(v), 8) for v in p[6:]],
                    "error_deg": round(float(off) + 0.05, 1), "error_distance": round(float(far) + 0.0005, 3)}
        out[key]["elements"][3] = round(out[key]["elements"][3] % 360, 8)
        print(key, out[key], flush=True)
    for key, target in {**PLANETS, **{k: v[0] for k, v in DWARFS.items()}}.items():
        # Nine years between samples; no date here is one the fit was given.
        fixture[key] = [[round(jd, 1)] + [round(c / AU, 6) for c in r]
                        for jd, r, _ in vectors(target, 10, "1803-03-02", "2050-01-01", "9131d")]
    write("dwarf-elements.json", {
        "_source": "Keplerian elements and rates per century, ecliptic J2000, fitted to JPL Horizons heliocentric "
                   "vectors, 1800 to 2050, by scripts/fit_dwarf_elements.py. Order: semi-major axis (au), "
                   "eccentricity, inclination, mean longitude, longitude of perihelion, longitude of the node (degrees).",
        "_error": "Largest angle seen from the Sun, and largest share of the distance, over those years.",
        "bodies": out,
    })
    path = ROOT / "test" / "fixtures" / "horizons-planets.json"
    path.write_text(json.dumps({"_source": "JPL Horizons, heliocentric, ecliptic J2000, au: [julian day, x, y, z]. "
                                           "Written by scripts/fit_dwarf_elements.py.", "vectors": fixture}) + "\n")


if __name__ == "__main__":
    main()
