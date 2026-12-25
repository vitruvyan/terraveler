/* The passage: from the whole room to the inside of one world, and back.
 *
 * It is one number, `way`: 0 in the orrery, 1 aboard. Everything that moves on
 * the way is worked out from it, so a passage can be taken either way, skipped,
 * or not shown at all. The camera goes in towards the globe, the globe opens,
 * the vessel is seen whole, her side comes away, and only then does the reader
 * see one room of her. */
import { MathUtils } from "three";
import type { Shot } from "./press";

const { smoothstep, lerp } = MathUtils;

/** Seconds from the orrery to the first line aboard. */
export const SECONDS = { opened: 11, ringed: 12.5 };
/** The way out is known by then, and so is every way after the first. */
export const OUTWARD = 2.3;
export const AGAIN = 1.6;
/** The guest is on the crown by here, and goes down inside. Nothing goes further before the vessel is ready. */
export const HATCH = 0.2;
/** From here on the orrery is out of sight. */
export const AWAY = 0.32;

/** Where the camera changes its mind: at the world, closer, at the whole vessel, and in. */
const AT_WORLD = 0.24, CLOSER = 0.46, AT_VESSEL = 0.68, GOING_IN = 0.78;

/** What the vessel and her world look like at a point of the way. `ringed`: the globe has no shell to open, only rings
 *  that fall into one plane, and the burin draws the vessel along them. */
export function passage(way: number, ringed: boolean) {
  const from = (a: number, b: number) => smoothstep(way, a, b);
  return {
    /** How far the guest has gone down through the crown. */
    down: from(HATCH, 0.29),
    globe: from(0.17, 0.56),
    seen: way > (ringed ? 0.3 : HATCH),
    vessel: ringed ? from(0.64, 0.82) : from(0.48, 0.7),
    /** Turned a little on the way in, or a wheel would be drawn as a circle on a wall. */
    yaw: ringed ? 0.68 * from(0.2, 0.38) * (1 - from(0.56, 0.7)) : 0,
    /** Still turning when it is drawn, at rest when the reader is in. */
    spin: ringed ? 1.3 * (1 - way) ** 2 : 0,
    drawn: ringed && way < 0.55 ? from(0.36, 0.52) * 1.001 : 1,
    /** Nothing stands behind a wheel in space: once the guest is in, the orrery goes down through the floor. */
    cleared: ringed ? from(0.3, 0.52) : 0,
    night: ringed ? from(0.2, 0.42) : 0,
    lamp: (room: number) => from(0.46 + room * 0.018, 0.6 + room * 0.018),
    lantern: from(0.5, 0.64),
  };
}

/** Slow at both ends, for whatever travels from one frame to another. */
const ease = (k: number) => k * k * k * (k * (k * 6 - 15) + 10);

/** From one frame to another the way a lens goes: evenly in scale, and straight at what it is going to. */
export function between(a: Shot, b: Shot, part: number): Shot {
  const k = ease(part);
  const w = a.w * (b.w / a.w) ** k, close = Math.abs(Math.log(b.w / a.w)) < 0.02, t = close ? k : (w - a.w) / (b.w - a.w);
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    z: lerp(a.z, b.z, t),
    w,
    h: a.h * (b.h / a.h) ** k,
    pitch: lerp(a.pitch, b.pitch, k),
    yaw: lerp(a.yaw, b.yaw, k),
  };
}

/** The camera's way. Without a vessel yet, it goes no further than the world. */
export function along(way: number, outside: Shot, world: Shot, vessel?: { whole: Shot; inside: Shot }): Shot {
  const leg = (from: number, to: number) => MathUtils.clamp((way - from) / (to - from), 0, 1);
  const closer = { ...world, w: world.w * 0.92, h: world.h * 0.92 };
  if (way < AT_WORLD) return between(outside, world, leg(0, AT_WORLD));
  if (way < CLOSER || !vessel) return between(world, closer, leg(AT_WORLD, CLOSER));
  if (way < AT_VESSEL) return between(closer, vessel.whole, leg(CLOSER, AT_VESSEL));
  return between(vessel.whole, vessel.inside, leg(GOING_IN, 1));
}
