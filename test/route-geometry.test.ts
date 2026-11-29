import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { unwrapLongitudes, unwrapRoute, unwrapLngFrom } from "../lib/route-geometry";

const maxStep = (a: number[]) => Math.max(0, ...a.slice(1).map((v, i) => Math.abs(v - a[i])));

test("no crossing: unchanged", () => {
  assert.deepEqual(unwrapLongitudes([-10, 20, 150, 170]), [-10, 20, 150, 170]);
  assert.deepEqual(unwrapLongitudes([]), []);
});

test("east to west crossing continues past +180", () => {
  assert.deepEqual(unwrapLongitudes([158.6, -170.8]), [158.6, 189.2]);
});

test("west to east crossing continues past -180", () => {
  assert.deepEqual(unwrapLongitudes([-170.8, 158.6]), [-170.8, -201.4]);
});

test("two crossings keep every step <= 180 and return to the same side", () => {
  const out = unwrapLongitudes([170, -170, -100, 170, 175]);
  assert.deepEqual(out, [170, 190, 260, 170, 175]);
  assert.ok(maxStep(out) <= 180);
});

test("points exactly at +-180", () => {
  assert.deepEqual(unwrapLongitudes([180, -180]), [180, 180]);
  assert.deepEqual(unwrapLongitudes([-180, 180]), [-180, -180]);
  assert.equal(unwrapLngFrom(-180, 0), -180);
  assert.equal(unwrapLngFrom(180, 0), 180);
});

test("unwrapRoute leaves latitude alone", () => {
  assert.deepEqual(unwrapRoute([[158.6, 53], [-170.8, -14]]), [[158.6, 53], [189.2, -14]]);
});

test("real voyages never step more than 180 degrees after unwrapping", async () => {
  const files = (await readdir(new URL("../data/", import.meta.url))).filter(f => f.endsWith(".json"));
  for (const f of files) {
    let doc: any;
    try { doc = JSON.parse(await readFile(new URL(`../data/${f}`, import.meta.url), "utf8")); } catch { continue; }
    const wps: any[] = (doc.waypoints ?? doc.voyage?.waypoints ?? []).filter((w: any) => typeof w.longitude === "number");
    if (wps.length < 2) continue;
    wps.sort((a, b) => a.seq - b.seq);
    assert.ok(maxStep(unwrapLongitudes(wps.map(w => w.longitude))) <= 180, f);
  }
});

test("La Perouse Kamchatka -> Samoa takes the short way", async () => {
  const doc = JSON.parse(await readFile(new URL("../data/laperouse.json", import.meta.url), "utf8"));
  const w: any[] = [...doc.waypoints].sort((a, b) => a.seq - b.seq);
  const raw = w.map(x => x.longitude);
  assert.ok(maxStep(raw) > 180, "raw data really crosses the antimeridian");
  assert.ok(maxStep(unwrapLongitudes(raw)) <= 180);
});
