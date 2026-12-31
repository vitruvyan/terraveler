import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { FREE_ARM, SCROLL_ARM, WORLDS } from "../components/orrery/worlds";
import { secondsFor } from "../lib/crewStory";
import { vesselNote, vesselOf } from "../lib/crewSetting";
import { INFERNO_SAMPLE } from "../lib/infernoSample";
import { INFERNO, pagesAt, standingOf } from "../lib/paintedPage";

/* The scene inside the scroll, and the one made-up story that is told there. */

const ROOT = join(__dirname, "..");
const { lines } = INFERNO_SAMPLE;

test("the sample says it is one, on every line, and stays on the specimen", () => {
  assert.match(INFERNO_SAMPLE.note, /made up/);
  for (const line of lines) {
    assert.deepEqual(line.ref, { sample: true });
    assert.match(line.record, /^sample · /);
    assert.equal(line.at, undefined, "nothing happened, so nothing has a time");
  }
  const users: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(join(ROOT, dir))) {
      const path = `${dir}/${name}`;
      if (statSync(join(ROOT, path)).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name) && /infernoSample/.test(readFileSync(join(ROOT, path), "utf8"))) users.push(path);
    }
  };
  for (const dir of ["app", "components", "lib"]) walk(dir);
  assert.deepEqual(users, ["app/specimen/crew-inferno/page.tsx"]);
});

test("the ink says how far a page has got", () => {
  const words = "One sentence.", verse = { original: ["Vedi"], english: ["Behold"], checked: true };
  assert.equal(standingOf(undefined), "blank");
  assert.equal(standingOf({ stop: "dite" }), "blank");
  assert.equal(standingOf({ stop: "dite", gold: true }), "blank", "nothing written is nothing published");
  assert.equal(standingOf({ stop: "dite", verse, gloss: { words, checked: false } }), "draft");
  assert.equal(standingOf({ stop: "dite", verse, gloss: { words, checked: true } }), "checked");
  assert.equal(standingOf({ stop: "dite", verse, gold: true }), "gold");
});

test("a page keeps what was written on it when the crew goes on, and loses it when the reader goes back", () => {
  const all = pagesAt(lines, lines.length - 1);
  assert.equal(standingOf(all.get("dite")), "gold");
  assert.equal(standingOf(all.get("suicidi")), "blank");
  assert.equal(pagesAt(lines, 1).size, 0);
  assert.equal(standingOf(pagesAt(lines, 2).get("dite")), "blank");
  assert.equal(standingOf(pagesAt(lines, 3).get("dite")), "draft");
});

test("nothing is published before it was checked, and what was sent back stood on the page", () => {
  let before = "blank";
  for (const { page } of lines) {
    if (page?.stop !== "dite") continue;
    const now = standingOf(page);
    if (now === "gold") assert.ok(["checked", "gold"].includes(before));
    before = now;
    if (page.gloss?.struck) assert.equal(page.gloss.words.split(page.gloss.struck).length, 2);
  }
});

test("a line on the page is said out on the scroll, by somebody painted, and long enough for the ink", () => {
  for (const line of lines) {
    assert.ok(line.words.length <= 90, `too long for the band: ${line.words}`);
    if (!line.page) continue;
    assert.equal(line.where?.realm, "scroll");
    assert.equal(line.guestAt, "world");
    assert.equal(vesselOf(line, "ship"), null);
    if (line.page.hand) assert.ok(secondsFor(line) >= 6);
    for (const pose of ["rest", "speak", "write"]) assert.ok(existsSync(join(ROOT, `public/orrery/inferno/${line.speaker}-${pose}.webp`)), line.speaker);
    const stop = INFERNO.stops.find((s) => s.id === line.page!.stop);
    assert.ok(stop?.painting && existsSync(join(ROOT, "public", stop.painting.url)), line.page.stop);
  }
  assert.equal(vesselNote(lines, null), "");
});

test("no two arms of the orrery lie on each other", () => {
  const arms = [...Object.values(WORLDS), SCROLL_ARM, FREE_ARM].map((w) => w.bearing).sort((a, b) => a - b);
  arms.forEach((a, i) => assert.ok((arms[(i + 1) % arms.length] - a + 360) % 360 >= 40, `${a}`));
});

test("the stops of the scene are the stops of the painted map, in the same order", () => {
  const map = JSON.parse(readFileSync(new URL("../data/worlds/inferno/terraveler-map.json", import.meta.url), "utf8"));
  assert.deepEqual(INFERNO.stops.map((stop) => stop.id), map.stops.map((stop: { id: string }) => stop.id));
});
