import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { auToScreen, CENTER, projectRadius, samplePath, type ScaleMode } from "@/lib/orrery-scale";
import {
  bodyScale,
  cameraPosition,
  CAMERA_FOV,
  flybyCloseness,
  followShot,
  nearestLook,
  overviewShot,
  PLANET_RADII,
  routeLift,
  sunRadius,
  type Encounter,
} from "@/lib/orrery-camera";
import { ALL_PLANETS, planetPositionAu } from "@/lib/planet-ephemeris";
import { buildLegs, shipStateAt } from "@/lib/voyage-motion";

const DATA = JSON.parse(readFileSync(new URL("../data/voyager2.json", import.meta.url), "utf8"));
const legs = buildLegs(DATA.waypoints as any[], (wp) => {
  const a = (wp.theta_deg * Math.PI) / 180;
  return { x: wp.r_au * Math.cos(a), y: wp.r_au * Math.sin(a) };
});
const SCALES: ScaleMode[] = ["log", "linear"];
const ASPECTS = [390 / 844, 1, 16 / 9, 2.4];
const world = (x: number, y: number, scale: ScaleMode) => {
  const p = auToScreen(x, y, scale);
  return { x: p.x - CENTER, z: p.y - CENTER };
};
const encountersOn = (scale: ScaleMode): Encounter[] =>
  legs
    .filter((l) => l.wp.media?.length)
    .map((l) => {
      const key = ALL_PLANETS.find((k) => l.wp.body.toLowerCase().startsWith(k));
      return { ...world(l.x, l.y, scale), radius: key ? PLANET_RADII[key] * bodyScale(scale) : 0, arrival: l.arrival };
    });
/** Share of the half-height of the frame that the Sun's disc covers. */
const sunShare = (d: number, scale: ScaleMode) =>
  Math.tan(Math.asin(Math.min(1, sunRadius(scale) / d))) / Math.tan((CAMERA_FOV * Math.PI) / 360);

test("the opening shot shows the Sun as a disc: not a glare, not a dot", () => {
  const launch = world(legs[0].x, legs[0].y, "log");
  for (const aspect of ASPECTS)
    for (const sway of [-1, 0, 1]) {
      const at = cameraPosition(overviewShot(launch, aspect, sway));
      const share = sunShare(Math.hypot(at.x, at.y, at.z), "log");
      assert.ok(share > 0.03 && share < 0.1, `aspect ${aspect}: ${share}`);
    }
});

test("following the probe never brings the camera into the Sun", () => {
  for (const scale of SCALES) {
    const encounters = encountersOn(scale);
    const start = legs[0].arrival;
    const end = legs[legs.length - 1].departure;
    for (let i = 0; i <= 3000; i++) {
      const t = start + ((end - start) * i) / 3000;
      const ship = shipStateAt(t, legs);
      const at = world(ship.x, ship.y, scale);
      const probe = { ...at, y: routeLift(at.x, at.z, encounters) };
      for (const sway of [-1, 0, 1]) {
        const cam = cameraPosition(followShot(probe, flybyCloseness(t, encounters.slice(1)), 16 / 9, sway));
        const share = sunShare(Math.hypot(cam.x, cam.y, cam.z), scale);
        assert.ok(share < 0.3, `${scale} ${new Date(t).toISOString()}: Sun fills ${share}`);
      }
    }
  }
});

test("the probe clears every planet it visits", () => {
  for (const scale of SCALES)
    for (const e of encountersOn(scale)) {
      if (!e.radius) continue;
      // Anywhere over the disc, the route is above the surface at that point.
      for (let d = 0; d <= e.radius; d += e.radius / 20) {
        const surface = Math.sqrt(e.radius ** 2 - d ** 2);
        assert.ok(routeLift(e.x + d, e.z, [e]) > surface);
      }
    }
});

test("each flyby finds its planet waiting at the encounter mark", () => {
  for (const l of legs.filter((x) => x.wp.is_flyby)) {
    const key = ALL_PLANETS.find((k) => l.wp.body.toLowerCase().startsWith(k))!;
    const planet = planetPositionAu(key, l.arrival);
    const a = world(planet.x, planet.y, "log");
    const b = world(l.x, l.y, "log");
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < PLANET_RADII[key] * 0.5, l.wp.body);
  }
});

test("on the linear scale the inner planets stand outside the Sun", () => {
  for (const scale of SCALES)
    assert.ok(projectRadius(0.387, scale) - PLANET_RADII.mercury * bodyScale(scale) > sunRadius(scale));
});

test("the drawn route passes through the probe", () => {
  // The log projection bends a straight AU chord; the drawing has to bend too.
  const route = samplePath(legs.map((l) => [l.x, l.y] as [number, number]), 72).map(([x, y]) => world(x, y, "log"));
  const mid = legs[0].departure + (legs[1].arrival - legs[0].departure) * 0.5;
  const ship = shipStateAt(mid, legs);
  const at = world(ship.x, ship.y, "log");
  assert.ok(Math.min(...route.map((p) => Math.hypot(p.x - at.x, p.z - at.z))) < 1);
});

test("taking the camera by hand never throws it back from a close-up", () => {
  for (const scale of SCALES)
    for (const key of ALL_PLANETS) {
      const at = { x: 60, z: 0, radius: PLANET_RADII[key] * bodyScale(scale), arrival: 0 };
      const { distance } = followShot({ x: 60, y: 0, z: 0 }, { amount: 1, at }, 16 / 9, 0);
      const limit = nearestLook(scale, distance);
      assert.ok(limit <= distance, `${scale} ${key}`);
      assert.ok(limit > at.radius, `${scale} ${key}: inside the planet`);
    }
  // With no shot to preserve, the limit alone keeps the camera out of the Sun.
  for (const scale of SCALES) assert.ok(nearestLook(scale) > sunRadius(scale));
});
