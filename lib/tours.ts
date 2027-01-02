/**
 * Years in orbit round one planet — pure math, no three.js.
 *
 * A flyby (lib/flybys.ts) is one pass. A tour is hundreds of them: the whole
 * path, a few stops on it, and for each stop the meeting itself, ridden minute
 * by minute and seen from the moon that was met, or from the planet where it was
 * the planet. The numbers are JPL's, by scripts/build_tour.py.
 */
import { position, type Km, type Row } from "@/lib/flybys";
import { isMoon, MOONS, type MoonName } from "@/lib/moon-ephemeris";
import { planetPole } from "@/lib/planet-ephemeris";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** What a craft in orbit met. Phoebe is not among the moons of the other maps:
 *  its orbit is too far out and too little like a circle for them. */
export type Met = MoonName | "saturn" | "phoebe";
export const nameOf = (body: Met) => (isMoon(body) ? MOONS[body].name : body === "saturn" ? "Saturn" : "Phoebe");

export const billionKm = (km: number) => `${(km / 1e9).toFixed(2)} billion km`;

export interface Stop {
  /** `stage`, or `stage/pass` where one stage tells two meetings. */
  key: string;
  stage: string;
  body: Met;
  /** Closest approach of the craft, ms. */
  at: number;
  /** From its centre, and above its ground or its clouds. */
  km: number;
  aboveKm: number;
  kmS: number;
}

export interface Tour {
  start: number;
  end: number;
  stops: Stop[];
  /** km from the planet's centre, ecliptic J2000. */
  craftAt(t: number): Km;
  /** The turn that holds `t`, from one far end of the orbit to the next. */
  turnAt(t: number): { from: number; to: number };
  /** When the craft was at each row of the record. */
  times: number[];
}

/** One meeting, seen from the centre of the moon that was met. */
export interface Ride {
  stop: Stop;
  start: number;
  end: number;
  radiusKm: number;
  craftAt(t: number): Km;
  /** What was met, from the planet's centre: nothing, where it was the planet. */
  moonAt(t: number): Km;
  /** The days `moonAt` is good for, which for Phoebe are more than the meeting's. */
  moonFrom: number;
  moonUntil: number;
  aboveAt(t: number): number;
  times: number[];
  /** While the engine fired. */
  burn?: { from: number; to: number };
  /** Not a meeting but a look back: where Earth and the Sun were, from the planet's
   *  centre. It is seen from the craft. */
  look?: { earthAt(t: number): Km; sunAt(t: number): Km };
  /** A lander let go before the meeting. It stays where it came down. `down` is
   *  where its drawn path ends; `touched`, when it did touch the ground. */
  lander?: { at(t: number): Km; times: number[]; down: number; predicted: boolean; touched: number };
}

interface RawTour {
  start_ms: number;
  stops: { key: string; body: string; at: string; km: number; above_km: number; km_s: number }[];
  turns: number[];
  craft: Row[];
}
interface RawRide {
  body: string;
  radius_km: number;
  start_ms: number;
  craft: Row[];
  moon?: Row[];
  burn?: string[];
  earth?: Row[];
  sun?: Row[];
  lander?: Row[];
  lander_predicted?: boolean;
  lander_touched?: string;
}

/** Half-axes in km toward the planet, along the orbit and toward the pole (IAU
 *  2015), of the two that are not round enough. As in scripts/build_tour.py. */
export const SHAPE_KM: Partial<Record<Met, Km>> = { saturn: [60268, 60268, 54364], enceladus: [256.6, 251.4, 248.3] };
const POLE = planetPole("saturn");
const cross = (a: Km, b: Km): Km => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Km, b: Km) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (v: Km) => Math.hypot(...v);

/** Height over the ground, or over the clouds, at the point below. */
function above(body: Met, radiusKm: number, craft: Km, moon: Km): number {
  const away = length(craft);
  const half = SHAPE_KM[body];
  if (!half) return away - radiusKm;
  const toward: Km = length(moon) > 0 ? [-moon[0], -moon[1], -moon[2]] : [0, 0, 1];
  const across = cross(POLE, toward);
  const side = across.map((c) => c / length(across)) as Km;
  const axes = [cross(side, POLE), side, POLE];
  return away - 1 / Math.sqrt(axes.reduce((sum, axis, i) => sum + (dot(craft, axis) / away / half[i]) ** 2, 0));
}

export function readTour(raw: RawTour): Tour {
  const since = (t: number) => (t - raw.start_ms) / 1000;
  const at = (seconds: number) => raw.start_ms + seconds * 1000;
  const end = at(raw.craft[raw.craft.length - 1][0]);
  const ends = [raw.start_ms, ...raw.turns.map(at), end];
  return {
    start: raw.start_ms,
    end,
    stops: raw.stops.map((s) => ({
      key: s.key,
      stage: s.key.split("/")[0],
      body: s.body as Met,
      at: Date.parse(s.at),
      km: s.km,
      aboveKm: s.above_km,
      kmS: s.km_s,
    })),
    craftAt: (t) => position(raw.craft, since(t)),
    turnAt(t) {
      const next = ends.findIndex((e, i) => i > 0 && e > t);
      const i = next < 0 ? ends.length - 1 : next;
      return { from: ends[i - 1], to: ends[i] };
    },
    times: raw.craft.map((row) => at(row[0])),
  };
}

export function readRide(raw: RawRide, stop: Stop): Ride {
  const since = (t: number) => (t - raw.start_ms) / 1000;
  const at = (row: Row) => raw.start_ms + row[0] * 1000;
  const { lander, moon, burn, earth, sun } = raw;
  const craftAt = (t: number) => position(raw.craft, since(t));
  const moonAt = (t: number): Km => (moon ? position(moon, since(t)) : [0, 0, 0]);
  return {
    stop,
    start: raw.start_ms,
    end: at(raw.craft[raw.craft.length - 1]),
    radiusKm: raw.radius_km,
    craftAt,
    moonAt,
    moonFrom: moon ? at(moon[0]) : -Infinity,
    moonUntil: moon ? at(moon[moon.length - 1]) : Infinity,
    aboveAt: (t) => above(stop.body, raw.radius_km, craftAt(t), moonAt(t)),
    times: raw.craft.map(at),
    burn: burn && { from: Date.parse(burn[0]), to: Date.parse(burn[1]) },
    look: earth && sun && { earthAt: (t) => position(earth, since(t)), sunAt: (t) => position(sun, since(t)) },
    lander: lander && {
      at: (t) => position(lander, since(t)),
      times: lander.map(at),
      down: at(lander[lander.length - 1]),
      predicted: raw.lander_predicted === true,
      touched: raw.lander_touched ? Date.parse(raw.lander_touched) : at(lander[lander.length - 1]),
    },
  };
}

const TOUR = () => import("@/data/tours/cassini-saturn.json");
const RIDES: Record<string, () => Promise<{ default: unknown }>> = {
  phoebe: () => import("@/data/tours/cassini-phoebe.json"),
  arrival: () => import("@/data/tours/cassini-arrival.json"),
  huygens: () => import("@/data/tours/cassini-huygens.json"),
  "enceladus-south": () => import("@/data/tours/cassini-enceladus-south.json"),
  "titan-lakes": () => import("@/data/tours/cassini-titan-lakes.json"),
  iapetus: () => import("@/data/tours/cassini-iapetus.json"),
  "plume/2008": () => import("@/data/tours/cassini-plume-2008.json"),
  earth: () => import("@/data/tours/cassini-earth.json"),
  "plume/2015": () => import("@/data/tours/cassini-plume-2015.json"),
  "finale/dive": () => import("@/data/tours/cassini-finale-dive.json"),
  "finale/end": () => import("@/data/tours/cassini-finale-end.json"),
};

export async function loadTour(): Promise<{ tour: Tour; rides: Ride[] }> {
  const [raw, ...rides] = await Promise.all([TOUR(), ...Object.values(RIDES).map((file) => file())]);
  const tour = readTour((raw as { default: unknown }).default as RawTour);
  return {
    tour,
    rides: Object.keys(RIDES).map((key, i) =>
      readRide((rides[i] as { default: unknown }).default as RawRide, tour.stops.find((s) => s.key === key)!)
    ),
  };
}

/**
 * Days of the tour to a second of watching. Years pass between one meeting and
 * the next, so the clock runs; it gathers speed as it leaves the one, and brakes
 * as the other comes: most of what is left to it goes by in each second.
 */
export function tourPace(rides: Ride[], t: number): number {
  const next = rides.find((r) => r.start > t);
  const before = rides.findLast((r) => r.end <= t);
  const braking = next ? Math.max(3, (next.start - t) / DAY / 1.2) : Infinity;
  const leaving = before ? Math.max(2, (t - before.end) / DAY / 0.8) : Infinity;
  return Math.min(60, braking, leaving);
}

/**
 * Hours of a meeting to a second of watching: the craft covers a third of its
 * distance from what it meets in each. A look back has nothing to come near, and
 * runs evenly. Once a lander is in the air it is the one
 * that is followed down, in some ten seconds.
 */
export function ridePace(ride: Ride, t: number): number {
  const { lander } = ride;
  if (ride.look) return 0.4;
  const craft = ride.craftAt(t);
  const soon = ride.craftAt(t + 1000);
  const speed = Math.hypot(soon[0] - craft[0], soon[1] - craft[1], soon[2] - craft[2]);
  const pace = Math.min(1.5, Math.hypot(...craft) / speed / 3600 / 3);
  if (!lander || t >= lander.down) return pace;
  const high = Math.hypot(...lander.at(t)) - ride.radiusKm;
  return Math.min(pace, Math.max(0.28, high / 5.7 / 3600 / 3));
}
