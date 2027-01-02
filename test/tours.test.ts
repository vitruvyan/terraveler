import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { apart, type Km } from "@/lib/flybys";
import { isMoon, moonDirection, MOONS } from "@/lib/moon-ephemeris";
import { CASSINI_STAGES } from "@/lib/cassini-stages";
import { loadTour, ridePace, SHAPE_KM, tourPace } from "@/lib/tours";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const far = (v: Km) => Math.hypot(...v);

test("each meeting is as near and as quick as its stop says", async () => {
  const { rides } = await loadTour();
  for (const ride of rides) {
    const { at, km, aboveKm, kmS, body } = ride.stop;
    assert.ok(Math.abs(far(ride.craftAt(at)) - km) < 2, ride.stop.key);
    // Two are not round, and are measured where the craft went over them.
    assert.ok(Math.abs(ride.aboveAt(at) - aboveKm) < 2, `${ride.stop.key}: ${ride.aboveAt(at)}`);
    const flat = SHAPE_KM[body];
    if (!flat) assert.ok(Math.abs(km - ride.radiusKm - aboveKm) <= 1);
    else assert.ok(km - flat[0] <= aboveKm + 1 && aboveKm <= km - flat[2] + 1);
    const after = Math.min(ride.end, at + 5000); // the last one ends where it is nearest
    assert.ok(Math.abs((apart(ride.craftAt(at - 5000), ride.craftAt(after)) / (after - at + 5000)) * 1000 - kmS) < 0.05);
    if (!ride.look)
      for (const aside of [-10 * 60_000, 10 * 60_000])
        if (at + aside <= ride.end) assert.ok(far(ride.craftAt(at + aside)) > km);
    if (isMoon(body)) assert.ok(Math.abs(ride.radiusKm / MOONS[body].radius_km - 1) < 0.01);
  }
});

test("the figures of Cassini's passes are the ones JPL Horizons gives", async () => {
  const { rides } = await loadTour();
  assert.deepEqual(
    rides.map((r) => [r.stop.key, r.stop.aboveKm]),
    [
      ["phoebe", 2088],
      ["arrival", 20553],
      ["huygens", 60007],
      ["enceladus-south", 167],
      ["titan-lakes", 950],
      ["iapetus", 1631],
      ["plume/2008", 25],
      ["earth", 1152171],
      ["plume/2015", 49],
      ["finale/dive", 2964],
      ["finale/end", 1387],
    ]
  );
  for (let i = 1; i < rides.length; i++) assert.ok(rides[i].start > rides[i - 1].end);
});

test("a meeting lies on the path of the whole tour, and its moon on its circle", async () => {
  const { tour, rides } = await loadTour();
  for (const ride of rides)
    for (let t = ride.start; t <= ride.end; t += HOUR) {
      const moon = ride.moonAt(t);
      const craft = ride.craftAt(t).map((c, i) => c + moon[i]) as Km;
      assert.ok(apart(craft, tour.craftAt(t)) < 60 + 0.002 * far(craft) + 5);
      const { body } = ride.stop;
      if (!isMoon(body)) continue;
      const circle = moonDirection(body, t);
      const cos = moon.reduce((sum, c, i) => sum + c * circle[i], 0) / far(moon);
      assert.ok(Math.acos(cos) < (5.5 * Math.PI) / 180);
    }
});

test("Huygens comes down to the ground of Titan, ahead of Cassini, and its path is called a forecast", async () => {
  const { lander, radiusKm, start, stop, craftAt } = (await loadTour()).rides.find((r) => r.stop.key === "huygens")!;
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
  // A door for every meeting, and no door to nowhere.
  const doors = Object.entries(CASSINI_STAGES).flatMap(([stage, told]) => Object.keys(told.doors).map((key) => [stage, key]));
  assert.deepEqual(rides.map((r) => [r.stop.stage, r.stop.key]).sort(), doors.sort());
  for (const { account, lost, sources } of Object.values(CASSINI_STAGES)) {
    const told = [...account, ...(lost ? [lost] : [])];
    for (const p of told) {
      assert.ok(p.from.length > 0 && p.from.every((n) => sources[n]), p.text.slice(0, 40));
      assert.doesNotMatch(p.text, /["“”]/, "a quotation needs an editor first");
    }
    for (const i of sources.keys()) assert.ok(told.some((p) => p.from.includes(i)), sources[i].title);
  }
  const stop = (key: string) => rides.find((r) => r.stop.key === key)!.stop;
  const says = (stage: string, words: string) =>
    assert.ok(CASSINI_STAGES[stage].account.some((p) => p.text.includes(words)), `${stage}: ${words}`);
  assert.ok(stop("enceladus-south").aboveKm > 160);
  says("enceladus-south", "less than 170 kilometres");
  for (const [key, stage] of [["titan-lakes", "titan-lakes"], ["plume/2008", "plume"], ["plume/2015", "plume"]])
    says(stage, `${stop(key).aboveKm} kilometres above`);
  says("arrival", `some ${Math.round(stop("arrival").aboveKm / 1e4) * 10},000 kilometres above the clouds`);
  says("iapetus", `some 1,${Math.round(stop("iapetus").aboveKm / 100) * 100 - 1000} kilometres up`);
  assert.equal(Math.round(stop("finale/dive").kmS), 34);
  says("finale", "thirty-four kilometres a second");
});

test("the engine brakes Cassini for as long as its stage says", async () => {
  const { burn, stop } = (await loadTour()).rides.find((r) => r.stop.key === "arrival")!;
  assert.ok(burn && burn.from < stop.at && burn.to > stop.at);
  assert.ok(Math.abs((burn.to - burn.from) / 60_000 - 96) <= 1);
});

test("Cassini is in the shadow when it looks back at Earth, and not yet at the hour that Earth had", async () => {
  const { look, craftAt, stop, start, end } = (await loadTour()).rides.find((r) => r.stop.key === "earth")!;
  /** How far outside the planet's own half-width the Sun stands, behind it. */
  const clear = (t: number) => {
    const sun = look!.sunAt(t).map((c) => c / far(look!.sunAt(t)));
    const craft = craftAt(t);
    const along = craft.reduce((sum, c, i) => sum + c * sun[i], 0);
    assert.ok(along < 0, "Saturn is between them");
    return Math.sqrt(far(craft) ** 2 - along ** 2) - 60268;
  };
  assert.ok(clear(stop.at) < 0);
  const light = (apart(look!.earthAt(stop.at), craftAt(stop.at)) / 299792.458) * 1000;
  assert.ok(Math.abs(stop.at - light - Date.UTC(2013, 6, 19, 21, 27)) < 60_000);
  assert.ok(clear(stop.at - light) > 0);
  // It is seen to go in and to come out.
  assert.ok(clear(start) > 0 && clear(end) > 0);
});

test("the last ride ends with the last signal, where the record of the tour ends", async () => {
  const { tour, rides } = await loadTour();
  const last = rides[rides.length - 1];
  assert.ok(last.stop.at === last.end || Math.abs(last.stop.at - last.end) < 1000);
  assert.ok(Math.abs(last.end - tour.end) < 1000);
  // It was received at 11:55:46 (NASA), after 83.4 minutes.
  assert.ok(Math.abs(last.end + 83.4 * 60_000 - Date.UTC(2017, 8, 15, 11, 55, 46)) < 60_000);
});

test("Phoebe is there for the whole approach", async () => {
  const { tour, rides } = await loadTour();
  const [phoebe, arrival] = rides;
  assert.ok(phoebe.moonFrom <= tour.start + HOUR && phoebe.moonUntil > arrival.end);
  // As far out as it goes, and it does not stand still.
  assert.ok(far(phoebe.moonAt(phoebe.stop.at)) > 10.5e6 && far(phoebe.moonAt(phoebe.stop.at)) < 15.1e6);
  assert.ok(apart(phoebe.moonAt(tour.start), phoebe.moonAt(phoebe.stop.at)) > 2e6);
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
    assert.ok(seconds > 8 && seconds < 60, `${ride.stop.key}: ${seconds}`);
  }
  let seconds = 0;
  for (let t = tour.start; t < tour.end; seconds += step) {
    const inside = rides.find((r) => t >= r.start && t < r.end);
    t = inside ? inside.end : t + tourPace(rides, t) * DAY * step;
  }
  assert.ok(seconds > 60 && seconds < 180, `tour: ${seconds}`);
});

test("the prototype is off the live site, and no door leads to it", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  assert.match(read("app/prototype/cassini/page.tsx"), /VERCEL_ENV === "production"\) notFound\(\)/);
  for (const path of ["lib/nav.ts", "app/sitemap.ts", "lib/worlds.ts", "lib/solar-doors.ts"])
    assert.doesNotMatch(read(path), /prototype/);
});
