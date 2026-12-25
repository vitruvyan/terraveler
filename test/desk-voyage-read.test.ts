import { test } from "node:test";
import assert from "node:assert/strict";
import { loadNewVoyageIdeas, loadVoyageDetail, loadVoyageList } from "../lib/deskPlacements";
import { ideaPlaceable, placementStalled, stageGaps, voyageCounts, voyageLedger, type LogStage, type VoyageLog } from "../lib/deskVoyage";
import { logFromRead, missingNotices, newVoyageIdeasFromRead, placementsInstalled, voyagesFromRead } from "../lib/deskVoyageRead";

/* The adapter is held against the backend's own read models, not against a
   shape written here: the rows below go through lib/deskPlacements as they
   would from the data plane, and what comes out goes through the adapter. */

const DB: Record<string, any[]> = {
  voyages: [{ id: 10, slug: "cortes-1519", title: "The conquest of Mexico (1519 – 1521)", start_date: "1519-02", end_date: "1521-08", evidence_basis: "contemporary-journal", kind: null, navigator_id: 1 }],
  navigators: [{ name: "Hernán Cortés" }],
  waypoints: [
    { voyage_id: 10, seq: 10, place_historical: "Iztapalapan", place_modern: "Iztapalapa", arrival_date: "1519-11-07", diary_excerpt: "We came to Iztapalapan", diary_source_citation: "Díaz, ch. 87", media_url: null, media: [], event: "They slept at Iztapalapan." },
    { voyage_id: 10, seq: 11, place_historical: "Mexico", arrival_date: "1519-11-08", diary_excerpt: null, media_url: null, media: [], event: "They entered the city." },
    { voyage_id: 10, seq: 12, place_historical: null, place_modern: null, arrival_date: null, diary_excerpt: null, media_url: null, media: [], event: null },
    { voyage_id: 10, seq: 13, place_historical: "Otumba", arrival_date: "1520-07-07", diary_excerpt: null, media_url: null,
      media: [{ url: "https://upload.wikimedia.org/o.jpg", credit: "Biblioteca Nacional de España", license: "PD", date: "1594" }], event: null },
  ],
  editorial_placements: [
    { id: 1, submission_id: 115, voyage: "cortes-1519", seq: 11, field: "plate", mode: "fill", route: "task", placed_by: "editor-in-chief",
      placed_at: "2026-12-17T10:00:00Z", task_id: 51, suggested_file: "File:Cortes 1594.jpg", withdrawn_at: null, withdrawn_reason: null },
    { id: 2, submission_id: 116, voyage: "cortes-1519", seq: 13, field: "plate", mode: "replace", route: "commission", placed_by: "editor-in-chief",
      placed_at: "2026-12-18T10:00:00Z", task_id: null, suggested_file: null, withdrawn_at: null, withdrawn_reason: null },
    { id: 3, submission_id: 117, voyage: "cortes-1519", seq: 12, field: "quotation", mode: "fill", route: "task", placed_by: "editor-in-chief",
      placed_at: "2026-12-18T11:00:00Z", task_id: null, suggested_file: null, withdrawn_at: "2026-12-19T09:00:00Z", withdrawn_reason: "wrong chapter" },
  ],
  editorial_gaps: [
    { id: 51, task_type: "find_image", queue_state: "claimed", origin: "published-gap", context_waypoint_seq: 11, claimed_by_contributor_id: 4, context_voyage: "cortes-1519" },
    { id: 49, task_type: "find_source", queue_state: "open", origin: "published-gap", context_waypoint_seq: 11, claimed_by_contributor_id: null, context_voyage: "cortes-1519" },
    { id: 50, task_type: "find_source", queue_state: "in_review", origin: "published-gap", context_waypoint_seq: 12, claimed_by_contributor_id: 4, context_voyage: "cortes-1519" },
  ],
  editorial_stage_enrichments: [{ task_id: 47, submission_id: 200, class: "image", seq: 13, delivery_id: 5, created_at: "2026-12-16T08:00:00Z" }],
  ideas: [
    { id: 104, type: "content-suggestion", status: "human-review", created_at: "2026-12-09T08:00:00Z", target_voyage: "cortes-1519", payload: { voyage: "cortes-1519", waypoint: 13, content_type: "source", idea: "Quote Bernal on Otumba" } },
    { id: 105, type: "content-suggestion", status: "approved", target_voyage: "cortes-1519", payload: { voyage: "cortes-1519", waypoint: 13, content_type: "source", idea: "Bernal again" } },
    { id: 106, type: "content-suggestion", status: "approved", target_voyage: "cortes-1519", payload: { voyage: "cortes-1519", waypoint: 13, content_type: "date", idea: "wrong date" } },
    { id: 107, type: "idea", status: "approved", target_voyage: "cortes-1519", payload: { title: "More on the Noche Triste" } },
  ],
  drafts: [{ id: 300, type: "draft", status: "human-review", target_voyage: "cortes-1519", payload: { waypoint: 11 } }, { id: 301, type: "voyage", status: "peer-review", target_voyage: "cortes-1519", payload: {} }],
  enrichSubs: [{ id: 200, status: "approved" }],
  contributors: [{ id: 4, handle: "scribe-a1c8" }],
  dispatch: [{ submission_id: 105, decision: "merge", merge_into: 104 }, { submission_id: 116, decision: "desk" }],
  free: [{ id: 111, type: "idea", status: "submitted", created_at: "2026-12-01T08:00:00Z", target_voyage: null, payload: { title: "Cabeza de Vaca and Estebanico" } }],
};

function fakeRead(db = DB, missing: string[] = []) {
  return async (path: string) => {
    const table = path.split("?")[0];
    if (missing.includes(table)) throw new Error(`backend 404: {"code":"PGRST205","message":"Could not find the table 'public.${table}'"}`);
    if (table === "voyages") return path.includes("slug=eq.cortes-1519") || !path.includes("slug=eq.") ? db.voyages : [];
    if (table === "navigators") return db.navigators;
    if (table === "waypoints") return db.waypoints;
    if (table === "editorial_placements") return path.includes("withdrawn_at=is.null") ? db.editorial_placements.filter((p) => !p.withdrawn_at) : db.editorial_placements;
    if (table === "editorial_gaps") return db.editorial_gaps;
    if (table === "editorial_stage_enrichments") return db.editorial_stage_enrichments;
    if (table === "submissions" && path.includes("target_voyage=is.null")) return db.free;
    if (table === "submissions" && path.includes("type=in.(idea,content-suggestion)")) return db.ideas;
    if (table === "submissions" && path.includes("type=not.in.")) return db.drafts;
    if (table === "submissions" && path.includes("id=in.")) return db.enrichSubs;
    if (table === "contributors") return db.contributors;
    if (table === "editorial_idea_dispatch") return path.includes("merge_into=in.") ? db.dispatch.filter((d) => d.decision === "merge") : db.dispatch;
    return [];
  };
}

const read = async (db = DB, missing: string[] = []): Promise<VoyageLog> => logFromRead((await loadVoyageDetail(fakeRead(db, missing), "cortes-1519"))!);
const stage = (log: VoyageLog, seq: number): LogStage => log.stages.find((s) => s.seq === seq)!;

test("the voyage's header and stages come over, and what the read lacks stays empty", async () => {
  const log = await read();
  assert.deepEqual([log.slug, log.title, log.start, log.end, log.witness], ["cortes-1519", "The conquest of Mexico", "1519-02", "1521-08", "Hernán Cortés"]);
  const s10 = stage(log, 10);
  assert.deepEqual([s10.place, s10.modern, s10.date, s10.certainty], ["Iztapalapan", "Iztapalapa", "1519-11-07", null]);
  /* The read says a narration is online; it does not carry its words, and none are supplied. */
  assert.deepEqual(s10.online.narration, { text: null });
  assert.deepEqual(s10.online.quotation, { text: "We came to Iztapalapan", citation: "Díaz, ch. 87" });
  /* A plate comes with one credit line and no caption. */
  assert.deepEqual(stage(log, 13).online.plate, { url: "https://upload.wikimedia.org/o.jpg", caption: null, credit: null, license: null, source: null, date: null,
    creditLine: "Biblioteca Nacional de España · PD · 1594" });
  /* A stage with no name is numbered, not named. */
  assert.equal(stage(log, 12).place, "Stage 12");
  assert.equal(stage(log, 12).online.narration, null);
  /* Stage 12: a delivered task covers the quotation; nothing covers the other two. */
  assert.equal(stageGaps(stage(log, 12)), "No narration and no plate yet, and no task open for either.");
});

test("a placement keeps the backend's step and its own lines, and names no agent the read did not", async () => {
  const log = await read();
  const [placed] = stage(log, 11).placements;
  assert.deepEqual([placed.ideaId, placed.field, placed.state, placed.route, placed.mode, placed.summary], [115, "plate", "task_open", "task", "fill", null]);
  assert.equal(placed.placedBy, "the Editor-in-chief");
  assert.equal(placed.suggestedFile, "File:Cortes 1594.jpg");
  assert.deepEqual(placed.task, { id: 51, kind: "find_image", holder: null });
  assert.deepEqual(placed.steps!.map((s) => s.mark), ["done", "now", "todo", "todo", "todo"]);
  assert.match(placed.steps![1].text, /find_image #51 · held by scribe-a1c8/);
  /* Its task is inside it, so the stage lists only the other one. */
  assert.deepEqual(stage(log, 11).tasks.map((t) => [t.id, t.kind, t.field, t.holder, t.delivered, t.summary]), [[49, "find_source", "quotation", null, false, null]]);
});

test("a replacement is a commission, a referral back waits for the editor, and a withdrawal says why", async () => {
  const log = await read();
  const commission = stage(log, 13).placements[0];
  assert.deepEqual([commission.ideaId, commission.route, commission.mode, commission.state, commission.detail], [116, "commission", "replace", "placed", "needs_desk"]);
  assert.ok(commission.steps!.every((s) => !/automatic publisher/.test(s.text)));
  assert.equal(placementStalled(commission), true);
  const withdrawn = stage(log, 12).placements[0];
  assert.deepEqual([withdrawn.ideaId, withdrawn.state, withdrawn.withdrawnReason], [117, "withdrawn", "wrong chapter"]);
  assert.deepEqual(stage(log, 12).tasks.map((t) => [t.id, t.delivered, t.holder]), [[50, true, null]]);
});

test("an idea whose placement was withdrawn comes back to the margin without a button", async () => {
  const back = { id: 117, type: "content-suggestion", status: "approved", target_voyage: "cortes-1519", payload: { voyage: "cortes-1519", waypoint: 12, content_type: "source", idea: "Díaz, ch. 128" } };
  const log = await read({ ...DB, ideas: [...DB.ideas, back] });
  const idea = stage(log, 12).ideas.find((i) => i.id === 117)!;
  /* The backend's card still says placeable; its verdict would refuse. The page offers nothing. */
  assert.deepEqual([idea.placeable, idea.withdrawn, ideaPlaceable(idea)], [true, true, false]);
  assert.equal(ideaPlaceable(stage(log, 13).ideas[0]), true);
});

test("drafts say who they wait for, from the backend's state, and never read as a ruling", async () => {
  const log = await read();
  assert.deepEqual(stage(log, 11).ready.map((r) => [r.id, r.field, r.kind, r.waits]), [[300, null, "draft", "you"]]);
  assert.deepEqual(stage(log, 13).ready.map((r) => [r.id, r.field, r.kind, r.waits]), [[200, "plate", "enrichment:image", "publisher"]]);
  assert.deepEqual(log.ready!.map((r) => [r.id, r.kind, r.waits]), [[301, "voyage", "crew"]]);
});

test("margin ideas are stacked as the backend stacked them, with no proposer invented", async () => {
  const log = await read();
  assert.deepEqual(stage(log, 13).ideas.map((i) => [i.id, i.field, i.by, i.placeable, i.ruled, i.duplicates!.map((d) => d.id)]),
    [[104, "quotation", null, true, false, [105]], [106, "narration", null, true, true, []]]);
  assert.equal(stage(log, 13).ideas[0].at, "2026-12-09T08:00:00Z");
  assert.deepEqual(log.ideas.map((i) => [i.id, i.field, i.proposal]), [[107, null, "More on the Noche Triste"]]);
  /* The figures are counted from the same log the page draws. */
  assert.deepEqual(voyageLedger(log), { online: 2, quoted: 1, placed: 2, underWay: 2, ideas: 3 });
  /* Two stage ideas, one voyage idea, one draft to decide, one placement sent back. */
  assert.deepEqual(voyageCounts(log), { "needs-you": 5 });
});

test("a missing migration is said in words, and switches placing off", async () => {
  const log = await read(DB, ["editorial_placements"]);
  assert.equal(placementsInstalled(["editorial_placements"]), false);
  assert.equal(placementsInstalled([]), true);
  assert.ok(log.stages.every((s) => s.placements.length === 0));
  assert.deepEqual(log.notices, ["Placements are not installed on the data plane yet: nothing can be placed from this page, and no placement is shown."]);
  assert.deepEqual(missingNotices(["something_else"]), ["The table something_else is missing from the read."]);
  assert.deepEqual((await read()).notices, []);
});

test("the chooser and New voyages come from the backend's lists", async () => {
  assert.deepEqual(voyagesFromRead(await loadVoyageList(fakeRead())), [{ slug: "cortes-1519", title: "The conquest of Mexico" }]);
  const free = newVoyageIdeasFromRead(await loadNewVoyageIdeas(fakeRead()));
  assert.deepEqual(free.map((i) => [i.id, i.proposal, i.placeable, i.by]), [[111, "Cabeza de Vaca and Estebanico", false, null]]);
});
