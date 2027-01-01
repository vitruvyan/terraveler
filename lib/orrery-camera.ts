/**
 * Where the camera of the 3D orrery stands — pure math, no three.js, no React,
 * so the promises below can be tested without a GPU.
 *
 * The camera used to circle the probe at a fixed distance, whatever lay in
 * between. At launch the probe is 59 units from the Sun and the camera was 65
 * from the probe, so half of every lap ran straight through the Sun's glare.
 *
 * Two promises replace that:
 *  1. The opening shot is the whole system, with the Sun as a clear disc.
 *  2. While following the probe, the camera stays on the far side of it from
 *     the Sun. The Sun is always somewhere ahead, and never in the lens.
 */
import { R_SUN, type ScaleMode } from "@/lib/orrery-scale";
import type { PlanetName } from "@/lib/planet-ephemeris";

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Narrower than the old 50: a wide lens stretched planets near the edge of
 *  the frame into eggs. Every distance below is tuned for this lens. */
export const CAMERA_FOV = 40;

/** Schematic radii, in world units on the log scale. NOT on the scale of the
 *  distances: at true size nothing but the Sun would cover a pixel. */
export const PLANET_RADII: Record<PlanetName, number> = {
  mercury: 1.4,
  venus: 2.1,
  earth: 2.2,
  mars: 1.7,
  jupiter: 7.2,
  saturn: 6.2,
  uranus: 4.3,
  neptune: 4.2,
};

/** On the linear scale Mercury orbits at 3.6 units and Earth at 9.3, inside
 *  the log-scale Sun. The bodies shrink together so the inner planets exist. */
export function bodyScale(scale: ScaleMode): number {
  return scale === "linear" ? 0.28 : 1;
}

export function sunRadius(scale: ScaleMode): number {
  return R_SUN * bodyScale(scale);
}

/**
 * How near free look may come to what it is looking at. Clear of the Sun on
 * the scale in force, but never further than the camera already stands: a
 * limit wider than the shot would throw the camera back as the hand takes it.
 */
export function nearestLook(scale: ScaleMode, current = Infinity): number {
  return Math.min(sunRadius(scale) * 1.8, current);
}

export interface Encounter {
  x: number;
  z: number;
  /** Drawn radius of the planet met there; 0 where there is no body. */
  radius: number;
  arrival: number;
}

export interface Shot {
  target: { x: number; y: number; z: number };
  distance: number;
  azimuth: number;
  elevation: number;
}

/**
 * How high the route rises over an encounter.
 *
 * A flyby's recorded position IS the planet's position, so a route drawn flat
 * puts the probe inside the planet at the moment that matters most. It is
 * raised over the pole instead: a drawing device, not a trajectory.
 */
export function routeLift(x: number, z: number, encounters: Encounter[]): number {
  let lift = 0;
  for (const e of encounters) {
    if (e.radius <= 0) continue;
    const crest = e.radius * 1.75;
    const reach = crest * 2.2;
    const d = Math.hypot(x - e.x, z - e.z);
    if (d >= reach) continue;
    const f = 1 - (d / reach) ** 2;
    lift = Math.max(lift, crest * f * f);
  }
  return lift;
}

/** A tall screen sees less to each side, so the camera steps back for it. */
function standBack(aspect: number, most: number): number {
  return Math.min(most, Math.max(1, 0.72 / Math.max(0.1, aspect)));
}

/** The whole system from above and to one side of the launch, half-lit. */
export function overviewShot(launch: { x: number; z: number }, aspect: number, sway: number): Shot {
  return {
    target: { x: 0, y: -10, z: 0 },
    distance: 430 * standBack(aspect, 1.6),
    azimuth: Math.atan2(launch.z, launch.x) + rad(62) + sway * rad(14),
    elevation: rad(31),
  };
}

const FLYBY_WINDOW_MS = 180 * 86_400_000;

/** 0 far from any flyby, 1 at closest approach, eased at both ends. */
export function flybyCloseness(t: number, encounters: Encounter[]): { amount: number; at: Encounter | null } {
  let at: Encounter | null = null;
  let best = Infinity;
  for (const e of encounters) {
    if (e.radius <= 0) continue;
    const d = Math.abs(t - e.arrival);
    if (d < best) {
      best = d;
      at = e;
    }
  }
  const x = Math.min(1, Math.max(0, 1 - best / FLYBY_WINDOW_MS));
  return { amount: x * x * (3 - 2 * x), at };
}

/** Behind the probe's shoulder, looking inward; leaning in for each flyby, and
 *  swinging round to the side as it does, because from straight behind a planet
 *  shows only its night. */
export function followShot(
  probe: { x: number; y: number; z: number },
  flyby: { amount: number; at: Encounter | null },
  aspect: number,
  sway: number
): Shot {
  const r = Math.hypot(probe.x, probe.z);
  const outward = Math.atan2(probe.z, probe.x);
  const back = standBack(aspect, 1.35);
  const cruise: Shot = {
    // A little sunward of the probe, so both stay in the frame.
    target: { x: probe.x * 0.82, y: probe.y * 0.5, z: probe.z * 0.82 },
    distance: (95 + r * 0.3) * back,
    azimuth: outward + rad(38) + sway * rad(16),
    elevation: rad(24),
  };
  if (!flyby.at || flyby.amount <= 0) return cruise;
  const k = flyby.amount;
  const mix = (a: number, b: number) => a + (b - a) * k;
  const near = flyby.at;
  return {
    target: {
      x: mix(cruise.target.x, near.x),
      y: mix(cruise.target.y, near.radius * 0.7),
      z: mix(cruise.target.z, near.z),
    },
    distance: mix(cruise.distance, (12 * Math.min(1, near.radius / 4) + near.radius * 4.6) * back),
    azimuth: mix(cruise.azimuth, outward + rad(108) + sway * rad(10)),
    elevation: mix(cruise.elevation, rad(17)),
  };
}

export function cameraPosition(shot: Shot): { x: number; y: number; z: number } {
  const flat = shot.distance * Math.cos(shot.elevation);
  return {
    x: shot.target.x + flat * Math.cos(shot.azimuth),
    y: shot.target.y + shot.distance * Math.sin(shot.elevation),
    z: shot.target.z + flat * Math.sin(shot.azimuth),
  };
}
