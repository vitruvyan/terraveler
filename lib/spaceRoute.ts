/**
 * Where a probe is drawn on the orrery (docs/AGENT_TASK_QUEUE.md, "stage drafts"). Pure.
 *
 * A Scribe states only what a source can say: which planet the probe was at, on which day, or how far from the Sun it
 * was. The angle is computed here, as data/voyager2.json's `_theta_method` did by hand:
 *  - at a planet: the planet's own mean longitude and mean distance that day (lib/planet-ephemeris.ts);
 *  - between two planets: interpolated by time, along the shorter arc;
 *  - after the last planet: that planet's angle, held.
 * Only the first is a computed position. The other two are drawing aids, and every such stage says so (`note`).
 */
import { ALL_PLANETS, planetLongitudeDeg, planetSemiMajorAxisAu, type PlanetName } from "./planet-ephemeris";

export const DISTANCE_MAX_AU = 1000;
export type SpaceStage = { arrival_date: string; planet?: string; distance_au?: number };
export type SpacePosition = { r_au: number; theta_deg: number; is_flyby: boolean; note: string };

export const isPlanet = (v: unknown): v is PlanetName => (ALL_PLANETS as readonly unknown[]).includes(v);
/** The day of a date that names one ("1973-12-04") and that exists, inside the years the planet table covers. */
export function encounterDay(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const t = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === date && +date.slice(0, 4) >= 1800 && +date.slice(0, 4) <= 2050 ? t : null;
}
const time = (date: string) => Date.parse(`${`${date}-01-01`.slice(0, 10)}T00:00:00Z`);
const round = (n: number) => Math.round(n * 100) / 100;
const turn = (deg: number) => ((deg % 360) + 360) % 360;

/** The stages' positions in route order, or the reason there are none. The first must be a planet; the last must have a distance. */
export function spaceRoute(stages: SpaceStage[]): SpacePosition[] | string {
  const fixed = stages.map((s) => {
    const t = encounterDay(s.arrival_date);
    return isPlanet(s.planet) && t !== null ? { r: planetSemiMajorAxisAu(s.planet), theta: planetLongitudeDeg(s.planet, t) } : null;
  });
  const wrong = stages.findIndex((s, i) => s.planet !== undefined && !fixed[i]);
  if (wrong >= 0) return `stage ${wrong + 1} of the route names a planet without a full date`;
  if (!fixed[0]) return "the route does not start at a planet";
  const distance = stages.map((s, i) => fixed[i]?.r ?? s.distance_au ?? null);
  if (distance[distance.length - 1] === null) return "the last stage has no distance from the Sun";
  /** How far through a leg, by time; halfway when its dates cannot say. */
  const share = (a: number, i: number, b: number) => {
    const [from, at, to] = [a, i, b].map((k) => time(stages[k].arrival_date));
    return to > from ? Math.min(1, Math.max(0, (at - from) / (to - from))) : 0.5;
  };
  return stages.map((s, i) => {
    const here = fixed[i];
    if (here) return { r_au: round(here.r), theta_deg: round(here.theta) % 360, is_flyby: true, note: "Drawn at the planet's own mean position that day (JPL approximate elements)." };
    const before = fixed.findLastIndex((f, k) => k < i && f !== null), after = fixed.findIndex((f, k) => k > i && f !== null);
    const from = fixed[before]!.theta;
    const theta = after < 0 ? from : from + (((fixed[after]!.theta - from + 540) % 360) - 180) * share(before, i, after);
    const a = distance.findLastIndex((d, k) => k < i && d !== null), b = distance.findIndex((d, k) => k > i && d !== null);
    const r = distance[i] ?? distance[a]! + (distance[b]! - distance[a]!) * share(a, i, b);
    return { r_au: round(r), theta_deg: round(turn(theta)) % 360, is_flyby: false,
      note: distance[i] === null ? "Its place on the map is interpolated between its neighbours, not a measured position." : "Its direction on the map is approximate, not a measured position." };
  });
}
