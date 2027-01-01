import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { apart, flybyPace, hasFlyby, loadFlyby, nearestMoon } from "@/lib/flybys";
import { moonsOf, MOONS, type MoonName } from "@/lib/moon-ephemeris";
import { CAMERA_FOV, cameraPosition, PLANET_RADII, rideShot } from "@/lib/orrery-camera";
import { PLANET_RADIUS_KM } from "@/lib/orrery-moons";
import { reachAt } from "@/lib/orrery-truth";

const voyage = JSON.parse(readFileSync("data/voyager2.json", "utf8"));
const size = (v: number[]) => Math.hypot(...v);
/** Each planet, and how near the craft came to its centre, km, as JPL has it. */
const PASSES = { jupiter: 721_375, saturn: 160_691, uranus: 107_154, neptune: 29_236 } as const;

test("the notes of the stages are for a reader, and name no field of the data", () => {
  for (const w of voyage.waypoints) {
    assert.doesNotMatch(w.date_note, /\w_\w|\b_\w/, `stage ${w.seq}`);
    // A place nobody measured says so.
    if (!w.is_flyby) assert.match(w.date_note, /not a measured position/, `stage ${w.seq}`);
  }
});

for (const planet of Object.keys(PASSES) as (keyof typeof PASSES)[]) {
  const open = async () => (await loadFlyby("voyager-2", planet))!;

  test(`${planet}: the flyby belongs to a published stage, and to the day it names`, async () => {
    const flyby = await open();
    const stage = voyage.waypoints.find((w: { body?: string }) => w.body?.toLowerCase() === planet);
    assert.ok(hasFlyby("voyager-2", planet) && stage.is_flyby && stage.event);
    assert.equal(new Date(flyby.closest.t).toISOString().slice(0, 10), stage.arrival_date);
    assert.ok(Math.abs(flyby.closest.km - PASSES[planet]) < 20, `${flyby.closest.km}`);
  });

  test(`${planet}: the stage gives the height the flyby flies`, async () => {
    const stage = voyage.waypoints.find((w: { body?: string }) => w.body?.toLowerCase() === planet);
    const told = Number(/about ([\d,]+) km above the cloud tops/.exec(stage.date_note)![1].replaceAll(",", ""));
    const flown = (await open()).closest.km - PLANET_RADIUS_KM[planet];
    assert.ok(Math.abs(told - flown) < 1000, `${told} against ${flown}`);
  });

  test(`${planet}: the moments are where the path itself has them`, async () => {
    const flyby = await open();
    for (const m of flyby.moments) {
      assert.ok(m.t >= flyby.start && m.t <= flyby.end);
      const from = (t: number) =>
        m.moon ? apart(flyby.craftAt(t), flyby.moonAt(m.moon, t)) : size(flyby.craftAt(t));
      assert.ok(Math.abs(from(m.t) - m.km) < 100, `${m.moon ?? planet}: ${from(m.t)} against ${m.km}`);
      if (m.rings) continue;
      for (const aside of [-600_000, 600_000])
        assert.ok(from(m.t + aside) > from(m.t) - 1, `${m.moon ?? planet} is not the nearest`);
    }
  });

  test(`${planet}: the craft moves as fast as it is said to, and smoothly`, async () => {
    const flyby = await open();
    for (let t = flyby.start; t < flyby.end; t += 1_700_000) {
      const moved = apart(flyby.craftAt(t), flyby.craftAt(t + 10_000)) / 10;
      const said = flyby.speedsAt(t + 5_000).planet;
      assert.ok(Math.abs(moved / said - 1) < 0.01, `${moved} against ${said} at ${new Date(t).toISOString()}`);
    }
  });

  test(`${planet}: every moon is there, at its own distance`, async () => {
    const flyby = await open();
    for (const key of moonsOf(planet))
      for (const t of [flyby.start, flyby.closest.t, flyby.end])
        assert.ok(Math.abs(size(flyby.moonAt(key, t)) / MOONS[key].a_km - 1) < 0.04, key);
  });

  test(`${planet}: the clock slows for the pass itself, and the whole is about a minute`, async () => {
    const flyby = await open();
    assert.ok(flybyPace(flyby, flyby.start) > 2 * flybyPace(flyby, flyby.closest.t));
    let seconds = 0;
    for (let t = flyby.start; t < flyby.end; seconds += 0.05) t += flybyPace(flyby, t) * 3_600_000 * 0.05;
    assert.ok(seconds > 35 && seconds < 75, `${seconds}`);
  });

  test(`${planet}: riding along, the craft and the planet are both in view`, async () => {
    const flyby = await open();
    const half = Math.tan((CAMERA_FOV * Math.PI) / 360);
    const unit = (v: number[]) => v.map((c) => c / size(v));
    const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const dot = (a: number[], b: number[]) => a.reduce((sum, c, i) => sum + c * b[i], 0);
    for (const aspect of [0.5, 1.2, 1.8])
      for (let t = flyby.start; t <= flyby.end; t += 900_000) {
        const [x, y, z] = flyby.craftAt(t);
        const shot = rideShot({ planet: { x: 0, y: 0, z: 0 }, radius: PLANET_RADIUS_KM[planet], craft: { x, y, z } }, aspect, 0);
        const eye = cameraPosition(shot);
        const at = [eye.x, eye.y, eye.z];
        const ahead = unit([shot.target.x - at[0], shot.target.y - at[1], shot.target.z - at[2]]);
        const right = unit(cross(ahead, [0, 1, 0]));
        const up = cross(right, ahead);
        for (const point of [[0, 0, 0], [x, y, z]]) {
          const from = point.map((c, i) => c - at[i]);
          const deep = dot(from, ahead);
          assert.ok(deep > 0);
          assert.ok(Math.abs(dot(from, right)) / deep < half * aspect * 0.8, `${aspect} ${new Date(t).toISOString()}`);
          assert.ok(Math.abs(dot(from, up)) / deep < half * 0.8, `${aspect} ${new Date(t).toISOString()}`);
        }
      }
  });

  test(`${planet}: at true proportions the path and the planet are on one scale`, () => {
    const radius = PLANET_RADIUS_KM[planet];
    const ratio = reachAt(planet, PASSES[planet], 1) / reachAt(planet, radius, 1);
    assert.ok(Math.abs(ratio - PASSES[planet] / radius) < 1e-9);
    assert.ok(reachAt(planet, PASSES[planet], 0) > PLANET_RADII[planet]);
  });
}

test("there is no flyby where no stage tells one", () => {
  assert.ok(!hasFlyby("voyager-2", "mars"));
  assert.ok(!hasFlyby("voyager-2", null));
  assert.ok(!hasFlyby("solar-system", "saturn"));
});

test("three planets sent the craft on faster, and Neptune slower", async () => {
  for (const planet of Object.keys(PASSES) as (keyof typeof PASSES)[]) {
    const flyby = (await loadFlyby("voyager-2", planet))!;
    const gain = flyby.speedsAt(flyby.end).sun - flyby.speedsAt(flyby.start).sun;
    assert.equal(gain > 0, planet !== "neptune", `${planet} ${gain}`);
  }
});

test("the nearest moon is the one the craft is nearest", async () => {
  const saturn = (await loadFlyby("voyager-2", "saturn"))!;
  assert.equal(nearestMoon(saturn, moonsOf("saturn") as MoonName[], saturn.closest.t).moon, "enceladus");
});
