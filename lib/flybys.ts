/**
 * How a probe went past a planet, hour by hour — pure math, no three.js.
 *
 * A flyby belongs to one stage of one voyage and is opened from it. Its numbers
 * are JPL's (scripts/build_flybys.py), and are fetched only when a reader opens
 * it: the log of a voyage does not need them, and the neutral map never does.
 */
import type { MoonName } from "@/lib/moon-ephemeris";
import type { PlanetName } from "@/lib/planet-ephemeris";

const HOUR = 3_600_000;

/** Ecliptic J2000, from the planet's centre, km. */
export type Km = [number, number, number];

/** A moment worth stopping at. */
export interface Moment {
  t: number;
  /** From the moon, if it is a meeting with one; otherwise from the planet's centre. */
  km: number;
  moon?: MoonName;
  /** The craft went through the plane of the rings. */
  rings?: boolean;
}

export interface Flyby {
  planet: PlanetName;
  start: number;
  end: number;
  closest: Moment;
  moments: Moment[];
  craftAt(t: number): Km;
  /** km/s, past the planet and round the Sun. */
  speedsAt(t: number): { planet: number; sun: number };
  moonAt(key: MoonName, t: number): Km;
  /** Where the craft was at each of these, for the line of its path. */
  times: number[];
}

/** Seconds, position, velocity; for the craft also its speed round the Sun. */
export type Row = number[];
interface Raw {
  planet: string;
  start_ms: number;
  moments: { at: string; km: number; moon?: string; rings?: boolean }[];
  craft: Row[];
  moons: Record<string, Row[]>;
}

const FILES: Record<string, Partial<Record<PlanetName, () => Promise<{ default: unknown }>>>> = {
  "voyager-2": {
    jupiter: () => import("@/data/flybys/voyager-2-jupiter.json"),
    saturn: () => import("@/data/flybys/voyager-2-saturn.json"),
    uranus: () => import("@/data/flybys/voyager-2-uranus.json"),
    neptune: () => import("@/data/flybys/voyager-2-neptune.json"),
  },
};

export const hasFlyby = (slug: string, planet: PlanetName | null): planet is PlanetName =>
  planet !== null && !!FILES[slug]?.[planet];

export async function loadFlyby(slug: string, planet: PlanetName): Promise<Flyby | null> {
  const file = FILES[slug]?.[planet];
  return file ? readFlyby((await file()).default as Raw) : null;
}

/** The two rows a time falls between, and how far along, 0 to 1. */
function around(rows: Row[], seconds: number): { a: Row; b: Row; s: number; h: number } {
  let low = 0;
  let high = rows.length - 2;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (rows[mid][0] <= seconds) low = mid;
    else high = mid - 1;
  }
  const [a, b] = [rows[low], rows[low + 1]];
  const h = b[0] - a[0];
  return { a, b, h, s: Math.min(1, Math.max(0, (seconds - a[0]) / h)) };
}

/** A cubic through both positions and both velocities. */
export function position(rows: Row[], seconds: number): Km {
  const { a, b, h, s } = around(rows, seconds);
  const r = 1 - s;
  const on = (k: number) =>
    (1 + 2 * s) * r * r * a[k] + s * r * r * h * a[k + 3] + s * s * (3 - 2 * s) * b[k] - s * s * r * h * b[k + 3];
  return [on(1), on(2), on(3)];
}

const length = (v: Km) => Math.hypot(v[0], v[1], v[2]);
export const apart = (a: Km, b: Km) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function readFlyby(raw: Raw): Flyby {
  const since = (t: number) => (t - raw.start_ms) / 1000;
  const moments = raw.moments.map((m): Moment => ({ t: Date.parse(m.at), km: m.km, moon: m.moon as MoonName, rings: m.rings }));
  return {
    planet: raw.planet as PlanetName,
    // Whole hours: the record runs on another clock, 51 seconds off this one.
    start: Math.ceil(raw.start_ms / HOUR) * HOUR,
    end: Math.floor((raw.start_ms + raw.craft[raw.craft.length - 1][0] * 1000) / HOUR) * HOUR,
    closest: moments.find((m) => !m.moon && !m.rings)!,
    moments,
    craftAt: (t) => position(raw.craft, since(t)),
    speedsAt(t) {
      const { a, b, s } = around(raw.craft, since(t));
      const mix = (from: number, to: number) => from + (to - from) * s;
      const speed = (row: Row) => length([row[4], row[5], row[6]]);
      return { planet: mix(speed(a), speed(b)), sun: mix(a[7], b[7]) };
    },
    moonAt: (key, t) => position(raw.moons[key], since(t)),
    times: raw.craft.map((row) => raw.start_ms + row[0] * 1000),
  };
}

/** The moon the craft is nearest at this moment, and how near. */
export function nearestMoon(flyby: Flyby, moons: MoonName[], t: number): { moon: MoonName; km: number } {
  const craft = flyby.craftAt(t);
  return moons
    .map((moon) => ({ moon, km: apart(craft, flyby.moonAt(moon, t)) }))
    .reduce((a, b) => (b.km < a.km ? b : a));
}

/**
 * Hours of the flyby to a second of watching. Days of approach hold little but
 * a growing planet, and the clock slows as it nears: at any moment the craft
 * covers a fifth of its distance from the planet in a second. So Neptune,
 * rounded in an hour, takes as long to see as Jupiter, passed in a day. The
 * whole lasts about a minute.
 */
export function flybyPace(flyby: Flyby, t: number): number {
  const hours = Math.hypot(...flyby.craftAt(t)) / flyby.speedsAt(t).planet / 3600;
  return Math.min(5, hours / 5);
}
