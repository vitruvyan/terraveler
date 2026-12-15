import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

import { EPOCHS, MAX_EPOCH_DISTANCE, epochFor, voyageYear, yearOf } from "../lib/historical-maps";

/**
 * The period basemap under a voyage is chosen by date. It once fell through to
 * 1715 for every voyage without a start date, so Faxian's India of 406 was
 * drawn — and labelled on hover — as the Mughal Empire. These tests pin the
 * rule (nearest era, dated by the stops when needed, nothing rather than the
 * wrong century) and check every bundled Earth voyage against it.
 */

const root = new URL("../", import.meta.url);
const json = (rel: string) => JSON.parse(readFileSync(new URL(rel, root), "utf8"));

test("yearOf reads partial and early dates", () => {
  assert.equal(yearOf("1519-02"), 1519);
  assert.equal(yearOf("399"), 399);
  assert.equal(yearOf("0399-01-01"), 399);
  assert.equal(yearOf("399-400"), 399);
  assert.equal(yearOf("c. 406"), 406);
  assert.equal(yearOf(null), null);
  assert.equal(yearOf(""), null);
});

test("a voyage without a start date is dated by its first dated stop", () => {
  assert.equal(voyageYear(null, [{ seq: 2, arrival_date: "400" }, { seq: 1, arrival_date: null }, { seq: 3, arrival_date: "c. 412" }]), 400);
  // A stray early date mid-route (Xuanzang's misattributed stop 32) must not win.
  assert.equal(voyageYear(null, [{ seq: 1, arrival_date: "629" }, { seq: 32, arrival_date: "c. 412" }]), 629);
  assert.equal(voyageYear("1768-08", [{ arrival_date: "1700" }]), 1768);
  assert.equal(voyageYear(null, []), null);
});

test("no default era: undated or far-off voyages get no period borders", () => {
  assert.equal(epochFor(null), null);
  assert.equal(epochFor(-500), null);
  assert.equal(epochFor(1000), null);
  assert.equal(epochFor(2020), null);
  assert.equal(epochFor(399)?.year, 400);
});

test("every era's power names exist in that era's file", () => {
  const years = EPOCHS.map((e) => e.year);
  assert.deepEqual(years, [...years].sort((a, b) => a - b), "EPOCHS must be ascending");
  for (const epoch of EPOCHS) {
    const data = json(`public${epoch.file}`);
    const values = new Set<string>();
    for (const f of data.features) {
      for (const k of ["NAME", "SUBJECTO"]) if (f.properties?.[k]) values.add(f.properties[k]);
    }
    for (const power of epoch.powers) {
      for (const m of power.match) {
        assert.ok(values.has(m), `${epoch.year}: "${m}" (${power.label}) is not in ${epoch.file}`);
      }
    }
  }
});

test("every bundled Earth voyage is drawn over an era within reach", () => {
  const files = readdirSync(new URL("data/", root)).filter((f) => f.endsWith(".json"));
  let checked = 0;
  for (const file of files) {
    const bundle = json(`data/${file}`);
    if (!bundle?.voyage || !Array.isArray(bundle.waypoints)) continue;
    if (bundle.voyage.kind === "space" || (bundle.voyage.body ?? "earth") !== "earth") continue;
    const year = voyageYear(bundle.voyage.start_date, bundle.waypoints);
    assert.notEqual(year, null, `${file}: no date on the voyage or any stop`);
    const epoch = epochFor(year);
    assert.ok(epoch, `${file} (${year}): no reconstruction within ${MAX_EPOCH_DISTANCE} years`);
    checked++;
  }
  assert.ok(checked >= 20, `expected the Earth voyages, checked ${checked}`);
});

test("Faxian and Xuanzang are no longer drawn on the 1715 map", () => {
  const faxian = json("data/faxian-399.json");
  const xuanzang = json("data/xuanzang-629.json");
  assert.equal(epochFor(voyageYear(faxian.voyage.start_date, faxian.waypoints))?.year, 400);
  assert.equal(epochFor(voyageYear(xuanzang.voyage.start_date, xuanzang.waypoints))?.year, 600);
});
