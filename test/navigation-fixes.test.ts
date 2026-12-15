import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ATLAS, voyagePath } from "../lib/voyages";
import { featuredVoyage, FEATURED_ROTATION } from "../lib/featured";

const ROOT = join(import.meta.dirname, "..");

test("every voyage has its own address; none is the home page", () => {
  for (const v of ATLAS) {
    assert.equal(voyagePath(v.slug), `/voyage/${v.slug}`);
    assert.equal(v.href, `/voyage/${v.slug}`, `${v.slug}: the atlas card must not point at "/"`);
  }
});

test("the featured voyage is stable within a week and turns on Monday (UTC)", () => {
  const rotation = ["a", "b", "c"];
  const mon = new Date(Date.UTC(2026, 11, 14, 0, 0)); // Monday
  const sun = new Date(Date.UTC(2026, 11, 20, 23, 59)); // Sunday, same week
  const nextMon = new Date(Date.UTC(2026, 11, 21, 0, 0));
  assert.equal(featuredVoyage(mon, rotation), featuredVoyage(sun, rotation));
  assert.notEqual(featuredVoyage(sun, rotation), featuredVoyage(nextMon, rotation));
});

test("the featured rotation only names published voyages", () => {
  const slugs = new Set(ATLAS.map((v) => v.slug));
  assert.ok(FEATURED_ROTATION.length > 0);
  for (const s of FEATURED_ROTATION) assert.ok(slugs.has(s), s);
  assert.ok(slugs.has(featuredVoyage()));
});

test("the home page does not choose at random", () => {
  const page = readFileSync(join(ROOT, "app/page.tsx"), "utf8");
  assert.doesNotMatch(page, /Math\.random/);
  assert.match(page, /featuredVoyage\(\)/);
  assert.match(page, /VoyageAddress/);
});

test("Escape is routed through one stack, not a listener per surface", () => {
  const files = [
    "components/DraggableWindow.tsx",
    "components/Pigafetta.tsx",
    "components/AccountPanel.tsx",
    "components/SiteHeader.tsx",
    "components/map/MapDoors.tsx",
    "components/VoyageExperience.tsx",
    "components/SpaceVoyageExperience.tsx",
    "components/WelcomeCartouche.tsx",
  ];
  for (const f of files) {
    const src = readFileSync(join(ROOT, f), "utf8");
    assert.match(src, /useEscape\(/, `${f} should close on Escape through lib/escape`);
    assert.doesNotMatch(src, /key === "Escape"/, `${f} keeps its own Escape listener`);
  }
});

test("landfall markers are named buttons", () => {
  const src = readFileSync(join(ROOT, "components/VoyageExperience.tsx"), "utf8");
  assert.match(src, /document\.createElement\("button"\)/);
  assert.match(src, /setAttribute\("aria-label", `Landfall/);
});

test("Escape reaches the surface on top: layer first, then the last opened", async () => {
  const { topOf } = await import("../lib/escape");
  const log = { id: "log", layer: 0 };
  const dock = { id: "dock", layer: 1 };
  const lightbox = { id: "lightbox", layer: 2 };
  // The docked assistant stands above a log opened after it.
  assert.equal(topOf([dock, log])?.id, "dock");
  // On one layer, the later one wins.
  assert.equal(topOf([log, { id: "atlas", layer: 0 }])?.id, "atlas");
  assert.equal(topOf([log, dock, lightbox])?.id, "lightbox");
  assert.equal(topOf([]), undefined);
});

test("one menu shape: every shell draws MENU, four entries, Chartroom always glossed", async () => {
  const { MENU } = await import("../lib/nav");
  assert.deepEqual(MENU.map((e) => e.label), ["Atlas", "How it works", "The Chartroom", "About"]);
  assert.equal(MENU.find((e) => e.label === "The Chartroom")?.descriptor, "Contribute");
  for (const f of ["components/SiteHeader.tsx", "components/map/MapDoors.tsx", "components/SiteFooter.tsx"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    assert.match(src, /MENU\.(map|filter)\(/, `${f} must draw the shared MENU`);
    assert.doesNotMatch(src, /\b(PRIMARY|PROJECT|ALL)\.map\(/, `${f} draws a partial list`);
  }
});
