/**
 * Where each planet's moons stand — pure math, no three.js, no React.
 *
 * Every moon runs on a circle fitted to JPL Horizons by
 * scripts/fit_moon_elements.py, in the same frame as planet-ephemeris.ts:
 * ecliptic J2000, seen from the planet's own centre. data/moons.json gives the
 * worst error of each fit between 1977 and 2030. It is about 10 degrees for
 * Earth's Moon, whose path is the least like a circle, and 5 or less for the
 * rest. The figures hold for any date in those years, not for one mission.
 *
 * test/moon-ephemeris.test.ts checks them against Horizons vectors the fit
 * never saw.
 */
import moonsData from "@/data/moons.json";
import passesData from "@/data/probe-moon-passes.json";
import type { PlanetName } from "@/lib/planet-ephemeris";

export type MoonName = keyof typeof moonsData.moons;

export interface MoonElements {
  planet: PlanetName;
  name: string;
  radius_km: number;
  a_km: number;
  pole: number[];
  pole_per_century: number[];
  phase_deg: number;
  deg_per_day: number;
  swing?: { deg: number; period_days: number; phase_deg: number };
  error_deg: number;
}

export const MOONS = moonsData.moons as Record<MoonName, MoonElements>;
/** Nearest its planet first. */
export const ALL_MOONS = (Object.keys(MOONS) as MoonName[]).sort((a, b) => MOONS[a].a_km - MOONS[b].a_km);

export const moonsOf = (planet: PlanetName): MoonName[] => ALL_MOONS.filter((m) => MOONS[m].planet === planet);
export const isMoon = (key: string): key is MoonName => Object.hasOwn(MOONS, key);

type Vec = [number, number, number];
const rad = (deg: number) => (deg * Math.PI) / 180;
const DAY_MS = 86_400_000;
const J2000_MS = Date.UTC(2000, 0, 1, 12);
const daysSinceJ2000 = (t: number) => (t - J2000_MS) / DAY_MS;

function unit(v: number[]): Vec {
  const m = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / m, v[1] / m, v[2] / m];
}

/** Unit vector the moon goes round counterclockwise: its orbit's own north. */
export function moonPole(key: MoonName, t: number): Vec {
  const { pole, pole_per_century } = MOONS[key];
  const centuries = daysSinceJ2000(t) / 36525;
  return unit(pole.map((c, i) => c + pole_per_century[i] * centuries));
}

/** Unit vector from the planet to the moon. */
export function moonDirection(key: MoonName, t: number): Vec {
  const m = MOONS[key];
  const days = daysSinceJ2000(t);
  const [px, py, pz] = moonPole(key, t);
  const swing = m.swing
    ? m.swing.deg * Math.cos((2 * Math.PI * days) / m.swing.period_days - rad(m.swing.phase_deg))
    : 0;
  const a = rad(((m.phase_deg + m.deg_per_day * days) % 360) + swing);
  // Angles count from the vernal equinox laid into the orbit's own plane.
  const u = unit([1 - px * px, -px * py, -px * pz]);
  const w: Vec = [py * u[2] - pz * u[1], pz * u[0] - px * u[2], px * u[1] - py * u[0]];
  return unit(u.map((c, i) => c * Math.cos(a) + w[i] * Math.sin(a)));
}

/**
 * The years each circle can be trusted to place its moon in. Against Horizons
 * they all hold between 1977 and 2030. Outside those years most drift by a
 * degree or two, so all are kept from 1950 to 2050; Mimas, which Saturn's other
 * moons pull to and fro, is 16 to 41 degrees out by then, and is not.
 * Before 1950 Phobos and Triton go the same way, and the rest go with them:
 * a planet with half its moons missing would say something untrue.
 */
export function moonPlaced(key: MoonName, t: number): boolean {
  const [from, to] = key === "mimas" ? [1977, 2030] : [1950, 2050];
  const year = new Date(t).getUTCFullYear();
  return year >= from && year <= to;
}

/** A distance as a reader wants it: 3 figures say how near, 4 tell orbits apart. */
export const formatKm = (km: number, figures = 3) =>
  `${km.toLocaleString("en", { maximumSignificantDigits: figures })} km`;

/** One turn round the planet, in days. */
export const moonPeriodDays = (key: MoonName) => 360 / MOONS[key].deg_per_day;

// --- the probes' own meetings with them ---------------------------------------

export interface MoonVisit {
  planet: PlanetName;
  /** When the probe was nearest the planet, ms. */
  closest: number;
  moons: Partial<Record<MoonName, { closest: number; km: number }>>;
}

type RawPass = { closest: string; km_from_centre: number };
type RawVisit = RawPass & { planet: string; moons: Record<string, RawPass> };

export function moonVisits(slug: string): MoonVisit[] {
  const raw = (passesData.probes as unknown as Record<string, RawVisit[]>)[slug] ?? [];
  return raw.map((v) => ({
    planet: v.planet as PlanetName,
    closest: Date.parse(v.closest),
    moons: Object.fromEntries(
      Object.entries(v.moons).map(([k, p]) => [k, { closest: Date.parse(p.closest), km: p.km_from_centre }])
    ),
  }));
}

/** The visit that falls on this day, if one does. */
export function visitOn(t: number, visits: MoonVisit[]): MoonVisit | null {
  return visits.find((v) => Math.floor(v.closest / DAY_MS) === Math.floor(t / DAY_MS)) ?? null;
}

/**
 * The instant to draw the moons at. The timeline counts in days and a stage
 * opens at midnight, but Io crosses more than half its orbit in one day. So on
 * the day of a flyby the moons stand where they stood at closest approach.
 */
export function moonMoment(t: number, visits: MoonVisit[]): number {
  return visitOn(t, visits)?.closest ?? t;
}
