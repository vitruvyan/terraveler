import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ATLAS } from "../lib/voyages";
import { listTitle, listYears } from "../lib/atlasIndex";
import {
  IMAGINED, REALMS, realmOf, realmsWithCounts, natureOf, naturesOnOffer, modeOf, type Realm,
} from "../lib/realms";

const ROOT = join(import.meta.dirname, "..");

test("today: three realms, labelled Earth · Other worlds · Space, with the atlas's counts", () => {
  const r = realmsWithCounts(ATLAS);
  assert.deepEqual(r.map((x) => x.realm.label), ["Earth", "Other worlds", "Space"]);
  assert.equal(r.reduce((n, x) => n + x.count, 0), ATLAS.length);
});

test("six realms: order, counts and empty realms all derive from the registry", () => {
  const six = [
    { id: "earth", label: "Earth", descriptor: "", order: 0 },
    { id: "surface", label: "Worlds", descriptor: "", order: 1 },
    { id: "space", label: "Space", descriptor: "", order: 2 },
    { id: "middle-earth", label: "Middle-earth", descriptor: "", order: 3 },
    { id: "deep-time", label: "Deep time", descriptor: "", order: 5 },
    { id: "oceans", label: "Oceans", descriptor: "", order: 4 },
  ] as unknown as Realm[];
  const entries = [
    { kind: undefined }, { kind: "earth" }, { kind: "surface" }, { kind: "space" },
    { kind: "middle-earth" }, { kind: "middle-earth" }, { kind: "oceans" }, { kind: "deep-time" },
  ];
  const r = realmsWithCounts(entries, six);
  assert.deepEqual(r.map((x) => x.realm.label), ["Earth", "Worlds", "Space", "Middle-earth", "Oceans", "Deep time"]);
  assert.deepEqual(r.map((x) => x.count), [2, 1, 1, 2, 1, 1]);
  // A realm with no voyage is not offered.
  assert.equal(realmsWithCounts([{ kind: "earth" }], six).length, 1);
  // An unknown kind falls back to Earth rather than vanishing.
  assert.equal(realmOf({ kind: "atlantis" }, six).id, "earth");
});

test("nature: absent means documented, and the filter waits for a second nature", () => {
  assert.ok(ATLAS.every((v) => natureOf(v) === "documented"));
  assert.deepEqual(naturesOnOffer(ATLAS), []);
  assert.deepEqual(
    naturesOnOffer([{}, { nature: "imagined" }]).map((n) => n.id),
    ["documented", "imagined"],
  );
});

test("mode: overland voyages are not filed as sea voyages", () => {
  const land = ["xuanzang-629", "lewisclark-1804", "mungopark-1795", "cortes-1519", "leoafricanus-1510"];
  for (const slug of land) assert.equal(modeOf(ATLAS.find((v) => v.slug === slug)!), "land", slug);
  assert.equal(modeOf(ATLAS.find((v) => v.slug === "drake-1577")!), "sea");
});

test("realm labels are not spelled outside the registry", () => {
  for (const f of ["components/AtlasBrowser.tsx", "app/voyages/page.tsx", "app/api/search/route.ts"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    assert.doesNotMatch(src, /Age of Sail|Other worlds|Space voyages/, f);
  }
  assert.equal(new Set(REALMS.map((r) => r.id)).size, REALMS.length);
});

test("the switcher's list prints years once, and a title without the years it repeats", () => {
  assert.equal(listTitle("The Rihla of Ibn Battuta (1325-1354)"), "The Rihla of Ibn Battuta");
  assert.equal(listTitle("Faxian's Journey to the Buddhist Kingdoms (399-414)"), "Faxian's Journey to the Buddhist Kingdoms");
  assert.equal(listTitle("Leo Africanus in Africa (c. 1510-1520)"), "Leo Africanus in Africa");
  assert.equal(listTitle("Voyager 2: The Grand Tour of the Giant Planets (1977– )"), "Voyager 2: The Grand Tour of the Giant Planets");
  assert.equal(listTitle("The Odyssey (Book 9)"), "The Odyssey (Book 9)");
  assert.deepEqual(["1577–1580", "1524–1524", "1977–", "1497", "about 1321"].map(listYears), ["1577–1580", "1524", "since 1977", "1497", "about 1321"]);
  for (const v of ATLAS) assert.ok(listTitle(v.title).length > 5 && listYears(v.years).length <= 10, v.slug);
});

test("a world says what it holds in one line of the switcher", () => {
  for (const r of [...REALMS, IMAGINED]) assert.ok(r.descriptor.length <= 32, `${r.id}: ${r.descriptor.length}`);
});
