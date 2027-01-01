import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  ALL_MOONS,
  moonDirection,
  moonMoment,
  moonPeriodDays,
  moonPole,
  MOONS,
  moonsOf,
  moonVisits,
  visitOn,
  type MoonName,
} from "@/lib/moon-ephemeris";
import { PLANET_RADII } from "@/lib/orrery-camera";
import { moonOrbit, moonOrbitRadii, moonRadius } from "@/lib/orrery-moons";
import { ALL_PLANETS, planetPole } from "@/lib/planet-ephemeris";
import { MOON_TEXTURES } from "@/components/solar/moons";

const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/horizons-moons.json", import.meta.url), "utf8"));
const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
const degrees = (a: number[], b: number[]) =>
  (Math.acos(Math.min(1, Math.max(-1, dot(a, b) / Math.hypot(...a) / Math.hypot(...b)))) * 180) / Math.PI;
const ms = (jd: number) => (jd - 2440587.5) * 86_400_000;

test("every moon stands where Horizons puts it, on dates the fit never saw", () => {
  for (const key of ALL_MOONS) {
    const rows = FIXTURE.vectors[key] as number[][];
    assert.equal(rows.length, 7, key);
    for (const [jd, ...km] of rows) {
      const miss = degrees(moonDirection(key, ms(jd)), km);
      assert.ok(miss <= MOONS[key].error_deg + 0.3, `${key} at ${jd}: ${miss.toFixed(1)} degrees out`);
    }
  }
});

test("no moon is worse than the map's note admits", () => {
  for (const key of ALL_MOONS) assert.ok(MOONS[key].error_deg < 10, key);
});

test("a planet's poles agree with the orbits of the moons over its equator", () => {
  const over: [MoonName, number][] = [["phobos", 1], ["ganymede", 1], ["dione", 1], ["titania", -1]];
  const t = Date.UTC(2000, 0, 1);
  for (const [key, sense] of over) {
    const north = planetPole(MOONS[key].planet).map((c) => c * sense);
    const off = degrees(moonPole(key, t), north);
    assert.ok(off < 1.5, `${key}: ${off.toFixed(2)}`);
  }
});

test("Triton goes round backwards", () => {
  assert.ok(dot(moonPole("triton", Date.UTC(1989, 7, 25)), planetPole("neptune")) < 0);
});

test("the periods are the known ones", () => {
  const known: Partial<Record<MoonName, number>> = { moon: 27.32, io: 1.769, titan: 15.95, triton: 5.877, miranda: 1.413 };
  for (const [key, days] of Object.entries(known))
    assert.ok(Math.abs(moonPeriodDays(key as MoonName) - days) < 0.01, key);
});

test("drawn moons keep their order and never touch the ring, the route or each other", () => {
  for (const planet of ALL_PLANETS) {
    const keys = moonsOf(planet);
    keys.forEach((key, i) => {
      const inner = moonOrbit(key) - moonRadius(key);
      assert.ok(inner > PLANET_RADII[planet] * 2.3, `${key} is in the ring's room`);
      if (i > 0) {
        const last = keys[i - 1];
        assert.ok(inner > moonOrbit(last) + moonRadius(last), `${key} would graze ${last}`);
      }
      assert.ok(moonOrbitRadii(key) < 3.7, key);
    });
  }
});

test("on the day of a flyby the moons stand as they did at closest approach", () => {
  const visits = moonVisits("voyager-2");
  assert.deepEqual(visits.map((v) => v.planet), ["jupiter", "saturn", "uranus", "neptune"]);
  const midnight = Date.UTC(1979, 6, 9);
  assert.equal(moonMoment(midnight, visits), Date.parse("1979-07-09T22:30Z"));
  assert.equal(moonMoment(midnight - 1, visits), midnight - 1);
  assert.equal(visitOn(midnight, visits)?.moons.ganymede?.km, 61972);
  assert.deepEqual(moonVisits("magellan"), []);
});

test("Voyager 2's stages open on the day the data says the flyby was", () => {
  const { waypoints } = JSON.parse(readFileSync(new URL("../data/voyager2.json", import.meta.url), "utf8"));
  const days = (waypoints as { is_flyby?: boolean; arrival_date?: string }[]).filter((w) => w.is_flyby);
  for (const v of moonVisits("voyager-2"))
    assert.ok(
      days.some((w) => JSON.stringify(w).includes(new Date(v.closest).toISOString().slice(0, 10))),
      v.planet
    );
});

test("every map a moon asks for is there, and credited", () => {
  const credits = readFileSync(new URL("../public/textures/CREDITS.md", import.meta.url), "utf8");
  for (const file of Object.values(MOON_TEXTURES)) {
    assert.ok(existsSync(new URL(`../public/textures/${file}`, import.meta.url)), file);
    assert.ok(credits.includes(file.replace("moons/", "")), `${file} has no credit`);
  }
});
