import assert from "node:assert/strict";
import { test } from "node:test";
import truth from "./fixtures/horizons-planets.json";
import { ALL_BODIES, distanceAu, heliocentricAu, lightTime, orbitAu, type Au, type BodyName } from "../lib/solar-ephemeris";

const J2000_JD = 2451545;
const ms = (jd: number) => Date.UTC(2000, 0, 1, 12) + (jd - J2000_JD) * 86400000;
const worst = (key: BodyName) =>
  Math.max(
    ...(truth.vectors as Record<string, number[][]>)[key].map(([jd, x, y, z]) => {
      const p = heliocentricAu(key, ms(jd));
      const q: Au = [x, y, z];
      const dot = p[0] * x + p[1] * y + p[2] * z;
      return (Math.acos(Math.min(1, dot / (distanceAu(p) * distanceAu(q)))) * 180) / Math.PI;
    }),
  );

test("every body of the neutral map is within a degree of JPL Horizons, whatever the year", () => {
  for (const key of ALL_BODIES) assert.ok(worst(key) < 0.7, `${key} is ${worst(key).toFixed(2)} degrees out`);
});

test("the orbit drawn is the orbit travelled", () => {
  const t = Date.UTC(1969, 6, 20);
  for (const key of ALL_BODIES) {
    const at = heliocentricAu(key, t);
    const near = Math.min(...orbitAu(key, t, 720).map((p) => distanceAu(p, at)));
    assert.ok(near < distanceAu(at) * 0.01, `${key} stands ${near} AU off its own line`);
  }
});

test("light takes eight minutes from the Sun and four hours from Neptune", () => {
  assert.equal(lightTime(1), "8 min");
  assert.equal(lightTime(0.0026), "1 s");
  assert.match(lightTime(30.07), /^4 h 10 min$/);
});
