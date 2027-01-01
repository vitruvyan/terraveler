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
import type { MoonName } from "@/lib/moon-ephemeris";
import type { BodyName } from "@/lib/solar-ephemeris";

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Narrower than the old 50: a wide lens stretched planets near the edge of
 *  the frame into eggs. Every distance below is tuned for this lens. */
export const CAMERA_FOV = 40;

/** Schematic radii, in world units on the log scale. NOT on the scale of the
 *  distances: at true size nothing but the Sun would cover a pixel. */
export const PLANET_RADII: Record<BodyName, number> = {
  mercury: 1.4,
  venus: 2.1,
  earth: 2.2,
  mars: 1.7,
  jupiter: 7.2,
  saturn: 6.2,
  uranus: 4.3,
  neptune: 4.2,
  ceres: 0.9,
  pluto: 1.2,
};

/** On the linear scale Mercury orbits at 3.6 units and Earth at 9.3, inside
 *  the log-scale Sun. The bodies shrink together so the inner planets exist. */
export function bodyScale(scale: ScaleMode): number {
  return scale === "linear" ? 0.28 : 1;
}

export function sunRadius(scale: ScaleMode): number {
  return R_SUN * bodyScale(scale);
}

/** What the reader asked to look at. */
export type OrreryView = "system" | "probe" | "sun" | BodyName | MoonName;

/** The far limit of any zoom, by hand or by button. */
export const FARTHEST = 1100;

/**
 * How near the camera may come to a thing of this radius. Never further than
 * it already stands: a limit wider than the shot would throw the camera back
 * as the hand takes it.
 */
export function nearestLook(radius: number, current = Infinity): number {
  return Math.min(radius * 1.8, current);
}

/** A body as it stands on the screen, in CSS pixels. */
export interface OnScreen {
  view: OrreryView;
  x: number;
  y: number;
  /** Drawn radius. */
  r: number;
  moon: boolean;
}

/** A moon this near a fingertip is meant, even with its planet behind it. */
const MOON_FIRST_PX = 16;

/**
 * What the reader means by this point of the screen: a tap, or the middle of a
 * pinch. A moon right under it wins over the globe behind; otherwise the thing
 * whose edge is nearest, if it is within `reach`.
 */
export function bodyAt(x: number, y: number, bodies: OnScreen[], reach: number): OnScreen | null {
  let best: OnScreen | null = null;
  let score = Infinity;
  for (const b of bodies) {
    const d = Math.hypot(x - b.x, y - b.y);
    const under = b.moon && d <= Math.max(b.r, MOON_FIRST_PX);
    const off = Math.max(0, d - b.r);
    if (!under && off > reach) continue;
    // Under the finger first, moons by how near their middle is.
    const s = under ? d - 1e6 : off;
    if (s < score) {
      score = s;
      best = b;
    }
  }
  return best;
}

export interface Encounter {
  x: number;
  z: number;
  /** Drawn radius of the planet met there; 0 where there is no body. */
  radius: number;
  arrival: number;
  /** How far its moons are drawn from its centre, to the side and upward, in
   *  world units. Left out where there are none, or none to make room for. */
  moons?: { across: number; up: number };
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

/** How far back a planet and its moons still fit: most of the way to the
 *  outermost, which on a tall screen is a long way further than the globe. */
function moonRoom(at: Encounter, aspect: number): number {
  if (!at.moons) return 0;
  const half = Math.tan(rad(CAMERA_FOV / 2));
  return Math.max((at.moons.across * 0.9) / (half * aspect), at.moons.up / half);
}

/** The whole system from above and to one side of the launch, half-lit.
 *  `stretch` is how much wider it is than on the log scale. */
export function overviewShot(launch: { x: number; z: number }, aspect: number, sway: number, stretch = 1): Shot {
  return {
    target: { x: 0, y: -10 * stretch, z: 0 },
    distance: 430 * stretch * standBack(aspect, 1.6),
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
    distance: mix(
      cruise.distance,
      Math.max((12 * Math.min(1, near.radius / 4) + near.radius * 4.6) * back, moonRoom(near, aspect))
    ),
    azimuth: mix(cruise.azimuth, outward + rad(108) + sway * rad(10)),
    elevation: mix(cruise.elevation, rad(17)),
  };
}

/**
 * One planet by itself. The same side of it a flyby is seen from, but centred:
 * a flyby makes room above for the probe, and here there is only the planet.
 */
export function planetShot(at: Encounter, reach: number, aspect: number, sway: number): Shot {
  const shot = followShot({ x: at.x, y: 0, z: at.z }, { amount: 1, at }, aspect, sway);
  return {
    ...shot,
    // A little under its middle, since the timeline stands at the foot of the map.
    target: { x: at.x, y: -at.radius * 0.18, z: at.z },
    distance: Math.max(shot.distance * reach, moonRoom(at, aspect)),
  };
}

/** How much further than its globe a planet's furniture reaches. */
export const PLANET_REACH: Partial<Record<BodyName, number>> = { saturn: 1.35 };

/**
 * One moon, with its planet behind it. It is lit from the side like a planet,
 * and of the two sides that does it from, the camera takes the one that puts
 * the moon between itself and the planet: never the other way about, which
 * would stand it inside the globe.
 */
export function moonShot(
  planet: { x: number; z: number },
  moon: { x: number; y: number; z: number },
  radius: number,
  aspect: number,
  sway: number
): Shot {
  const outward = Math.atan2(planet.z, planet.x);
  const away = (azimuth: number) =>
    Math.cos(azimuth) * (moon.x - planet.x) + Math.sin(azimuth) * (moon.z - planet.z);
  const sides = [outward + rad(108), outward - rad(108)];
  return {
    target: { x: moon.x, y: moon.y - radius * 0.18, z: moon.z },
    distance: radius * 7 * standBack(aspect, 1.35),
    azimuth: (away(sides[0]) >= away(sides[1]) ? sides[0] : sides[1]) + sway * rad(6),
    // Seen from the moon's own side of its orbit, however steep that orbit is.
    elevation: rad(moon.y >= 0 ? 12 : -12),
  };
}

/** A probe going past a planet, in the scene, as the two shots below need it. */
export interface Pass {
  planet: { x: number; y: number; z: number };
  radius: number;
  /** The craft, from the planet's centre. */
  craft: { x: number; y: number; z: number };
}

/**
 * Riding with the craft: behind it and to one side, with the planet ahead. The
 * camera stands off just far enough for both to be in view, so the planet is a
 * spark with days to go and fills the frame on the night itself.
 */
export function rideShot({ planet, radius, craft }: Pass, aspect: number, sway: number): Shot {
  // A narrow screen has no room for the two side by side: more from behind.
  const azimuth = Math.atan2(craft.z, craft.x) + rad(16 + 28 * Math.min(1, aspect / 1.5)) + sway * rad(5);
  const elevation = rad(17);
  const dot = (x: number, y: number, z: number) => craft.x * x + craft.y * y + craft.z * z;
  const [ca, sa, ce, se] = [Math.cos(azimuth), Math.sin(azimuth), Math.cos(elevation), Math.sin(elevation)];
  const across = Math.abs(dot(-sa, 0, ca)) / 2;
  const up = Math.abs(dot(-se * ca, ce, -se * sa)) / 2;
  const toward = Math.abs(dot(ce * ca, se, ce * sa)) / 2;
  // Two thirds of the half-frame: the rest is for the names and the controls.
  const half = Math.tan(rad(CAMERA_FOV / 2)) * 0.66;
  // On a phone the sheet of instruments lies over the foot of the sky as well.
  const tall = aspect < 1 ? half * 0.7 : half;
  const fit = toward + Math.max((across + radius) / (half * aspect), (up + radius) / tall);
  return {
    // Half way: the two stand either side of the middle.
    target: { x: planet.x + craft.x / 2, y: planet.y + craft.y / 2, z: planet.z + craft.z / 2 },
    distance: Math.max(fit, radius * 4.5),
    azimuth,
    elevation,
  };
}

/** The whole pass from above: `reach` from the planet on every side. */
export function passShot({ planet }: Pass, reach: number, aspect: number, sway: number): Shot {
  const half = Math.tan(rad(CAMERA_FOV / 2));
  return {
    target: { ...planet },
    distance: reach / (half * Math.min(1, aspect)),
    azimuth: Math.atan2(planet.z, planet.x) + rad(118) + sway * rad(6),
    elevation: rad(52),
  };
}

/** The Sun alone, near enough to read its surface. */
export function sunShot(launch: { x: number; z: number }, radius: number, aspect: number, sway: number): Shot {
  return {
    target: { x: 0, y: 0, z: 0 },
    distance: radius * 6.5 * standBack(aspect, 1.35),
    azimuth: Math.atan2(launch.z, launch.x) + rad(62) + sway * rad(14),
    elevation: rad(14),
  };
}

/**
 * The same shot, nearer or further. Zooming in also closes on the subject,
 * since a following shot aims a little sunward of the probe, and an enlarged
 * view of the gap beside the thing is not what anyone asked to see.
 */
export function zoomShot(shot: Shot, zoom: number, subject: { x: number; y: number; z: number }, nearest: number, farthest = FARTHEST): Shot {
  const k = Math.min(1, Math.max(0, 1 - zoom));
  return {
    ...shot,
    target: {
      x: shot.target.x + (subject.x - shot.target.x) * k,
      y: shot.target.y + (subject.y - shot.target.y) * k,
      z: shot.target.z + (subject.z - shot.target.z) * k,
    },
    distance: Math.min(farthest, Math.max(nearest, shot.distance * zoom)),
  };
}

export function shortestTurn(from: number, to: number): number {
  const turn = Math.PI * 2;
  const d = (to - from) % turn;
  return d > Math.PI ? d - turn : d < -Math.PI ? d + turn : d;
}

/**
 * One point of the flight between two shots, k from 0 to 1. It climbs and
 * stands back in proportion to the ground it covers: two planets are often on
 * opposite sides of the Sun, and a level flight would go through it.
 */
export function flightShot(from: Shot, to: Shot, k: number): Shot {
  const e = k * k * k * (k * (k * 6 - 15) + 10);
  const mix = (a: number, b: number) => a + (b - a) * e;
  const travel = Math.hypot(
    to.target.x - from.target.x,
    to.target.y - from.target.y,
    to.target.z - from.target.z
  );
  const climb = Math.sin(Math.PI * k) ** 2;
  return {
    target: {
      x: mix(from.target.x, to.target.x),
      y: mix(from.target.y, to.target.y),
      z: mix(from.target.z, to.target.z),
    },
    distance: Math.exp(mix(Math.log(from.distance), Math.log(to.distance))) + climb * travel * 0.8,
    azimuth: from.azimuth + shortestTurn(from.azimuth, to.azimuth) * e,
    elevation: Math.min(rad(80), mix(from.elevation, to.elevation) + climb * rad(34) * Math.min(1, travel / 60)),
  };
}

/**
 * The same flight where the thing is smaller than the way there by a factor of
 * thousands, as it is at true proportions. Distance and ground then have to be
 * covered in that order: back, across, and in again, or the eye is carried off
 * before it has seen what it is leaving. This is the path of Van Wijk and Nuij,
 * "Smooth and efficient zooming and panning" (2003).
 */
export function deepFlightShot(from: Shot, to: Shot, k: number): Shot {
  const level = flightShot(from, to, k);
  const e = k * k * (3 - 2 * k);
  const { bend, start, length, travel } = deepPath(from, to);
  if (travel < 1e-9) return level;
  const s = e * length;
  const across =
    (from.distance / (2 * travel)) * (Math.cosh(start) * Math.tanh(bend * s + start) - Math.sinh(start));
  const mix = (a: number, b: number) => a + (b - a) * (k >= 1 ? 1 : Math.min(1, across));
  return {
    ...level,
    target: {
      x: mix(from.target.x, to.target.x),
      y: mix(from.target.y, to.target.y),
      z: mix(from.target.z, to.target.z),
    },
    distance: k >= 1 ? to.distance : (from.distance * Math.cosh(start)) / Math.cosh(bend * s + start),
  };
}
function deepPath(from: Shot, to: Shot) {
  const bend = Math.SQRT2;
  const travel = Math.hypot(
    to.target.x - from.target.x,
    to.target.y - from.target.y,
    to.target.z - from.target.z
  );
  if (travel < 1e-9) return { bend, start: 0, length: Math.abs(Math.log(to.distance / from.distance)) / bend, travel };
  const [w0, w1] = [from.distance, to.distance];
  const spread = w1 * w1 - w0 * w0;
  const start = -Math.asinh((spread + 4 * travel * travel) / (4 * w0 * travel));
  const end = -Math.asinh((spread - 4 * travel * travel) / (4 * w1 * travel));
  return { bend, start, length: (end - start) / bend, travel };
}
/** How many times over the view changes on the way: what the flight's time is set by. */
export const deepFlightLength = (from: Shot, to: Shot) => deepPath(from, to).length;

export function cameraPosition(shot: Shot): { x: number; y: number; z: number } {
  const flat = shot.distance * Math.cos(shot.elevation);
  return {
    x: shot.target.x + flat * Math.cos(shot.azimuth),
    y: shot.target.y + shot.distance * Math.sin(shot.elevation),
    z: shot.target.z + flat * Math.sin(shot.azimuth),
  };
}
