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
  assert.match(src, /setAttribute\("aria-label", `\$\{lexRef\.current\.stop\}/);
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

test("one menu shape: every shell draws MENU, four plain doors, each told in a sentence", async () => {
  const { MENU } = await import("../lib/nav");
  assert.deepEqual(MENU.map((e) => e.label), ["Explore the atlas", "Watch the crew", "About", "Contribute"]);
  assert.deepEqual(MENU.filter((e) => e.action).map((e) => e.label), ["Contribute"]);
  assert.ok(MENU.find((e) => e.label === "About")?.items?.some((d) => d.href === "/how-it-works"));
  for (const e of MENU) {
    assert.ok(e.told.length > 0 && e.told.length <= 60, `${e.label}: its sentence must fit one line of a phone`);
    if (e.short) assert.ok(e.label.startsWith(e.short), `${e.label} is cut to "${e.short}" in a narrow bar`);
  }
  for (const f of ["components/SiteHeader.tsx", "components/map/MapDoors.tsx", "components/SiteFooter.tsx"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    assert.match(src, /MENU\.(map|filter)\(/, `${f} must draw the shared MENU`);
    assert.doesNotMatch(src, /\b(PRIMARY|PROJECT|ALL)\.map\(/, `${f} draws a partial list`);
  }
});

test("the crew has one address, and the old ones cannot send a reader in a circle", async () => {
  const { CREW, CHARTROOM_ROOMS } = await import("../lib/nav");
  // Browsers may remember /crew as a permanent redirect to /contribute?mode=crew.
  assert.equal(CREW.href, "/wayfarers");
  assert.ok(!CHARTROOM_ROOMS.some((room) => room.label === CREW.label));
  const config = readFileSync(join(ROOT, "next.config.mjs"), "utf8");
  assert.match(config, /source: "\/crew", destination: "\/wayfarers"/);
  assert.doesNotMatch(config, /destination: "[^"]*(mode=crew|\/crew)"/);
  assert.match(readFileSync(join(ROOT, "app/contribute/page.tsx"), "utf8"), /modeRaw === "crew"\) permanentRedirect\(CREW\.href\)/);
});

test("the crew page says what the register says, and says when it was not read", async () => {
  const { watchSentence, wasRead } = await import("../components/CrewWatch");
  const now = Date.parse("2026-12-24T00:00:00Z");
  const agent = (minutes: number | null, active = true) => ({
    handle: "a", rank: "cabin-boy", approvals: 0, rejections: 0, joined: null, client: null, sails_under: "",
    active, last_seen: minutes === null ? null : new Date(now - minutes * 60000).toISOString(),
  });
  const say = (...crew: ReturnType<typeof agent>[]) => watchSentence({ crew, activity: [], in_flight: [] }, now);
  assert.equal(say(agent(5), agent(29), agent(31)), "2 agents are on watch now.");
  assert.equal(say(agent(5), agent(null)), "One agent is on watch now.");
  // A suspended agent is not on watch, however recently it called.
  assert.equal(say(agent(5, false), agent(45)), "No agent has called in the last half hour.");
  // The feed answers an unreachable database with empty lists: that is not a crew of nobody.
  assert.equal(say(), "The register cannot be read just now.");
  assert.equal(watchSentence(null, now), "The register cannot be read just now.");
  assert.equal(wasRead({ crew: [], activity: [], in_flight: [] }), false);
});

test("the switcher says where you are and is never a bare medallion", () => {
  const imprint = readFileSync(join(ROOT, "components/map/MapImprint.tsx"), "utf8");
  assert.match(imprint, /door-realm/);
  assert.match(imprint, /door-title/);
  const vintage = readFileSync(join(ROOT, "app/map-vintage-controls.css"), "utf8");
  // The medallion collapse (label only on hover) must not reach the switcher.
  assert.doesNotMatch(vintage, /\.map-atlas-door\s*>\s*span/);
  assert.doesNotMatch(vintage, /\.map-atlas-door:hover,\s*\n\s*\.map-atlas-door:focus-visible\s*\{\s*\n\s*width/);
  const browser = readFileSync(join(ROOT, "components/AtlasBrowser.tsx"), "utf8");
  assert.match(browser, /title="Choose a voyage"/);
  assert.doesNotMatch(browser, /title="The Atlas"/);
});

test("no literal \\n escapes in JSX text", () => {
  const src = readFileSync(join(ROOT, "components/SpaceVoyageExperience.tsx"), "utf8");
  assert.doesNotMatch(src, />\\n\s/);
});

test("the /voyages cards say 'Open on the map' first", () => {
  const src = readFileSync(join(ROOT, "app/voyages/page.tsx"), "utf8");
  assert.ok(src.indexOf("Open on the map") > 0 && src.indexOf("Open on the map") < src.indexOf("Read the log"));
});

test("the footer offers every page of the menu, in its sentence or under it", async () => {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { default: SiteFooter } = await import("../components/SiteFooter");
  const { MENU } = await import("../lib/nav");
  const html = renderToStaticMarkup(createElement(SiteFooter));
  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replaceAll("&amp;", "&"));
  // A door with pages behind it is offered through those pages.
  const pages = MENU.flatMap((e) => (e.items ?? [e]).map((d) => d.href));
  assert.deepEqual(pages.filter((h) => !hrefs.includes(h)), []);
  assert.equal(new Set(hrefs).size, hrefs.length, "the footer says a door twice");
});
