import { test } from "node:test";
import assert from "node:assert/strict";
import { stageNow, type Renumbering } from "../lib/waypointRenumbering";

// boudeuse-1766 shape: two renumberings applied a month apart.
const LEDGER: Renumbering[] = [
  { id: 1, voyage_slug: "boudeuse-1766", old_to_new: { "11": 12, "12": 13 }, applied_at: "2026-12-01T10:00:00Z" },
  { id: 2, voyage_slug: "boudeuse-1766", old_to_new: { "2": 3, "13": 14 }, applied_at: "2027-01-01T10:00:00Z" },
  { id: 3, voyage_slug: "cook-1768", old_to_new: { "12": 99 }, applied_at: "2026-11-01T10:00:00Z" },
];

test("a suggestion written before both renumberings goes through both, in order", () => {
  assert.deepEqual(stageNow("boudeuse-1766", 12, "2026-09-12T00:00:00Z", LEDGER), { was: 12, now: 14 });
  assert.deepEqual(stageNow("boudeuse-1766", 11, "2026-09-12T00:00:00Z", LEDGER), { was: 11, now: 12 });
});

test("a suggestion written between them goes through the later one only", () => {
  assert.deepEqual(stageNow("boudeuse-1766", 12, "2026-12-15T00:00:00Z", LEDGER), { was: 12, now: 12 });
  assert.deepEqual(stageNow("boudeuse-1766", 2, "2026-12-15T00:00:00Z", LEDGER), { was: 2, now: 3 });
});

test("other voyages, missing numbers and undated records are left as written", () => {
  assert.deepEqual(stageNow("boudeuse-1766", 6, "2026-09-12T00:00:00Z", LEDGER), { was: 6, now: 6 });
  assert.deepEqual(stageNow("pizarro-1532", 12, "2026-09-12T00:00:00Z", LEDGER), { was: 12, now: 12 });
  assert.deepEqual(stageNow("boudeuse-1766", 12, null, LEDGER), { was: 12, now: 12 });
  assert.equal(stageNow("boudeuse-1766", null, "2026-09-12T00:00:00Z", LEDGER), null);
  assert.deepEqual(stageNow("boudeuse-1766", "12", "2026-09-12T00:00:00Z", LEDGER), { was: 12, now: 14 });
});
