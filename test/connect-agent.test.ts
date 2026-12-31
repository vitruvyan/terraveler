import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_HOSTS, MCP_URL } from "../lib/agentHosts";
import { aboardOf, copiedAt, nextAsk, progressOf, stageOf, type Copied } from "../lib/connectAgent";
import type { StoryLine } from "../lib/crewStory";
import { lastClaim, stillToBegin } from "../lib/handed";
import { CONNECT_AGENT } from "../lib/nav";
import type { OwnCrewAnswer, OwnMoment, OwnTask } from "../lib/ownCrew";
import { safeReturnPath } from "../lib/returnPath";

const ROOT = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const NOW = Date.parse("2026-12-30T17:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const clock = () => "17:00";
const out: OwnCrewAnswer = { signed_in: false, renew: false };
const none: OwnCrewAnswer = { signed_in: true, agent: null, agents: [] };
const moment = (rest: Partial<OwnMoment> = {}): OwnMoment => ({ calledAt: null, holding: null, last: null, ...rest });
const has = (ids: string[], m: OwnMoment = moment(), agent = ids[0]): OwnCrewAnswer =>
  ({ signed_in: true, agent, agents: ids.map((id) => ({ id, name: id.toUpperCase() })), moment: m, lines: [] });
const task: OwnTask = { id: 7, kind: "picture", place: "Rio de Janeiro", voyage: "A voyage", stop: 2, path: null, realm: "earth", vessel: null, at: null, draft: false, waits: null };
const copied = (known: Copied["known"], at = NOW - 5 * 60_000): Copied => ({ at, known, active: null });
const stage = (answer: OwnCrewAnswer | null, c: Copied | null = null) => stageOf(aboardOf(answer, c), c, NOW);

test("a new reader goes from the quay to aboard, one fact at a time", () => {
  assert.equal(stage(null), 0);
  assert.equal(stage(out), 0);
  assert.equal(stage(none), 0);
  assert.equal(stage(out, copied(null)), 1, "the address is copied, and nobody has signed in");
  assert.equal(stage(none, copied([])), 1, "an account and no agent yet");
  assert.equal(stage(has(["new"]), copied(null)), 2, "signed in and approved on the way: the first the page hears of either");
  assert.equal(stage(has(["new"]), copied([])), 2);
  assert.equal(stage(has(["new"], moment({ calledAt: ago(1), holding: { task, since: ago(1), until: null, returned: false } })), copied([])), 3);
});

test("a reader who already has an agent sees it, until they set out to connect another", () => {
  const old = moment({ calledAt: ago(300), last: { task, is: "published", since: ago(200) } });
  assert.equal(stage(has(["old"], old)), 3);
  assert.equal(stage(has(["old"], old), copied(["old"])), 1);
  assert.equal(stage(has(["old"], old), copied(null)), 1, "signed out when copying: an agent quiet since before then is not the one that is coming");
  const arrived = aboardOf(has(["new", "old"], moment()), copied(["old"]));
  assert.equal(arrived?.id, "new");
  assert.equal(aboardOf(has(["old", "new"], old), copied(["old"]))?.id, "new", "even when the ship's answer is about another one");
  assert.equal(stageOf(aboardOf(has(["old", "new"], old), copied(["old"])), copied(["old"]), NOW), 2, "and then nothing is said of what the other one did");
});

test("a program connected again as an agent they already had is noticed by its first call", () => {
  const before = moment({ calledAt: ago(60) }), after = moment({ calledAt: ago(1) });
  assert.equal(aboardOf(has(["old"], before), copied(["old"])), null);
  assert.equal(aboardOf(has(["old"], after), copied(["old"]))?.id, "old");
  assert.equal(aboardOf(has(["old"], moment()), copied(["old"])), null, "it was there before, and has never called");
});

test("an agent already at work is not taken for the one that is coming", () => {
  const at = NOW - 5 * 60_000, working = (called: number) => has(["old"], moment({ calledAt: ago(called) }));
  const c = copiedAt(at, working(6));
  assert.deepEqual(c, { at, known: ["old"], active: "old" });
  assert.equal(stage(working(1), c), 1, "it goes on calling, and nothing has been connected");
  assert.equal(aboardOf(has(["old", "new"], moment({ calledAt: ago(1) })), c)?.id, "new");
  assert.equal(copiedAt(at, working(60)).active, null, "a quiet one that calls again is the program just connected");
  assert.deepEqual(copiedAt(at, out), { at, known: null, active: null });
  assert.deepEqual(copiedAt(at, none), { at, known: [], active: null });
});

test("a question nobody answered is asked again, before the address is copied and long after", () => {
  assert.deepEqual(nextAsk(null, null, null, NOW), { about: null, wait: 20_000 });
  assert.deepEqual(nextAsk(null, copied([]), "new", NOW), { about: "new", wait: 5_000 });
  assert.deepEqual(nextAsk(null, copied([], NOW - 60 * 60_000), "new", NOW), { about: "new", wait: 20_000 });
  assert.equal(nextAsk(out, null, null, NOW).wait, null, "signed out is an answer: nothing will change until the reader does something");
});

test("an agent that is no longer the reader's is let go, and never asked for in a loop", () => {
  const c = copied(["old"]);
  assert.deepEqual(nextAsk(has(["old", "new"]), c, null, NOW), { about: "new", wait: 0 }, "it has come: ask about it at once");
  assert.deepEqual(nextAsk(has(["old", "new"], moment(), "new"), c, "new", NOW), { about: "new", wait: 5_000 });
  assert.deepEqual(nextAsk(has(["old"]), c, "new", NOW), { about: null, wait: 5_000 }, "unlinked elsewhere, while the page was open");
  assert.deepEqual(nextAsk(none, c, "new", NOW), { about: null, wait: 5_000 }, "and it was the only one");
  assert.notEqual(nextAsk(has(["old", "new"]), c, "new", NOW).wait, 0, "an answer about another agent does not put the same question again at once");
});

test("each stage has its sentence", () => {
  const say = (answer: OwnCrewAnswer | null, c: Copied | null, code = MCP_URL) => progressOf(aboardOf(answer, c), c, code, NOW, clock);
  assert.match(say(out, null), /still ashore/);
  assert.match(say(out, copied(null)), /^Address copied/);
  assert.match(say(out, copied(null), AGENT_HOSTS.find((h) => h.id === "codex")!.code), /^Command copied/);
  assert.equal(say(has(["new"]), copied(null)), "NEW is aboard, waiting for its first task.");
  assert.match(say(has(["new"], moment({ calledAt: ago(1), holding: { task, since: ago(1), until: null, returned: false } })), null), /at work on Rio de Janeiro/);
});

test("the steps for each program are whole, and those we have not tried say so", () => {
  assert.equal(new Set(AGENT_HOSTS.map((h) => h.id)).size, AGENT_HOSTS.length);
  for (const host of AGENT_HOSTS) {
    assert.ok(host.code.endsWith(MCP_URL), host.label);
    if (host.link) assert.equal(new URL(host.link.href).protocol, "https:");
  }
  for (const id of ["chatgpt", "gemini", "antigravity"]) assert.match(AGENT_HOSTS.find((h) => h.id === id)!.note!, /not tried this way ourselves/);
  assert.doesNotMatch(read("lib/agentHosts.ts"), /developer mode/i, "ChatGPT no longer has one");
});

test("a copied task waits until the agent takes one, however late the reader comes back", () => {
  const line = (id: string) => ({ id, speaker: "guest", words: "" }) as unknown as StoryLine;
  const before = [line("linked"), line("claim:3"), line("delivery:9")];
  assert.equal(lastClaim(before), "claim:3");
  assert.equal(lastClaim([line("linked")]), null);
  const handed = { agent: "a", claim: "claim:3", at: NOW };
  assert.equal(stillToBegin(handed, "a", before), true);
  assert.equal(stillToBegin(handed, "a", [...before, line("search:1")]), true, "it has called, and has taken nothing yet");
  assert.equal(stillToBegin(handed, "a", [...before, line("claim:4"), line("delivery:10")]), false, "taken and handed in while nobody was looking");
  assert.equal(stillToBegin(handed, "b", before), false);
  assert.equal(stillToBegin(null, "a", before), false);
});

test("the copied task is never told in the address, where any site could say it", () => {
  const page = read("components/connect/ConnectAgent.tsx");
  assert.match(page, /if \(!done\) return setReading\(true\);/, "never without the words in the clipboard");
  assert.match(page, /handOver\(aboard\.id,[^\n]+\n\s*router\.push\(scene\)/);
  for (const file of ["app/wayfarers/page.tsx", "lib/nav.ts", "components/orrery/OwnCrew.tsx"]) assert.doesNotMatch(read(file), /task=copied|query\.task/, file);
});

test("the page comes back to itself after a sign-in, and shows only drawings that are there", () => {
  assert.equal(safeReturnPath(CONNECT_AGENT.href), CONNECT_AGENT.href);
  for (const name of ["panorama-plain", "panorama", "quay", "gate-plain", "gate", "aboard-plain", "aboard"]) {
    assert.ok(existsSync(join(ROOT, `public/connect/${name}.avif`)), name);
  }
});

test("the scene takes the screen where the browser allows it, and the window where it does not", () => {
  const full = read("components/orrery/fullScreen.ts");
  assert.match(full, /if \(!document\.fullscreenEnabled\) throw/);
  assert.match(full, /setFull\(full \? null : "window"\)/);
  assert.match(full, /setAttribute\("popover", "manual"\)/, "the top layer: the page's own stacking order would leave the header across it");
  assert.match(full, /beside\.inert = true/, "what is covered is out of reach");
  const scene = read("components/orrery/CrewOrrery.tsx");
  assert.match(scene, /aria-label="Full screen" aria-pressed=\{!!full\}/);
  assert.match(scene, /if \(phase === "failed" && full\) toggleFull\(\)/, "a lost scene takes the way out with it");
});
