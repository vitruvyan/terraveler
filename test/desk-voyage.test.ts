import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NEW_VOYAGES, deskVoyageHref } from "../lib/deskPlaces";
import {
  logRows, logShow, placeIdea, placementSteps, placementEnded, replaceWithIdea, slotFilled, stageGaps, voyageCounts, voyageLedger, withdrawPlaced,
  type LogPlacement, type LogStage, type VoyageLog,
} from "../lib/deskVoyage";
import { fixtureUnbound, fixtureVoyage, fixtureVoyages } from "../lib/deskVoyageFixture";
import { voyageViewOn } from "../lib/deskVoyageRead";

const cortes = fixtureVoyage("cortes-1519")!;
const stage = (log: VoyageLog, seq: number): LogStage => log.stages.find((s) => s.seq === seq)!;

test("the Cortés log counts its ledger from its stages", () => {
  assert.deepEqual(voyageLedger(cortes), { online: 22, quoted: 15, placed: 0, underWay: 3, ideas: 1 });
  assert.deepEqual(voyageCounts(cortes), { "needs-you": 1 });
});

test("stages with nothing new fold into runs, and the busy ones stay open", () => {
  const rows = logRows(cortes, "everything");
  assert.deepEqual(rows.map((r) => r.kind === "stage" ? r.stage.seq : `${r.range}|${r.places}`), [
    "1 – 2|Cuba, island Cozumel", 3, "4|San Juan de Ulua", 5, 6,
    "7 – 10|Villa Rica de la Vera Cruz to Iztapalapan", 11, "12 – 22|Mexico to Mexico",
  ]);
  assert.ok(rows.every((r) => r.kind === "stage" || r.reason === "online, nothing new"));
});

test("a filter keeps the voyage's shape and says why the rest is folded", () => {
  const needs = logRows(cortes, "needs-you");
  assert.deepEqual(needs.filter((r) => r.kind === "stage").map((r) => r.kind === "stage" && r.stage.seq), [11]);
  assert.ok(needs.some((r) => r.kind === "fold" && r.reason === "nothing waiting for you"));
  const work = logRows(cortes, "under-way");
  assert.deepEqual(work.filter((r) => r.kind === "stage").map((r) => r.kind === "stage" && r.stage.seq), [3, 5, 6]);
  assert.equal(logShow("all"), "everything");
  assert.equal(logShow("under-way"), "under-way");
});

test("empty fields are said out loud, and a covered gap is not called open", () => {
  /* Tabasco: the quotation has a task, the plate has nothing. */
  assert.equal(stageGaps(stage(cortes, 3)), "No plate yet, and no task open for one.");
  /* Mexico, stage 11: the plate has an idea beside it, the quotation has nothing. */
  assert.equal(stageGaps(stage(cortes, 11)), "No quotation yet, and no task open for one.");
  /* Stage 12 has neither and nobody is on either. */
  assert.equal(stageGaps(stage(cortes, 12)), "No quotation and no plate yet, and no task open for either.");
});

test("a placement's steps come from the state it was given", () => {
  const base: LogPlacement = { ideaId: 115, field: "plate", summary: "The 1594 portrait", state: "task_open", placedBy: "Davide", placedAt: "2026-12-17",
    task: { id: 60, kind: "find_image", holder: null } };
  assert.deepEqual(placementSteps(base).map((s) => `${s.mark}:${s.text}`), [
    "done:placed by Davide · 17 Dec",
    "now:find_image #60 · open, no agent yet",
    "todo:six plate fields checked",
    "todo:online, automatic publisher",
  ]);
  assert.deepEqual(placementSteps({ ...base, state: "accepted" }).map((s) => s.mark), ["done", "done", "done", "now"]);
  assert.deepEqual(placementSteps({ ...base, state: "delivered" }).map((s) => s.mark), ["done", "done", "now", "todo"]);
  assert.equal(placementEnded(base), null);
  assert.match(placementEnded({ ...base, state: "slot_filled" })!, /The plate of this stage was filled by something else/);
  /* The backend's own lines are printed as they are. */
  assert.deepEqual(placementSteps({ ...base, steps: [{ mark: "done", text: "placed by the Editor-in-chief · 2026-12-17" }] }).map((s) => s.text), ["placed by the Editor-in-chief · 2026-12-17"]);
  /* A commission never names the automatic publisher. */
  const commission = placementSteps({ ...base, route: "commission", state: "placed", task: null }).map((s) => `${s.mark}:${s.text}`);
  assert.deepEqual(commission.slice(1), ["now:commission · waiting for the dispatcher", "todo:draft ready · waiting for you", "todo:online, only after your decision"]);
});

test("the fixture invents no placement and no ready draft", () => {
  for (const { slug } of fixtureVoyages()) {
    const log = fixtureVoyage(slug)!;
    assert.ok(log.stages.every((s) => s.placements.length === 0 && s.ready.length === 0), slug);
  }
  assert.deepEqual(fixtureUnbound().map((i) => i.id), [117, 112, 111]);
  assert.equal(fixtureVoyage(NEW_VOYAGES), null);
});

test("voyage pages have one address each, and are off unless switched on", () => {
  assert.equal(deskVoyageHref("cortes-1519"), "/desk/voyages/cortes-1519");
  assert.equal(deskVoyageHref("cortes-1519", "needs-you"), "/desk/voyages/cortes-1519?show=needs-you");
  assert.equal(deskVoyageHref("cortes-1519", "all"), "/desk/voyages/cortes-1519");
  assert.equal(deskVoyageHref(NEW_VOYAGES, "under-way"), "/desk/voyages/new");
  const before = process.env.DESK_VOYAGE_VIEW;
  delete process.env.DESK_VOYAGE_VIEW;
  assert.equal(voyageViewOn(), false);
  process.env.DESK_VOYAGE_VIEW = "1";
  assert.equal(voyageViewOn(), true);
  if (before === undefined) delete process.env.DESK_VOYAGE_VIEW; else process.env.DESK_VOYAGE_VIEW = before;
  for (const page of ["app/desk/voyages/[slug]/page.tsx", "app/desk/voyages/new/page.tsx"]) {
    const source = readFileSync(page, "utf8");
    assert.match(source, /if \(!voyageViewOn\(\)\) notFound\(\);/, page);
    assert.match(source, /if \(!auth\.ok\) redirect\("\/desk"\);/, page);
  }
});

test("the log never shows Approved, and never reads a submission's status", () => {
  for (const file of ["components/desk/VoyageLog.tsx", "lib/deskVoyage.ts", "lib/deskVoyageFixture.ts"]) {
    const source = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.doesNotMatch(source, /approved/i, file);
    assert.doesNotMatch(source, /\.status\b/, file);
  }
});

test("placing an idea moves it from the margin into its slot, with its task open", () => {
  const { log, outcome } = placeIdea(cortes, 11, 115, "you", "2026-12-20T10:00:00Z");
  assert.equal(outcome, "placed");
  const after = stage(log, 11);
  assert.deepEqual(after.ideas, []);
  assert.deepEqual(after.placements.map((p) => [p.ideaId, p.field, p.state, p.task?.kind]), [[115, "plate", "task_open", "find_image"]]);
  assert.deepEqual(voyageLedger(log), { online: 22, quoted: 15, placed: 1, underWay: 3, ideas: 0 });
  assert.deepEqual(voyageCounts(log), { "needs-you": 0 });
  /* The log it was given is untouched, and nothing went online. */
  assert.equal(stage(cortes, 11).ideas.length, 1);
  assert.equal(after.online.plate, null);
  /* A second fragment for the same field finds the slot taken. */
  assert.equal(slotFilled(after, "plate"), true);
});

test("a filled slot is not placed over: replacing is a commission that waits for the editor, never a publication", () => {
  const plate = { url: null, caption: "c", credit: "i", license: "PD", source: "s", date: "1594" };
  const filled: VoyageLog = { ...cortes, stages: cortes.stages.map((s) => (s.seq === 11 ? { ...s, online: { ...s.online, plate } } : s)) };
  const tried = placeIdea(filled, 11, 115, "you", "2026-12-20");
  assert.equal(tried.outcome, "slot_filled");
  assert.equal(tried.log, filled);
  const replaced = stage(replaceWithIdea(filled, 11, 115, "you", "2026-12-20"), 11);
  assert.deepEqual(replaced.ideas, []);
  assert.deepEqual(replaced.ready, []);
  assert.deepEqual(replaced.placements.map((p) => [p.ideaId, p.field, p.route, p.mode, p.state]), [[115, "plate", "commission", "replace", "placed"]]);
  assert.ok(placementSteps(replaced.placements[0]).every((step) => !/automatic publisher/.test(step.text)));
  assert.equal(replaced.online.plate, plate);
});

test("an idea with no such stage cannot be placed, and a withdrawn placement does not return to the margin", () => {
  assert.equal(placeIdea(cortes, 3, 115, "you", "2026-12-20").outcome, "missing");
  assert.equal(placeIdea(cortes, 11, 999, "you", "2026-12-20").outcome, "missing");
  const placed = placeIdea(cortes, 11, 115, "you", "2026-12-20").log;
  const back = stage(withdrawPlaced(placed, 11, 115, "wrong portrait"), 11);
  assert.deepEqual(back.ideas, []);
  assert.deepEqual(back.placements.map((p) => [p.ideaId, p.state, p.withdrawnReason]), [[115, "withdrawn", "wrong portrait"]]);
  assert.match(placementEnded(back.placements[0])!, /^Withdrawn\..*wrong portrait$/);
  assert.equal(slotFilled(back, "plate"), false);
  assert.deepEqual(voyageLedger(withdrawPlaced(placed, 11, 115, "x")).placed, 0);
});

test("the page offers place, replace and withdraw, never a rejection, and the animation yields to reduced motion", () => {
  const view = readFileSync("components/desk/VoyageLog.tsx", "utf8");
  assert.match(view, /Sample data\. Placing a fragment here shows what will happen and saves nothing\./);
  assert.match(view, /"Place it here"\}</);
  assert.match(view, /"Replace it"\}</);
  assert.match(view, />Withdraw placement</);
  assert.doesNotMatch(view, /Not for this stage/);
  /* Replacing says what it starts before the button is pressed. */
  assert.match(view, /Replacing it is a commission\. \{COMMISSION_NOTE\}/);
  const write = readFileSync("lib/deskVoyageWrite.ts", "utf8");
  assert.match(write, /COMMISSION_NOTE = "The newsroom writes a draft, the draft waits for your decision, and nothing goes online on its own\."/);
  const css = readFileSync("components/desk/VoyageLog.css", "utf8");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.vlog \[data-landing\] \{ animation: none; \} \}/);
  /* The room sends a decision only through the writer, and the specimen's rules never reach the network. */
  const room = readFileSync("components/desk/VoyageRoom.tsx", "utf8");
  assert.doesNotMatch(room, /fetch\(/);
  assert.doesNotMatch(room, /verdict: "(reject|approve|changes)"/);
  assert.doesNotMatch(write, /"(reject|approve|changes)"/);
});

test("the Desk's voyage pages read the backend, and only the specimen reads the fixture", () => {
  for (const page of ["app/desk/voyages/[slug]/page.tsx", "app/desk/voyages/new/page.tsx", "app/desk/[place]/page.tsx"]) {
    const source = readFileSync(page, "utf8");
    assert.doesNotMatch(source, /deskVoyageFixture/, page);
    assert.match(source, /from "@\/lib\/deskPlacements"/, page);
  }
  assert.match(readFileSync("app/specimen/desk-voyage/page.tsx", "utf8"), /placing="fixture"/);
  assert.match(readFileSync("app/desk/voyages/[slug]/page.tsx", "utf8"), /placing=\{placementsInstalled\(detail\.voyage\.missing\) \? "live" : undefined\}/);
});
