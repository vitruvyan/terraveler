import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CAST, secondsFor } from "../lib/crewStory";
import { getVoyageLocalWaypoints } from "../lib/data";
import {
  absenceOf, isFree, momentOf, nextRound, placeName, ROUNDS, sentenceFor, situationOf, tell,
  type OwnDeed, type OwnMoment, type OwnTask, type OwnTrail,
} from "../lib/ownCrew";
import { claimedTask, taskOf } from "../lib/ownCrewFeed";
import { RETURN_REASON_TEXT } from "../lib/taskReturn";
import { ATLAS } from "../lib/voyages";

/* A reader's own agent at the crew's table: what is said about it, and that
 * nobody but its owner is told (test/own-crew-route.test.ts holds the second). */

const ROOT = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const gaspe: OwnTask = taskOf({ id: 87, origin: "published-gap", queue_state: "in_review", task_type: "find_image", context_voyage: "cartier-1534", context_waypoint_seq: 5, context_place: "x" });
const passage: OwnTask = { ...gaspe, id: 88, kind: "passage" };
const picture = "https://upload.wikimedia.org/a.jpg";
const T = Date.parse("2026-12-24T17:00:00Z");
const at = (minutes: number) => new Date(T + minutes * 60_000).toISOString();

const story: OwnDeed[] = [
  { what: "linked", id: "linked", at: at(0) },
  { what: "claimed", id: "claim:1", at: at(5), task: gaspe },
  { what: "read-source", id: "receipt:a", at: at(6), receipt: "aaaaaaaa-0", library: "Project Gutenberg", find: "Gaspé" },
  { what: "read-file", id: "receipt:b", at: at(9), receipt: "bbbbbbbb-0", title: "Croix de Gaspé", picture },
  { what: "delivered", id: "delivery:11", at: at(12), task: gaspe, delivery: 11, passed: true, finding: null, picture },
  { what: "accepted", id: "decision:40", at: at(23), task: gaspe, delivery: 11, picture, byHand: false },
  { what: "filed", id: "filed:120", at: at(41), task: gaspe, submission: 120, picture },
  { what: "published", id: "outcome:9", at: at(42), task: gaspe, submission: 120, picture, byHand: false },
];

const every: OwnDeed[] = [
  ...story,
  { what: "oriented", id: "receipt:c", at: at(1) },
  ...[null, 0, 1, 12].flatMap((found, i): OwnDeed[] => [
    { what: "searched", id: `search:1${i}`, at: at(1), among: "pictures", words: "Gaspé cross 1534", found, libraries: [] },
    { what: "searched", id: `search:2${i}`, at: at(1), among: "texts", words: "Gaspé", found, libraries: found ? ["Wikisource"] : [] },
  ]),
  { what: "read-source", id: "receipt:d", at: at(1), receipt: "dddddddd-0", library: "the Internet Archive", find: null },
  { what: "read-source", id: "receipt:e", at: at(1), receipt: "eeeeeeee-0", library: "NASA’s report server", find: "x".repeat(80) },
  { what: "read-file", id: "receipt:f", at: at(1), receipt: "ffffffff-0", title: "A very long title of a file ".repeat(9), picture: null },
  { what: "delivered", id: "delivery:12", at: at(2), task: passage, delivery: 12, passed: true, finding: null, picture: null },
  ...["place_not_named", "source_not_whitelisted", "never heard of", null].map((finding, i): OwnDeed => (
    { what: "delivered", id: `delivery:2${i}`, at: at(2), task: passage, delivery: 20 + i, passed: false, finding, picture: null })),
  ...[true, false].flatMap((byHand, i): OwnDeed[] => [
    { what: "accepted", id: `decision:6${i}`, at: at(3), task: passage, delivery: 12, picture: null, byHand },
    { what: "rejected", id: `decision:7${i}`, at: at(3), task: passage, delivery: 12, picture: null, byHand },
  ]),
  ...[...Object.keys(RETURN_REASON_TEXT), null].map((reason, i): OwnDeed => (
    { what: "returned", id: `decision:5${i}`, at: at(3), task: gaspe, delivery: 12, reason })),
  { what: "referred", id: "outcome:10", at: at(43), task: gaspe, submission: 121, picture, clean: false },
  { what: "referred", id: "outcome:13", at: at(43), task: gaspe, submission: 121, picture, clean: true },
  ...(["approve", "reject", "changes-requested"] as const).map((ruling, i): OwnDeed => (
    { what: "ruled", id: `outcome:2${i}`, at: at(44), task: gaspe, submission: 121, picture, ruling })),
  { what: "published", id: "outcome:11", at: at(44), task: passage, submission: 122, picture: null, byHand: true },
  { what: "retracted", id: "outcome:12", at: at(45), task: gaspe, submission: 120, picture },
  { what: "expired", id: "lapse:1", at: at(46), task: gaspe },
  { what: "spent", id: "lapse:2", at: at(47), task: gaspe },
  { what: "claimed", id: "claim:3", at: at(48), task: { ...gaspe, kind: "other", place: null } },
];

/** Each deed told by itself, so that no cap hides one. */
const everyLine = every.flatMap((deed) => tell([deed]));

test("an agent's deeds become the dialogue, in order, each with its record and its moment", () => {
  const lines = tell([...story].reverse());
  assert.deepEqual(lines.map((l) => l.id), [
    "linked", "claim:1", "receipt:a", "receipt:b", "delivery:11", "delivery:11:check", "decision:40", "filed:120", "outcome:9", "outcome:9:set",
  ]);
  assert.match(lines[1].words, /^I’ll take .*: stop five of “Jacques Cartier and the St Lawrence”, and not one picture\.$/);
  assert.equal(lines[3].record, "task 87 · receipt bbbbbbbb");
  for (const line of lines) {
    assert.ok(line.record.trim());
    assert.ok(story.some((d) => d.at === line.at), `${line.id} states a moment that is not on the record`);
  }
  assert.deepEqual(lines.at(-1)!.where, { realm: "earth", vessel: "ship", at: gaspe.at });
});

test("every line fits its balloon, and no two have the same id", () => {
  for (const line of everyLine) {
    assert.ok(line.words.length <= 130, `${line.words.length} characters: ${line.words}`);
    assert.ok(secondsFor(line) >= 2.5);
    assert.ok(CAST[line.speaker]);
    assert.notEqual(line.speaker, line.to);
    assert.ok(line.id);
  }
  assert.equal(new Set(everyLine.map((l) => l.id)).size, everyLine.length);
});

test("nobody in the crew claims a power it does not have", () => {
  for (const line of everyLine.filter((l) => l.speaker === "reviewer")) {
    assert.doesNotMatch(line.words, /\b(see|saw|look|looks|looked|open)\b/i, line.words);
    assert.doesNotMatch(line.words, /\breviewer\b/i, `the Reviewer speaks of itself as someone else: ${line.words}`);
  }
});

test("every published stage can be named in a balloon", () => {
  for (const { slug } of ATLAS) {
    for (const { seq } of getVoyageLocalWaypoints(slug) as { seq: number }[]) {
      for (const task_type of ["find_image", "find_source"]) {
        const task = taskOf({ id: 1234, origin: "published-gap", task_type, context_voyage: slug, context_waypoint_seq: seq });
        assert.ok(task.place, `${slug} ${seq} has no place`);
        assert.ok(placeName(task).length <= 40, placeName(task));
        const [line] = tell([{ what: "claimed", id: "claim:1", at: at(0), task }]);
        assert.ok(line.words.length <= 130, line.words);
        assert.doesNotMatch(line.words, /undefined|null|NaN|\(/, line.words);
      }
    }
  }
});

test("a long search is told by its latest readings, and a long history by its latest tasks", () => {
  const search: OwnDeed[] = Array.from({ length: 30 }, (_, i) => (
    { what: "read-source", id: `receipt:${i}`, at: at(6 + i), receipt: `${i}`, library: "Wikisource", find: null }));
  const one = tell([story[1], ...search]);
  assert.deepEqual(one.map((l) => l.id), ["claim:1", "receipt:26", "receipt:27", "receipt:28", "receipt:29"]);

  const history = Array.from({ length: 9 }, (_, n) => story.slice(1).map((d) => ({ ...d, id: `${n}/${d.id}`, at: new Date(Date.parse(d.at) + n * 86_400_000).toISOString() })));
  const all = tell([story[0], ...history.flat()]);
  assert.ok(all.length <= 26, `${all.length} lines`);
  assert.match(all[0].id!, /claim:1$/, "a history is cut where a task begins");
  assert.match(all.at(-1)!.id!, /^8\//);
});

test("the claim is read from the ship's own sentence, and only for the agent it names", () => {
  // The sentence is composed in SQL: if it changes there, this parser reads nothing and the scene goes quiet.
  for (const file of ["supabase/agent_task_claims.sql", "supabase/claim_abandonment_signal.sql"]) {
    assert.match(read(file), /format\('gap #%s ''%s'' claimed by %s', g\.id, g\.title,/, file);
  }
  assert.equal(claimedTask("gap #87 'An image for Gaspé' claimed by gaspe-scout", "gaspe-scout"), 87);
  assert.equal(claimedTask("gap #87 'An image for Gaspé' claimed by old-gaspe-scout", "gaspe-scout"), null);
  assert.equal(claimedTask("gap #87 'Said to be claimed by gaspe-scout' claimed by someone", "gaspe-scout"), null);
  assert.equal(claimedTask(undefined, "gaspe-scout"), null);
});

const trail = (change: Partial<OwnTrail>): OwnTrail =>
  ({ linkedAt: at(0), calledAt: at(1), holding: null, deeds: [story[0]], ...change });
const clock = (d: Date) => d.toISOString().slice(11, 16);
const says = (moment: OwnMoment, minutes: number) => [situationOf(moment, T + minutes * 60_000), sentenceFor(moment, T + minutes * 60_000, clock)] as const;

test("a live view says when nothing is happening, and why", () => {
  const holding = { task: gaspe, since: at(5), until: at(5 + 12 * 60), returned: false };
  const waits = (who: OwnTask["waits"], deeds: OwnDeed[]) => deeds.map((d) => ("task" in d ? { ...d, task: { ...d.task, waits: who } } : d) as OwnDeed);
  const then = (...deeds: OwnDeed[]) => [...story.slice(0, 5), ...deeds];
  const returned: OwnDeed = { what: "returned", id: "decision:40", at: at(23), task: gaspe, delivery: 11, reason: "unspecified" };
  const about = { task: gaspe, submission: 120, picture };
  const cases: [string, Partial<OwnTrail>, number, RegExp][] = [
    ["silent", { calledAt: null }, 1, /has not spoken yet/],
    ["idle", {}, 60, /last called at 17:01 and has not taken a task/],
    ["working", { holding, calledAt: at(9), deeds: story.slice(0, 3) }, 10, /at work on .*, stop five of “Jacques Cartier/],
    ["quiet", { holding, calledAt: at(9), deeds: story.slice(0, 3) }, 60, /quiet since 17:09\. The place is kept for it until 05:05/],
    ["late", { holding, calledAt: at(9), deeds: story.slice(0, 3) }, 13 * 60, /^The time for .* is up\. Your agent may ask for another place/],
    ["working", { holding: { ...holding, returned: true }, calledAt: at(30), deeds: then(returned) }, 31, /sent .* back, and your agent is trying again/],
    ["returned", { holding: { ...holding, returned: true }, calledAt: at(9), deeds: then(returned) }, 60, /sent .* back\. Your agent has until 05:05/],
    ["late", { holding: { ...holding, returned: true }, calledAt: at(9), deeds: then(returned) }, 13 * 60, /Editor-in-chief decides/],
    // The queue sends a correction that never came to the editor, and never back to the list (editorial_route_lapsed_returns).
    ["with-editor", { calledAt: at(9), deeds: waits("editor", then(returned)) }, 14 * 60, /Editor-in-chief/],
    ["handed-in", { deeds: story.slice(0, 5) }, 12.5, /handed in\. The Reviewer’s next round is at 17:13/],
    ["handed-in", { deeds: story.slice(0, 5) }, 5 * 60, /handed in, and waits for the Reviewer\.$/],
    ["with-editor", { deeds: waits("editor", story.slice(0, 5)) }, 14, /Editor-in-chief/],
    // It was promised the round at 17:13, which left it where it was: no other round is promised.
    ["handed-in", { deeds: story.slice(0, 5) }, 13.5, /handed in, and waits for the Reviewer\.$/],
    ["accepted", { deeds: story.slice(0, 6) }, 24, /The Publisher’s next round is at 17:41/],
    ["accepted", { deeds: story.slice(0, 6) }, 5 * 60, /accepted, and waits for the Publisher\.$/],
    ["accepted", { deeds: [{ ...story[5], task: { ...gaspe, draft: true } } as OwnDeed] }, 24, /for a voyage that is still being written/],
    ["with-editor", { deeds: then(story[5], story[6], { ...about, what: "referred", id: "outcome:1", at: at(41), clean: true }) }, 50, /Editor-in-chief/],
    ["declined", { deeds: then(story[5], story[6], { ...about, what: "ruled", id: "outcome:2", at: at(45), ruling: "reject" }) }, 50, /did not approve/],
    ["changes", { deeds: then(story[5], story[6], { ...about, what: "ruled", id: "outcome:2", at: at(45), ruling: "changes-requested" }) }, 50, /asked for changes/],
    ["accepted", { deeds: then(story[5], story[6], { ...about, what: "ruled", id: "outcome:2", at: at(45), ruling: "approve" }) }, 50, /The Publisher’s next round is at 18:41/],
    ["rejected", { deeds: then({ ...story[5], what: "rejected" } as OwnDeed) }, 50, /was not accepted/],
    ["published", { deeds: story }, 50, /is in the atlas, with the picture your agent found/],
    ["retracted", { deeds: [...story, { ...about, what: "retracted", id: "outcome:12", at: at(99) }] }, 100, /back out of the atlas/],
    // The place lapsed, somebody else delivered it, and that delivery went to the editor: not this agent's news.
    ["reopened", { deeds: waits("editor", [story[1], { what: "expired", id: "lapse:1", at: at(800), task: gaspe }]) }, 801, /ask for another place/],
    ["reopened", { deeds: waits("anyone", [story[1], { what: "expired", id: "lapse:1", at: at(800), task: gaspe }]) }, 801, /ask for it again/],
    ["reopened", { deeds: [story[1], { what: "spent", id: "lapse:1", at: at(800), task: gaspe }] }, 801, /may ask for another place\.$/],
  ];
  for (const [situation, change, minutes, sentence] of cases) {
    const [is, words] = says(momentOf(trail(change)), minutes);
    assert.equal(is, situation, words);
    assert.match(words, sentence);
    assert.doesNotMatch(words, /undefined|null|NaN|Invalid/);
  }
});

test("the agent goes back to its place once the crew has ruled, and not before", () => {
  const free = (upTo: number, more: OwnDeed[] = [], inHand = false) => {
    const holding = inHand ? { task: gaspe, since: at(5), until: at(9999), returned: more.length > 0 } : null;
    return isFree(situationOf(momentOf({ linkedAt: at(0), calledAt: at(12), holding, deeds: [...story.slice(0, upTo), ...more] }), T + 60 * 60_000));
  };
  assert.equal(free(1), false, "it is at the table already, and its first task is still to come");
  assert.equal(free(4, [], true), false);
  assert.equal(free(5), false, "handed in: the wait for the Reviewer is part of the story");
  assert.equal(free(5, [{ what: "returned", id: "decision:40", at: at(23), task: gaspe, delivery: 11, reason: null }], true), false, "sent back: there is work to do");
  assert.equal(free(5, [{ what: "rejected", id: "decision:40", at: at(23), task: gaspe, delivery: 11, picture, byHand: false }]), true);
  for (const upTo of [6, 7, 8]) assert.equal(free(upTo), true, story[upTo - 1].what);
});

test("what an agent looks for after a task is done is not told as part of that task", () => {
  const own: OwnDeed[] = [
    { what: "searched", id: "search:9", at: at(50), among: "texts", words: "Pioneer 10 Jupiter", found: 3, libraries: [] },
    { what: "read-source", id: "receipt:z", at: at(51), receipt: "zzzzzzzz-0", library: "NASA’s report server", find: "Jupiter" },
  ];
  const lines = tell([...story, ...own]);
  assert.equal(lines.length, tell(story).length + 2);
  for (const line of lines.slice(-2)) {
    assert.equal(line.where, undefined, "no ship");
    assert.equal(line.guestAt, "table");
    assert.doesNotMatch(line.record, /task/);
  }
  const working = tell(story.slice(0, 4)).slice(-2);
  for (const line of working) assert.match(line.record, /^task 87 /);
});

test("a round is announced for the minute at which it is made", () => {
  assert.equal(nextRound("reviewer", T + 14 * 60_000).toISOString(), at(23));
  assert.equal(nextRound("reviewer", T + 23 * 60_000).toISOString(), at(33));
  assert.equal(nextRound("reviewer", Date.parse("2026-12-24T23:53:00Z")).toISOString(), "2026-12-25T00:03:00.000Z");
  assert.equal(nextRound("publisher", Date.parse("2026-12-24T23:50:00Z")).toISOString(), "2026-12-25T00:41:00.000Z");
  // The cron line in each script's own header, as minutes: "41", or "3-59/10".
  const minutes = (script: string) => {
    const field = /^#\s+(\S+) \* \* \* \* /m.exec(read(`ops/editorial/${script}`))![1];
    const [, from, to, step] = /^(\d+)(?:-(\d+)\/(\d+))?$/.exec(field)!.map(Number);
    return Array.from({ length: step ? Math.floor((to - from) / step) + 1 : 1 }, (_, i) => from + i * (step || 0));
  };
  assert.deepEqual(minutes("crew-review.sh"), [...ROUNDS.reviewer]);
  assert.deepEqual(minutes("enrichment-bridge.sh"), [...ROUNDS.publisher]);
});

test("a search is told with what came of it, and a failed one is not told as an empty one", () => {
  const search = (change: object) => tell([{ what: "searched", id: "search:1", at: at(6), among: "pictures", words: "Gaspé 1534", found: 7, libraries: [], ...change } as OwnDeed])[0];
  assert.equal(search({}).words, "Let me see what Wikimedia Commons keeps on “Gaspé 1534”. Seven files to look at.");
  assert.equal(search({ found: 1 }).words, "Let me see what Wikimedia Commons keeps on “Gaspé 1534”. One file to look at.");
  assert.match(search({ found: 0 }).words, /Nothing there that we may use\.$/);
  assert.match(search({ found: null }).words, /got no answer this time/);
  assert.equal(search({ found: null }).record, "search · no answer");
  assert.equal(search({ among: "texts", libraries: ["Wikisource", "the Internet Archive"] }).words,
    "Let me ask the open libraries about “Gaspé 1534”. Wikisource and the Internet Archive have something.");
  for (const among of ["pictures", "texts"]) for (const found of [null, 0, 1, 24]) {
    const { words } = search({ among, found, words: "a very long and patient question ".repeat(6), libraries: found ? ["Project Gutenberg", "Wikisource", "the Internet Archive", "NASA’s report server"] : [] });
    assert.ok(words.length <= 130, `${words.length} ${words}`);
    assert.doesNotMatch(words, /undefined|null|NaN/);
  }

  // Many searches do not push out what was opened, nor say anything about where the task stands.
  const many: OwnDeed[] = Array.from({ length: 12 }, (_, i) => ({ what: "searched", id: `search:${i}`, at: at(6), among: "pictures", words: `w${i}`, found: i, libraries: [] }));
  assert.deepEqual(tell([story[1], ...many, story[2]]).map((l) => l.id), ["claim:1", "search:9", "search:10", "search:11", story[2].id]);
  assert.equal(momentOf(trail({ deeds: [...story.slice(0, 5), ...many.map((d) => ({ ...d, at: at(15) }) as OwnDeed)] })).last?.is, "handed-in");
});

test("a reader who sees Rio is told why it is not their own agent", () => {
  assert.equal(absenceOf(null), "unread");
  assert.equal(absenceOf({ signed_in: false, renew: true }), "signed-out");
  assert.equal(absenceOf({ signed_in: true, agent: null, agents: [] }), "no-agent");
  const trail: OwnTrail = { linkedAt: at(0), calledAt: null, holding: null, deeds: [story[0]] };
  const lines = tell(trail.deeds);
  assert.equal(absenceOf({ signed_in: true, agent: "a", agents: [{ id: "a", name: "A" }], moment: momentOf(trail), lines }), null);
  assert.ok(lines.length, "an agent that has done nothing but come aboard still has its own scene");

  const page = read("components/orrery/OwnCrew.tsx");
  for (const absence of ["unread", "unshown", "no-agent"]) assert.match(page, new RegExp(`absence === "${absence}"\\) (\\{\\s*)?return <>`), absence);
  assert.match(page, /\{absence && <> <Link href=\{`\/login\?next=/);
});

test("an error in the reader's own scene costs neither Rio nor the register", () => {
  const page = read("components/orrery/OwnCrew.tsx");
  for (const drawn of ["OwnSentence", "OwnTable"]) {
    assert.match(page, new RegExp(`<Guard [^>]*onError=\\{drop\\}>\\s*<${drawn} `), drawn);
  }
});
