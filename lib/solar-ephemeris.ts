/**
 * Where the bodies of the neutral map stand on any day — pure math.
 *
 * Kepler's ellipses, in three dimensions. Planets: E. M. Standish (JPL),
 * "Keplerian Elements for Approximate Positions of the Major Planets", table 1,
 * https://ssd.jpl.nasa.gov/planets/approx_pos.html, good to a sixth of a degree
 * between 1800 and 2050. Pluto and Ceres are not in that table: theirs are
 * fitted to JPL Horizons over the same years by scripts/fit_dwarf_elements.py.
 *
 * lib/planet-ephemeris.ts is the older, rounder answer: circles in one plane,
 * up to 24 degrees out for Mercury. The published voyages were compiled with it
 * (lib/spaceRoute.ts), and their route has to meet their planets, so they keep
 * it. A map on which a reader may choose the day cannot be that far out.
 */
import dwarfs from "@/data/dwarf-elements.json";
import { ALL_PLANETS, julianCenturiesSinceJ2000, type PlanetName } from "@/lib/planet-ephemeris";

export type DwarfName = keyof typeof dwarfs.bodies;
/** Everything drawn on an orbit of its own round the Sun. */
export type BodyName = PlanetName | DwarfName;

/** In order from the Sun. */
export const ALL_BODIES: BodyName[] = ["mercury", "venus", "earth", "mars", "ceres", "jupiter", "saturn", "uranus", "neptune", "pluto"];
export const isBody = (key: string): key is BodyName => (ALL_BODIES as string[]).includes(key);
export const isPlanetName = (key: string): key is PlanetName => (ALL_PLANETS as string[]).includes(key);

/** The days these orbits are good for: the span JPL's table was fitted to. */
export const FIRST_DAY = Date.UTC(1800, 0, 1);
export const LAST_DAY = Date.UTC(2050, 11, 31);

/** Semi-major axis (AU), eccentricity, then in degrees: inclination, mean
 *  longitude, longitude of perihelion, longitude of the ascending node. */
type Six = [number, number, number, number, number, number];
/** At J2000, and the change per Julian century. */
const ELEMENTS: Record<BodyName, [Six, Six]> = {
  mercury: [
    [0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593],
    [0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081],
  ],
  venus: [
    [0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255],
    [0.0000039, -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418],
  ],
  // The Earth and Moon's common centre, never 5000 km from Earth's own.
  earth: [
    [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0],
    [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0],
  ],
  mars: [
    [1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891],
    [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343],
  ],
  jupiter: [
    [5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909],
    [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106],
  ],
  saturn: [
    [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448],
    [-0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794],
  ],
  uranus: [
    [19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.9542763, 74.01692503],
    [-0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589],
  ],
  neptune: [
    [30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574],
    [0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664],
  ],
  ceres: [dwarfs.bodies.ceres.elements as Six, dwarfs.bodies.ceres.per_century as Six],
  pluto: [dwarfs.bodies.pluto.elements as Six, dwarfs.bodies.pluto.per_century as Six],
};

export type Au = [number, number, number];
const rad = (deg: number) => (deg * Math.PI) / 180;

/** From a place on the ellipse, given by its eccentric anomaly, to the sky. */
function onEllipse([a, e, incl, , peri, node]: number[], E: number): Au {
  const x = a * (Math.cos(E) - e);
  const y = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const w = rad(peri - node);
  const [cw, sw, cn, sn] = [Math.cos(w), Math.sin(w), Math.cos(rad(node)), Math.sin(rad(node))];
  const [ci, si] = [Math.cos(rad(incl)), Math.sin(rad(incl))];
  return [
    (cw * cn - sw * sn * ci) * x + (-sw * cn - cw * sn * ci) * y,
    (cw * sn + sw * cn * ci) * x + (-sw * sn + cw * cn * ci) * y,
    sw * si * x + cw * si * y,
  ];
}

function elementsAt(key: BodyName, t: number): number[] {
  const [at, rate] = ELEMENTS[key];
  const T = julianCenturiesSinceJ2000(t);
  return at.map((v, i) => v + rate[i] * T);
}

/** Heliocentric position, ecliptic J2000, AU. `t` is UTC ms. */
export function heliocentricAu(key: BodyName, t: number): Au {
  const el = elementsAt(key, t);
  const e = el[1];
  const M = rad(((((el[3] - el[4] + 180) % 360) + 360) % 360) - 180);
  let E = M + e * Math.sin(M);
  for (let i = 0; i < 8; i++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  return onEllipse(el, E);
}

/** The whole ellipse as it lies at `t`, closed: n + 1 points. */
export function orbitAu(key: BodyName, t: number, n: number): Au[] {
  const el = elementsAt(key, t);
  return Array.from({ length: n + 1 }, (_, i) => onEllipse(el, (i / n) * Math.PI * 2));
}

export const distanceAu = (a: Au, b: Au = [0, 0, 0]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const LIGHT_SECONDS_PER_AU = 499.004784;
/** How long light takes, as a person would say it. */
export function lightTime(au: number): string {
  const s = Math.round(au * LIGHT_SECONDS_PER_AU);
  if (s < 90) return `${s} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
