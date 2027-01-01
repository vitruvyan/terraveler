/**
 * The true path of a probe past a planet, and the line to the moon it is
 * nearest. Part of the voyage layer: see docs/NEUTRAL_MAP.md.
 *
 * Everything here is measured from the planet's centre, in a group that stands
 * where the planet stands. At true proportions Saturn is smaller than the last
 * digit of its own distance from the Sun, so nothing may be placed from there.
 */
import * as THREE from "three";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { buildPins, eclipticToWorld, type Pins } from "@/components/solar/bodies";
import type { Flyby, Km } from "@/lib/flybys";
import { reachAt } from "@/lib/orrery-truth";

const BETWEEN = 3; // points drawn between two rows of the record
const TICK_MS = 6 * 3_600_000;

/** From km round the planet to the scene, with the proportions at `k`. */
export function aroundPlanet(flyby: Flyby, km: Km, k: number, out = new THREE.Vector3()): THREE.Vector3 {
  const r = Math.hypot(...km);
  return eclipticToWorld(km, out).multiplyScalar(reachAt(flyby.planet, r, k) / r);
}

export interface FlybyPath {
  group: THREE.Group;
  /** Draw the path up to `t`, and the line from the craft to `moon`. */
  draw(flyby: Flyby, t: number, k: number, moon: THREE.Vector3 | null): void;
}

export function buildFlybyPath(colors: { route: THREE.Color; brass: THREE.Color }): FlybyPath {
  const group = new THREE.Group();
  group.visible = false;
  const line = (color: THREE.Color, linewidth: number, opacity: number) => {
    const made = new Line2(
      new LineGeometry(),
      new LineMaterial({ color: color.getHex(), linewidth, opacity, transparent: opacity < 1, depthWrite: false })
    );
    made.frustumCulled = false;
    group.add(made);
    return made;
  };
  const ahead = line(colors.route, 1.1, 0.42);
  const done = line(colors.route, 2.2, 1);
  const toMoon = line(colors.brass, 1, 0.75);
  // One dot every six hours: where they crowd the craft is slow.
  let ticks: Pins | null = null;

  let times: number[] = [];
  let points: THREE.Vector3[] = [];
  let drawn: { flyby: Flyby; k: number } | null = null;

  function lay(on: Line2, list: THREE.Vector3[]) {
    on.visible = list.length > 1;
    if (!on.visible) return;
    on.geometry.dispose();
    on.geometry = new LineGeometry();
    on.geometry.setPositions(list.flatMap((v) => [v.x, v.y, v.z]));
  }

  return {
    group,
    draw(flyby, t, k, moon) {
      if (drawn?.flyby !== flyby || drawn.k !== k) {
        if (ticks && drawn?.flyby !== flyby) {
          group.remove(ticks.points);
          ticks.points.geometry.dispose();
          ticks = null;
        }
        drawn = { flyby, k };
        times = flyby.times.flatMap((at, i) => {
          const next = flyby.times[i + 1];
          return next === undefined ? [at] : Array.from({ length: BETWEEN }, (_, s) => at + ((next - at) * s) / BETWEEN);
        });
        points = times.map((at) => aroundPlanet(flyby, flyby.craftAt(at), k));
        lay(ahead, points);
        const on: THREE.Vector3[] = [];
        for (let at = Math.ceil(flyby.start / TICK_MS) * TICK_MS; at <= flyby.end; at += TICK_MS)
          on.push(aroundPlanet(flyby, flyby.craftAt(at), k));
        if (!ticks) {
          ticks = buildPins(on.map(() => ({ color: colors.route, px: 5 })), Math.min(window.devicePixelRatio || 1, 2));
          group.add(ticks.points);
        }
        on.forEach((at, i) => ticks!.set(i, at, 0.9));
      }
      const craft = aroundPlanet(flyby, flyby.craftAt(t), k);
      const passed = times.findIndex((at) => at >= t);
      lay(done, [...points.slice(0, passed < 0 ? points.length : passed), craft]);
      lay(toMoon, moon ? [craft, moon] : []);
    },
  };
}
