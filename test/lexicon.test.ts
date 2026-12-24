import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ATLAS } from "../lib/voyages";
import { lexiconFor, toolsFor } from "../lib/lexicon";

const ROOT = join(import.meta.dirname, "..");
const entry = (slug: string) => {
  const e = ATLAS.find((a) => a.slug === slug);
  assert.ok(e, `${slug} is in the atlas`);
  return e!;
};

test("a sea voyage keeps the ship's vocabulary", () => {
  const lex = lexiconFor(entry("drake-1577"));
  assert.equal(lex.tools.log.label, "Ship's Log");
  assert.equal(lex.stop, "Landfall");
  assert.equal(lex.onward, "Sail on");
});

test("an overland voyage is not told in a ship's words", () => {
  const lex = lexiconFor(entry("xuanzang-629"));
  assert.equal(lex.tools.log.label, "Travel journal");
  assert.equal(lex.stop, "Stage");
  assert.notEqual(lex.days, "Days at sea");
});

test("the Moon and the outer planets have their own words", () => {
  assert.equal(lexiconFor(entry("apollo-11")).tools.log.label, "Surface log");
  assert.equal(lexiconFor(entry("voyager-2")).tools.log.label, "Mission Log");
});

test("every atlas voyage resolves to a complete lexicon", () => {
  for (const a of ATLAS) {
    const lex = lexiconFor(a);
    for (const t of Object.values(lex.tools)) {
      assert.ok(t.label && t.hint && t.icon, `${a.slug}: every instrument is named`);
    }
  }
});

test("an instrument with nothing to show is not offered; the assistant is last", () => {
  const lex = lexiconFor(entry("drake-1577"));
  const without = toolsFor(lex, { plates: false }).map((t) => t.id);
  assert.deepEqual(without, ["log", "chart", "carto", "ask"]);
  const withPlates = toolsFor(lex, { plates: true }).map((t) => t.id);
  assert.deepEqual(withPlates, ["log", "chart", "carto", "plates", "ask"]);
});

test("one rail for every experience, and no separate assistant door", () => {
  for (const f of ["components/VoyageExperience.tsx", "components/SpaceVoyageExperience.tsx"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    assert.match(src, /<ToolRail/, `${f} uses the shared rail`);
    assert.doesNotMatch(src, /coming soon/i, `${f} offers no disabled instruments`);
  }
  for (const f of ["app/page.tsx", "app/voyage/[slug]/page.tsx"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    assert.doesNotMatch(src, /<Pigafetta\b/, `${f} mounts no floating assistant`);
  }
});

test("on a phone the instruments live in the bottom sheet, and the switcher opens as a page", () => {
  for (const f of ["components/VoyageExperience.tsx", "components/SpaceVoyageExperience.tsx"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    assert.match(src, /head=\{isMobile \? instruments : undefined\}/, `${f} puts the tabs in the bar`);
    assert.match(src, /\{!isMobile && instruments\}/, `${f} floats no rail on a phone`);
  }
  const atlas = readFileSync(join(ROOT, "components/AtlasBrowser.tsx"), "utf8");
  assert.match(atlas, /phoneHeight="full"/);
});
