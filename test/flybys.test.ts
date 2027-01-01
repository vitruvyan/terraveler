import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { apart, flybyPace, hasFlyby, loadFlyby, nearestMoon } from "@/lib/flybys";
import { moonsOf, MOONS, type MoonName } from "@/lib/moon-ephemeris";
import { PLANET_RADIUS_KM } from "@/lib/orrery-moons";
import { reachAt } from "@/lib/orrery-truth";
import { PLANET_RADII } from "@/lib/orrery-camera";

const voyage = JSON.parse(readFileSync("data/voyager2.json", "utf8"));
const open = async () => (await loadFlyby("voyager-2", "saturn"))!;
const size = (v: number[]) => Math.hypot(...v);

test("a flyby belongs to a published stage, and to the day it names", async () => {
  const saturn = await open();
  const stage = voyage.waypoints.find((w: { body?: string }) => w.body === "Saturn");
  assert.ok(stage.is_flyby && stage.event);
  assert.equal(new Date(saturn.closest.t).toISOString().slice(0, 10), stage.arrival_date);
  // "about 101,000 km above the cloud tops"
  assert.ok(Math.abs(saturn.closest.km - PLANET_RADIUS_KM.saturn - 101_000) < 2_000);
  assert.ok(hasFlyby("voyager-2", "saturn"));
  assert.ok(!hasFlyby("voyager-2", "mars"));
  assert.ok(!hasFlyby("solar-system", "saturn"));
});

test("the moments are where the path itself has them", async () => {
  const saturn = await open();
  for (const m of saturn.moments) {
    assert.ok(m.t >= saturn.start && m.t <= saturn.end);
    const from = (t: number) =>
      m.moon ? apart(saturn.craftAt(t), saturn.moonAt(m.moon, t)) : size(saturn.craftAt(t));
    assert.ok(Math.abs(from(m.t) - m.km) < 100, `${m.moon ?? "planet"}: ${from(m.t)} against ${m.km}`);
    if (m.rings) continue;
    for (const aside of [-600_000, 600_000]) assert.ok(from(m.t + aside) > from(m.t) - 1, `${m.moon} is not the nearest`);
  }
});

test("the craft moves as fast as it is said to, and smoothly", async () => {
  const saturn = await open();
  for (let t = saturn.start; t < saturn.end; t += 1_700_000) {
    const moved = apart(saturn.craftAt(t), saturn.craftAt(t + 10_000)) / 10;
    assert.ok(Math.abs(moved - saturn.speedsAt(t).planet) < 0.12, `${moved} at ${new Date(t).toISOString()}`);
  }
  assert.ok(saturn.speedsAt(saturn.end).sun - saturn.speedsAt(saturn.start).sun > 4);
});

test("every moon of the planet is there, at its own distance", async () => {
  const saturn = await open();
  for (const key of moonsOf("saturn"))
    for (const t of [saturn.start, saturn.closest.t, saturn.end])
      assert.ok(Math.abs(size(saturn.moonAt(key, t)) / MOONS[key].a_km - 1) < 0.04, key);
  const near = nearestMoon(saturn, moonsOf("saturn") as MoonName[], saturn.closest.t);
  assert.equal(near.moon, "enceladus");
});

test("the clock slows for the night itself, and the whole is about a minute", async () => {
  const saturn = await open();
  assert.ok(flybyPace(saturn, saturn.start) > 8 * flybyPace(saturn, saturn.closest.t));
  let seconds = 0;
  for (let t = saturn.start; t < saturn.end; seconds += 0.05) t += flybyPace(saturn, t) * 3_600_000 * 0.05;
  assert.ok(seconds > 35 && seconds < 75, `${seconds}`);
});

test("at true proportions the path and the planet are on one scale", async () => {
  const saturn = await open();
  const radius = reachAt("saturn", PLANET_RADIUS_KM.saturn, 1);
  assert.ok(Math.abs(reachAt("saturn", saturn.closest.km, 1) / radius - saturn.closest.km / PLANET_RADIUS_KM.saturn) < 1e-9);
  assert.ok(reachAt("saturn", saturn.closest.km, 0) > PLANET_RADII.saturn);
});
