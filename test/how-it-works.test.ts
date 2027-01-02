import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DAY, rests, ROADS, ROADS_HEAD, SHOWN, UGOLINO } from "../lib/howItWorks";

/* /how-it-works tells one real day. What it says of Ugolino's page is held to the page;
 * if the editor takes the page back, there is nothing left to hold it to. */

const gone = UGOLINO ? false : "the page of Ugolino has been taken back";

test("the day it tells is the one on record", { skip: gone }, () => {
  const { who, why, sources, by } = UGOLINO!;
  assert.equal(who.length + why.length, 6, "it writes six paragraphs");
  assert.equal(Object.keys(sources).length, 5, "it opens five works");
  assert.equal(by.approved_on, "2027-01-01");
  assert.equal(by.submission, 127);
  const hours = DAY.flatMap((d) => d.at ?? []);
  assert.deepEqual(hours, [...hours].sort());
  for (const i of DAY.keys()) assert.ok(existsSync(join(import.meta.dirname, `../public/how/day-${i}.avif`)));
});

test("the paragraphs and passages it shows are the page's own, letter for letter", { skip: gone }, () => {
  const shown = rests(UGOLINO!);
  const flat = (s: string) => s.replace(/\s+/g, " ");
  shown.forEach(({ text, passages }, i) => {
    const source = UGOLINO![SHOWN[i].part][SHOWN[i].at];
    assert.equal(text, source.text);
    assert.ok(passages.length);
    passages.forEach((p, k) => {
      const from = source.passages[SHOWN[i].passages[k].n];
      const whole = "lines" in from ? from.original!.join(" ") : flat(from.text);
      assert.ok(p.lines.join("").length > 40);
      assert.ok(whole.startsWith(p.lines.join(" ")), p.from);
      assert.equal(p.note?.includes("begins") ?? false, whole !== p.lines.join(" "), "a shortened passage says so");
      assert.match(p.url, /^https:/);
    });
  });
  assert.match(shown[0].text, /^In the poem/);
  assert.match(shown[1].text, /^Outside the poem/);
  assert.match(shown[2].text, /two ways/);
});

test("every road answers every heading", () => {
  for (const road of ROADS) assert.equal(road.length, ROADS_HEAD.length);
});
