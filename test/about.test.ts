import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { RESTS, STOP, WORLDS } from "../lib/aboutPage";
import { getVoyageLocalWaypoints, knownVoyages, voyagesByEvidence } from "../lib/data";
import { EVIDENCE_ORDER } from "../lib/evidence";
import { shelves } from "../lib/worlds";

/* /about explains the atlas in words of its own. These hold the words to the
 * voyages they speak of: the day a voyage changes, the page must be read again. */

const ROOT = join(import.meta.dirname, "..");
const page = readFileSync(join(ROOT, "app/about/page.tsx"), "utf8");
const voyages: Record<string, string> = { "cook-1768": "cook", "columbus-1492": "columbus-1492", "dias-1487": "dias-1487", "cabot-1497": "cabot-1497" };
const bundle = (slug: string) => JSON.parse(readFileSync(join(ROOT, `data/${voyages[slug]}.json`), "utf8"));

test("the stop it takes apart is the one in the atlas, quoted letter for letter", () => {
  const stop = (getVoyageLocalWaypoints(STOP.voyage) as any[]).find((w) => w.seq === STOP.seq);
  assert.match(stop.place_modern, /Tahiti/);
  assert.ok(stop.diary_excerpt.startsWith(STOP.words));
  assert.ok(stop.arrival_date.startsWith("1768-04"));
  assert.equal(stop.confidence, "certain");
  assert.match(stop.diary_source_citation, /A Voyage Round the World.*1772/);
  assert.ok(stop.diary_source_url);
  assert.match(stop.media[0].credit, /Biblioth[eè]que nationale de France/);
  assert.match(stop.media[0].caption, /1768/);
  assert.match(stop.media[0].license, /public domain/i);
});

test("every voyage stands on one of the four shelves, and each example on its own", () => {
  const counts = voyagesByEvidence();
  assert.equal(EVIDENCE_ORDER.reduce((n, b) => n + counts[b], 0), knownVoyages().length);
  for (const basis of EVIDENCE_ORDER) {
    const { voyage } = bundle(RESTS[basis].slug);
    assert.equal(voyage.evidence_basis, basis, RESTS[basis].who);
    assert.ok(voyage.what_was_lost, `${RESTS[basis].who}: the page tells what was lost`);
  }
});

test("what it says was left and lost is what the voyages declare", () => {
  const lost = (slug: string) => bundle(slug).voyage.what_was_lost as string;
  assert.match(lost("cook-1768"), /survives complete/);
  assert.match(lost("columbus-1492"), /las Casas[\s\S]*half a century/);
  assert.match(lost("dias-1487"), /1755/);
  assert.match(lost("dias-1487"), /1552/);
  assert.match(lost("cabot-1497"), /four documents[\s\S]*two despatches[\s\S]*four centuries/);
});

test("the README keeps its developer half out of what Pigafetta reads", () => {
  const [reader, developer] = readFileSync(join(ROOT, "README.md"), "utf8").split("<!-- ABOUT-PAGE-ENDS");
  assert.ok(developer?.includes("## For developers"));
  assert.doesNotMatch(reader, /VPS|Vercel|POSTGREST/);
});

test("every shelf of the atlas has its words and its picture", () => {
  for (const { id } of shelves()) {
    assert.ok(WORLDS[id], id);
    assert.ok(existsSync(join(ROOT, "public", WORLDS[id].img)), WORLDS[id].img);
  }
  for (const [, img] of page.matchAll(/src="(\/about\/[^"]+)"/g)) assert.ok(existsSync(join(ROOT, "public", img)), img);
  for (const i of EVIDENCE_ORDER.keys()) assert.ok(existsSync(join(ROOT, `public/about/bay-${i}.avif`)));
});
