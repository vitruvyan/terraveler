/**
 * Years in orbit round one planet — pure math, no three.js.
 *
 * A flyby (lib/flybys.ts) is one pass. A tour is hundreds of them: the whole
 * path, a few stops on it, and for each stop the meeting itself, ridden minute
 * by minute and seen from the moon that was met. The numbers are JPL's, by
 * scripts/build_tour.py.
 */
import { position, type Km, type Row } from "@/lib/flybys";
import type { MoonName } from "@/lib/moon-ephemeris";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export interface Stop {
  key: string;
  body: MoonName;
  /** Closest approach of the craft, ms. */
  at: number;
  /** From the moon's centre, and above its ground. */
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
  /** The moon itself, from the planet's centre. */
  moonAt(t: number): Km;
  times: number[];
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
  moon: Row[];
  lander?: Row[];
  lander_predicted?: boolean;
  lander_touched?: string;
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
      body: s.body as MoonName,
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
  const { lander } = raw;
  return {
    stop,
    start: raw.start_ms,
    end: at(raw.craft[raw.craft.length - 1]),
    radiusKm: raw.radius_km,
    craftAt: (t) => position(raw.craft, since(t)),
    moonAt: (t) => position(raw.moon, since(t)),
    times: raw.craft.map(at),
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
  huygens: () => import("@/data/tours/cassini-huygens.json"),
  "enceladus-south": () => import("@/data/tours/cassini-enceladus-south.json"),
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
 * as the other comes: a quarter of what is left to it goes by in each second.
 */
export function tourPace(rides: Ride[], t: number): number {
  const next = rides.find((r) => r.start > t);
  const before = rides.findLast((r) => r.end <= t);
  const braking = next ? Math.max(2, (next.start - t) / DAY / 4) : Infinity;
  const leaving = before ? Math.max(0.5, (t - before.end) / DAY / 1.5) : Infinity;
  return Math.min(60, braking, leaving);
}

/**
 * Hours of a meeting to a second of watching: the craft covers a third of its
 * distance from the moon in each. Once a lander is in the air it is the one
 * that is followed down, in some ten seconds.
 */
export function ridePace(ride: Ride, t: number): number {
  const { lander } = ride;
  const craft = ride.craftAt(t);
  const soon = ride.craftAt(t + 1000);
  const speed = Math.hypot(soon[0] - craft[0], soon[1] - craft[1], soon[2] - craft[2]);
  const pace = Math.min(1.5, Math.hypot(...craft) / speed / 3600 / 3);
  if (!lander || t >= lander.down) return pace;
  const high = Math.hypot(...lander.at(t)) - ride.radiusKm;
  return Math.min(pace, Math.max(0.28, high / 5.7 / 3600 / 3));
}
