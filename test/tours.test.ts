import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { apart, type Km } from "@/lib/flybys";
import { moonDirection, MOONS } from "@/lib/moon-ephemeris";
import { CASSINI_STAGES } from "@/lib/cassini-stages";
import { loadTour, ridePace, tourPace } from "@/lib/tours";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const far = (v: Km) => Math.hypot(...v);

test("each meeting is as near and as quick as its stop says", async () => {
  const { rides } = await loadTour();
  for (const ride of rides) {
    const { at, km, aboveKm, kmS } = ride.stop;
    assert.ok(Math.abs(far(ride.craftAt(at)) - km) < 2, ride.stop.key);
    assert.ok(Math.abs(km - ride.radiusKm - aboveKm) <= 1);
    assert.ok(Math.abs(apart(ride.craftAt(at - 5000), ride.craftAt(at + 5000)) / 10 - kmS) < 0.05);
    for (const aside of [-10 * 60_000, 10 * 60_000]) assert.ok(far(ride.craftAt(at + aside)) > km);
    assert.ok(Math.abs(ride.radiusKm / MOONS[ride.stop.body].radius_km - 1) < 0.01);
  }
});

test("the figures of Cassini's passes are the ones JPL Horizons gives", async () => {
  const { rides } = await loadTour();
  assert.deepEqual(rides.map((r) => [r.stop.key, r.stop.aboveKm]), [["huygens", 60007], ["enceladus-south", 168]]);
});

test("a meeting lies on the path of the whole tour, and its moon on its circle", async () => {
  const { tour, rides } = await loadTour();
  for (const ride of rides)
    for (let t = ride.start; t <= ride.end; t += HOUR) {
      const moon = ride.moonAt(t);
      const craft = ride.craftAt(t).map((c, i) => c + moon[i]) as Km;
      assert.ok(apart(craft, tour.craftAt(t)) < 60 + 0.002 * far(craft) + 5);
      const circle = moonDirection(ride.stop.body, t);
      const cos = moon.reduce((sum, c, i) => sum + c * circle[i], 0) / far(moon);
      assert.ok(Math.acos(cos) < (5.5 * Math.PI) / 180);
    }
});

test("Huygens comes down to the ground of Titan, ahead of Cassini, and its path is called a forecast", async () => {
  const { lander, radiusKm, start, stop, craftAt } = (await loadTour()).rides[0];
  assert.ok(lander?.predicted);
  assert.ok(Math.abs(far(lander.at(lander.down)) - radiusKm) < 2);
  assert.ok(far(lander.at(start)) < far(craftAt(start)));
  for (let t = start; t < lander.down; t += 5 * 60_000) assert.ok(far(lander.at(t)) > radiusKm - 2);
  assert.ok(lander.down > stop.at - 3 * HOUR && lander.down < stop.at + 2 * HOUR);
  // The forecast ends when it reaches the ground, not when its record does.
  assert.ok(far(lander.at(lander.down - 5 * 60_000)) - far(lander.at(lander.down)) > 1);
  assert.equal(new Date(lander.touched).toISOString(), "2005-01-14T11:38:11.000Z");
  assert.ok(Math.abs(lander.touched - lander.down) < 20 * 60_000);
});

test("every stage is told, on named sources, and its figures are the measured ones", async () => {
  const { rides } = await loadTour();
  assert.deepEqual(rides.map((r) => r.stop.key).sort(), Object.keys(CASSINI_STAGES).sort());
  for (const { account, lost, sources } of Object.values(CASSINI_STAGES)) {
    const told = [...account, ...(lost ? [lost] : [])];
    for (const p of told) {
      assert.ok(p.from.length > 0 && p.from.every((n) => sources[n]), p.text.slice(0, 40));
      assert.doesNotMatch(p.text, /["“”]/, "a quotation needs an editor first");
    }
    for (const i of sources.keys()) assert.ok(told.some((p) => p.from.includes(i)), sources[i].title);
  }
  const enceladus = rides.find((r) => r.stop.key === "enceladus-south")!;
  assert.match(CASSINI_STAGES["enceladus-south"].account[0].text, new RegExp(`\\b${enceladus.stop.aboveKm} kilometres`));
});

test("every day of the tour is in one turn, and the turns are short", async () => {
  const { tour } = await loadTour();
  for (let t = tour.start; t < tour.end; t += 3.3 * DAY) {
    const { from, to } = tour.turnAt(t);
    assert.ok(from <= t && t < to);
    assert.ok(to - from < 160 * DAY);
  }
  assert.equal(tour.turnAt(tour.end).to, tour.end);
});

test("the whole plays in under three minutes, and each meeting in under one", async () => {
  const { tour, rides } = await loadTour();
  const step = 0.05;
  for (const ride of rides) {
    let seconds = 0;
    for (let t = ride.start; t < ride.end; seconds += step) t += ridePace(ride, t) * HOUR * step;
    assert.ok(seconds > 15 && seconds < 75, `${ride.stop.key}: ${seconds}`);
  }
  let seconds = 0;
  for (let t = tour.start; t < tour.end; seconds += step) {
    const inside = rides.find((r) => t >= r.start && t < r.end);
    t = inside ? inside.end : t + tourPace(rides, t) * DAY * step;
  }
  assert.ok(seconds > 60 && seconds < 150, `tour: ${seconds}`);
});

test("the prototype is off the live site, and no door leads to it", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  assert.match(read("app/prototype/cassini/page.tsx"), /VERCEL_ENV === "production"\) notFound\(\)/);
  for (const path of ["lib/nav.ts", "app/sitemap.ts", "lib/worlds.ts", "lib/solar-doors.ts"])
    assert.doesNotMatch(read(path), /prototype/);
});
