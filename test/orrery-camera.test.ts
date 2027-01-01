import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { auToScreen, CENTER, projectRadius, samplePath, type ScaleMode } from "@/lib/orrery-scale";
import {
  bodyAt,
  bodyScale,
  cameraPosition,
  CAMERA_FOV,
  flightShot,
  flybyCloseness,
  followShot,
  moonShot,
  nearestLook,
  overviewShot,
  planetShot,
  PLANET_RADII,
  PLANET_REACH,
  routeLift,
  shortestTurn,
  sunRadius,
  sunShot,
  zoomShot,
  type Encounter,
  type Shot,
} from "@/lib/orrery-camera";
import { ALL_PLANETS, planetPositionAu } from "@/lib/planet-ephemeris";
import { ALL_MOONS, moonDirection, MOONS, moonsOf } from "@/lib/moon-ephemeris";
import { moonExtent, moonOrbit, moonRadius } from "@/lib/orrery-moons";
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

const planetShots = (t: number, scale: ScaleMode) => {
  const launch = world(legs[0].x, legs[0].y, scale);
  const bodies = ALL_PLANETS.map((key) => {
    const au = planetPositionAu(key, t);
    const at = world(au.x, au.y, scale);
    const near = { ...at, radius: PLANET_RADII[key] * bodyScale(scale), arrival: 0 };
    return { key, near, shot: planetShot(near, PLANET_REACH[key] ?? 1, 16 / 9, 0) };
  });
  const shots: Record<string, Shot> = {
    system: overviewShot(launch, 16 / 9, 0),
    sun: sunShot(launch, sunRadius(scale), 16 / 9, 0),
    ...Object.fromEntries(bodies.map((b) => [b.key, b.shot])),
  };
  return { bodies, shots };
};

test("taking the camera by hand never throws it back from a close-up", () => {
  for (const scale of SCALES)
    for (const { key, near, shot } of planetShots(legs[0].arrival, scale).bodies) {
      const limit = nearestLook(near.radius, shot.distance);
      assert.ok(limit <= shot.distance, `${scale} ${key}`);
      assert.ok(limit > near.radius, `${scale} ${key}: inside the planet`);
      assert.ok(limit < shot.distance * 0.75, `${scale} ${key}: nothing left to zoom`);
    }
});

test("flying from any body to any other never goes through the Sun or a planet", () => {
  const start = legs[0].arrival;
  const end = legs[legs.length - 1].departure;
  for (const scale of SCALES)
    for (let i = 0; i <= 12; i++) {
      const { bodies, shots } = planetShots(start + ((end - start) * i) / 12, scale);
      for (const a of Object.keys(shots))
        for (const b of Object.keys(shots))
          for (let s = 0; s <= 40; s++) {
            const cam = cameraPosition(flightShot(shots[a], shots[b], s / 40));
            assert.ok(Math.hypot(cam.x, cam.y, cam.z) > sunRadius(scale) * 1.4, `${scale} ${a} to ${b}: Sun`);
            for (const { key, near } of bodies)
              assert.ok(
                Math.hypot(cam.x - near.x, cam.y, cam.z - near.z) > near.radius * 1.15,
                `${scale} ${a} to ${b}: ${key}`
              );
          }
    }
});

test("a flight begins and ends exactly on its two shots", () => {
  const { shots } = planetShots(legs[0].arrival, "log");
  for (const [k, shot] of [[0, shots.earth], [1, shots.neptune]] as const) {
    const at = cameraPosition(flightShot(shots.earth, shots.neptune, k));
    const wanted = cameraPosition(shot);
    assert.ok(Math.hypot(at.x - wanted.x, at.y - wanted.y, at.z - wanted.z) < 1e-6);
  }
  assert.ok(Math.abs(shortestTurn(3, -3)) < 0.3);
});

test("zooming closes on the subject and stops at its limit", () => {
  const shot = followShot({ x: 200, y: 0, z: 0 }, { amount: 0, at: null }, 16 / 9, 0);
  const near = zoomShot(shot, 0.01, { x: 200, y: 0, z: 0 }, 8);
  assert.equal(near.distance, 8);
  assert.ok(Math.abs(near.target.x - 200) < 1);
  assert.deepEqual(zoomShot(shot, 1, { x: 200, y: 0, z: 0 }, 8), shot);
});

test("a moon is looked at from outside its planet, with the planet beyond it", () => {
  for (const iso of ["1977-08-20", "1981-08-26", "1986-01-24", "1989-08-25", "2005-01-14"])
    for (const key of ALL_MOONS)
      for (const aspect of ASPECTS)
        for (const sway of [-1, 0, 1]) {
          const t = Date.parse(iso);
          const home = MOONS[key].planet;
          const au = planetPositionAu(home, t);
          const planet = world(au.x, au.y, "log");
          const [x, y, z] = moonDirection(key, t).map((c) => c * moonOrbit(key));
          const moon = { x: planet.x + x, y: z, z: planet.z - y };
          const eye = cameraPosition(moonShot(planet, moon, moonRadius(key), aspect, sway));
          const toPlanet = Math.hypot(eye.x - planet.x, eye.y, eye.z - planet.z);
          assert.ok(toPlanet > PLANET_RADII[home] * 1.5, `${key} ${iso}: the camera is in ${home}`);
        }
});

test("a planet's moons fit the frame beside it, on a phone as on a desk", () => {
  const half = Math.tan((CAMERA_FOV * Math.PI) / 360);
  for (const planet of ALL_PLANETS) {
    const moons = moonExtent(planet);
    if (!moons) continue;
    assert.ok(moonsOf(planet).length > 0);
    for (const aspect of ASPECTS) {
      const at: Encounter = { x: 150, z: 0, radius: PLANET_RADII[planet], arrival: 0, moons };
      const { distance } = planetShot(at, 1, aspect, 0);
      assert.ok(moons.across * 0.85 < distance * half * aspect, `${planet} at ${aspect}`);
      assert.ok(moons.up <= distance * half + 1e-9, `${planet} at ${aspect}, upward`);
    }
  }
});

test("a finger on a moon means the moon, and on bare globe the planet", () => {
  const saturn = { view: "saturn" as const, x: 200, y: 300, r: 60, moon: false };
  const titan = { view: "titan" as const, x: 300, y: 300, r: 4, moon: true };
  const mimas = { view: "mimas" as const, x: 230, y: 300, r: 1.5, moon: true }; // in front of the globe
  const all = [saturn, titan, mimas];
  assert.equal(bodyAt(300, 300, all, 24)?.view, "titan");
  assert.equal(bodyAt(318, 312, all, 24)?.view, "titan", "a near miss");
  assert.equal(bodyAt(233, 305, all, 24)?.view, "mimas", "the moon before the globe behind it");
  assert.equal(bodyAt(170, 300, all, 24)?.view, "saturn");
  assert.equal(bodyAt(300, 420, all, 44), null, "open sky holds nothing");
});
