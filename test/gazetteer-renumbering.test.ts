import { test } from "node:test";
import assert from "node:assert/strict";
import { placeForStop, stopForVisit, type Visit } from "../lib/gazetteer";

// Re-review N3: data/gazetteer.json is rewritten with the bundle at publish,
// while the site's stops come from Postgres until the voyage is reloaded. The
// seq join is checked against the name the gazetteer recorded for the stop.

test("placeForStop refuses a seq whose recorded name is another stop's", () => {
  const petro = placeForStop("boussole-1785", 8, { place_historical: "Petropavlovsk, Kamchatka" });
  assert.ok(petro, "the real stop still resolves");
  assert.equal(placeForStop("boussole-1785", 8, { place_historical: "Baie de Langle" }), undefined);
  assert.ok(placeForStop("boussole-1785", 8), "without a stop given, unchanged behaviour");
});

test("stopForVisit finds the stop by name when the seq has moved, and never guesses", () => {
  const visit: Visit = { voyage: "v", seq: 10, called_it: "Petropavlovsk", distance_km: 1, confidence: "certain" };
  const old = [{ seq: 8, place_historical: "Petropavlovsk" }, { seq: 10, place_historical: "Botany Bay" }];
  assert.equal(stopForVisit(old, visit)?.seq, 8);
  const now = [{ seq: 10, place_historical: "Petropavlovsk" }];
  assert.equal(stopForVisit(now, visit)?.seq, 10);
  const twins = [{ seq: 1, place_historical: "Petropavlovsk" }, { seq: 3, place_historical: "Petropavlovsk" }];
  assert.equal(stopForVisit(twins, visit), undefined);
});
