import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { WORLDS } from "../components/orrery/worlds";
import { CAST, RIO_STORY, secondsFor } from "../lib/crewStory";
import { getVoyageLocalWaypoints } from "../lib/data";
import { orreryAtlas } from "../lib/orreryAtlas";
import { realmOf } from "../lib/realms";
import { hangingIn, RIO_PATH, rioStoryPath } from "../lib/publishedStory";
import { ATLAS } from "../lib/voyages";
import sitemap from "../app/sitemap";
import record from "./fixtures/rio-public-record.json";

/* The crew speaks in our words about things that happened. These hold the second
 * half of that sentence: a line whose fact is not on the public record, or no
 * longer agrees with it, fails here before a reader is told it. */

const ROOT = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const { task, submission } = record;
type Plate = { date: string; credit: string; caption: string; receipt_id?: string };
const stage = (getVoyageLocalWaypoints(RIO_STORY.voyage) as { seq: number; place_historical: string; arrival_date: string; media?: Plate[] | null }[])
  .find((w) => w.seq === RIO_STORY.stage)!;
const plate = stage.media?.find((m) => m.receipt_id === RIO_STORY.receipt);
const said = (words: RegExp) => {
  const line = RIO_STORY.lines.find((l) => words.test(l.words) || words.test(l.record));
  assert.ok(line, `no line says ${words}`);
  return line;
};
const second = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const [, rehearsal, live, published, corrected] = submission.trail;

test("every line names the record it stands on", () => {
  for (const line of RIO_STORY.lines) {
    assert.ok(line.record.trim(), `no record shown for: ${line.words}`);
    if ("task" in line.ref) assert.equal(line.ref.task, task.id);
    else if ("submission" in line.ref) assert.equal(line.ref.submission, submission.id);
    else if ("receipt" in line.ref) assert.equal(line.ref.receipt, live.receipt);
    else if ("carta" in line.ref) assert.equal(line.ref.carta, live.carta_version);
    else assert.fail(`made up, and told as if it had happened: ${line.words}`);
  }
});

test("every moment stated to the second is a moment on the record, in order", () => {
  const moments = [
    task.delivery.created_at,
    task.decision.created_at,
    submission.submitted_at,
    ...submission.trail.map((e) => e.created_at),
  ].map(second);
  let before = 0;
  for (const line of RIO_STORY.lines) {
    const shown = /(\d\d):(\d\d):(\d\d) UTC/.exec(line.record);
    assert.equal(!!shown, !!line.at, `the shown time and the recorded one must come together: ${line.record}`);
    if (!line.at) continue;
    assert.ok(moments.includes(second(line.at)), `${line.at} is not on the record`);
    assert.equal(new Date(line.at).toISOString().slice(11, 19), shown![0].slice(0, 8));
    assert.equal(Number(/^\d+/.exec(line.record)![0]), new Date(line.at).getUTCDate());
    assert.ok(second(line.at) >= before, `${line.record} comes before the line above it`);
    before = second(line.at);
  }
});

test("the numbers the crew says out loud are the record's", () => {
  const minutes = (from: string, to: string) => Math.round((second(to) - second(from)) / 60);
  said(/fifty-three minutes/);
  assert.equal(minutes(task.delivery.created_at, task.decision.created_at), 53);

  said(/22 h 45 min from delivery to sight/);
  assert.equal(minutes(task.delivery.created_at, corrected.created_at), 22 * 60 + 45);

  said(/Eight questions, eight yeses/);
  said(/same eight questions/);
  for (const gate of [rehearsal, live]) {
    assert.equal(gate.checks!.length, 8);
    assert.ok(gate.checks!.every((c) => c.endsWith(":pass")));
  }
  assert.deepEqual(rehearsal.checks, live.checks);
  assert.equal(rehearsal.verdict, "would-publish");
  assert.equal(published.action, "publish");

  said(/check passed · 0 findings/);
  assert.equal(task.delivery.check_passed, true);
  assert.equal(task.delivery.findings.length, 0);
});

test("the picture and the stage are the atlas's own", () => {
  assert.equal(RIO_STORY.voyage, task.voyage);
  assert.equal(RIO_STORY.stage, task.waypoint_seq);
  assert.match(stage.place_historical, /Rio/);
  assert.equal(RIO_STORY.receipt, live.receipt);
  said(/June 1767/);
  assert.match(stage.arrival_date, /^1767-06/);
  said(/Commons only/);
  assert.match(task.description, /Wikimedia Commons file/);
  // The editor may take the picture back, and nothing here may stand in the way: the page then answers 404.
  if (!plate) return;
  said(/1764\. Three years before Bougainville/);
  assert.equal(plate.date, "1764");
  assert.equal(Number(stage.arrival_date.slice(0, 4)) - Number(plate.date), 3);
  assert.match(plate.credit, /Navegación \(Cádiz/);
  said(/“Plano del Rio Geneyro”/);
  said(/its own title says Rio/);
  assert.match(plate.caption, /^Plano del Rio Geneyro/);
});

test("nobody in the crew claims a power it does not have", () => {
  // The model that judges a picture's relevance is told it cannot see it. When that changes, the Reviewer may say so.
  assert.match(read("orchestration/motus/nodes/crew_review.py"), /You cannot see the image; judge the metadata/);
  for (const line of RIO_STORY.lines) {
    if (line.speaker !== "reviewer") continue;
    assert.doesNotMatch(line.words, /\b(see|saw|look|looks|open)\b/i, line.words);
  }
  // The Task stock was commissioned on 16 December, after this task was delivered.
  assert.ok(!Object.values(CAST).some((c) => /stock/i.test(c.name)));
});

test("a line fits its balloon and stays up long enough to be read", () => {
  for (const line of RIO_STORY.lines) {
    assert.ok(line.words.length <= 130, `${line.words.length} characters: ${line.words}`);
    assert.ok(secondsFor(line) >= 2.5);
    assert.ok(CAST[line.speaker]);
    assert.notEqual(line.speaker, line.to);
  }
});

test("every realm with a voyage has a world on its arm", () => {
  const { realms, routes, stages } = orreryAtlas();
  for (const realm of realms) assert.ok(WORLDS[realm.id], `${realm.label} has voyages and no world in the orrery`);
  assert.equal(realms.reduce((n, r) => n + r.count, 0), ATLAS.length);
  assert.equal(routes.length, ATLAS.filter((v) => realmOf(v).id === "earth").length);
  assert.ok(stages > routes.flat().length);
});

test("the comic face stays inside the balloons", () => {
  const sheets: string[] = [], code: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(join(ROOT, dir))) {
      const path = `${dir}/${name}`;
      if (statSync(join(ROOT, path)).isDirectory()) walk(path);
      else if (name.endsWith(".css")) sheets.push(path);
      else if (/\.tsx?$/.test(name)) code.push(path);
    }
  };
  walk("app");
  walk("components");
  const uses = sheets.flatMap((path) =>
    [...read(path).matchAll(/([^{}]+)\{[^{}]*var\(--font-balloon\)[^{}]*\}/g)].map((m) => m[1].trim().split("\n").at(-1)),
  );
  assert.deepEqual(uses, [".welcome-balloon", ".cx-balloon p", ".orr-balloon p"]);
  assert.deepEqual(code.filter((path) => read(path).includes("shantell")), ["components/WelcomeCartouche.tsx", "components/orrery/BalloonFace.tsx"]);
});

test("whatever leads to the story closes when its picture is taken down", async () => {
  assert.equal(rioStoryPath(), plate ? RIO_PATH : undefined);
  assert.equal((await sitemap()).some((page) => page.url.endsWith(RIO_PATH)), !!plate);
  assert.equal(hangingIn({ ...RIO_STORY, receipt: "a picture nobody hung" }), null);
  assert.match(read("app/wayfarers/page.tsx"), /rio=\{hanging && \(<>\s*<StoryScene/);
  // A link written by hand would outlive the picture, so every door asks for the path.
  for (const door of ["app/page.tsx", "app/sitemap.ts", "app/how-it-works/page.tsx"]) {
    assert.match(read(door), /rioStoryPath\(\)/, door);
  }
  for (const text of ["components/WelcomeCartouche.tsx", "docs/HOW_IT_WORKS.md", "lib/nav.ts"]) {
    assert.ok(!read(text).includes(RIO_PATH), `${text} leads to the story without asking whether it can still be told`);
  }
});
