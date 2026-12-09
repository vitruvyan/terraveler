import test from "node:test";
import assert from "node:assert/strict";
import { workerLine, briefing, coverCount, coverStart, crewState, orderDecisions, stageCells, waited, type DeskDecision, type DeskHomeData } from "../lib/deskHome";

const decision = (kind: DeskDecision["kind"], id: string, waiting_since: string): DeskDecision =>
  ({ kind, id, title: id, question: "", record: "", waiting_since, href: "/desk", action: "Open" });
const base: DeskHomeData = {
  checked_at: "2026-12-05T09:00:00Z",
  decisions: [decision("source", "s", "2026-12-05T04:00:00Z"), decision("verdict", "v", "2026-12-03T08:00:00Z"), decision("appeal", "a", "2026-12-04T19:00:00Z")],
  works: [
    { id: 1, title: "One", stage: "research", next_step: "", running: 1, href: "/desk/projects" },
    { id: 2, title: "Two", stage: "review", next_step: "", running: 0, href: "/desk/projects" },
  ],
  proposed: 4, published: 18, crew: [], gateway: { status: "ready", models: 3 }, execution_configured: true, errors: [], workers: [],
};

test("the opening sentence is derived from the queue it sits above", () => {
  assert.deepEqual(briefing(base), { headline: "Three decisions wait for you.", detail: "Two works are moving on their own. One task is recorded as running." });
  assert.equal(briefing({ ...base, decisions: [base.decisions![0]] }).headline, "One decision waits for you.");
  assert.equal(briefing({ ...base, decisions: Array.from({ length: 14 }, (_, i) => decision("verdict", `v${i}`, "2026-12-01T00:00:00Z")) }).headline, "14 decisions wait for you.");
});

test("a zero is said out loud, and an unread queue is never called empty", () => {
  assert.deepEqual(briefing({ ...base, decisions: [], works: [] }), { headline: "Nothing waits for you.", detail: "No work is in progress. No task is recorded as running." });
  const unread = briefing({ ...base, decisions: null, works: null });
  assert.equal(unread.headline, "The decision queue could not be read.");
  assert.match(unread.detail, /not an empty queue/);
  assert.doesNotMatch(unread.headline, /Nothing/);
});

test("an appeal goes first, then whoever has waited longest", () => {
  assert.deepEqual(orderDecisions(base.decisions!).map(d => d.id), ["a", "v", "s"]);
  assert.deepEqual(base.decisions!.map(d => d.id), ["s", "v", "a"], "the input is not reordered in place");
});

test("the stage with the editor counts works, not every decision", () => {
  const cells = Object.fromEntries(stageCells(base).map(c => [c.key, c.value]));
  assert.deepEqual(cells, { proposed: 4, research: 1, draft: 0, review: 1, yours: 2, published: 18 });
  const unread = Object.fromEntries(stageCells({ ...base, works: null, decisions: null, proposed: null }).map(c => [c.key, c.value]));
  assert.deepEqual(unread, { proposed: null, research: null, draft: null, review: null, yours: null, published: 18 });
});

test("waiting time uses the coarsest unit that is still true", () => {
  assert.equal(waited("2026-12-05T08:30:00Z", "2026-12-05T09:00:00Z"), "under an hour");
  assert.equal(waited("2026-12-05T08:00:00Z", "2026-12-05T09:00:00Z"), "1 hour");
  assert.equal(waited("2026-12-04T10:00:00Z", "2026-12-05T09:00:00Z"), "23 hours");
  assert.equal(waited("2026-12-03T08:00:00Z", "2026-12-05T09:00:00Z"), "2 days");
  assert.equal(waited("not a date", "2026-12-05T09:00:00Z"), "time unknown");
  assert.equal(waited("2026-12-06T09:00:00Z", "2026-12-05T09:00:00Z"), "time unknown");
});

test("a paused agent is paused even when a lease is still recorded", () => {
  const member = { key: "k", name: "n", role: "writer", model: "m", version: 1, last: null };
  assert.equal(crewState({ ...member, enabled: false, running: 1 }), "paused");
  assert.equal(crewState({ ...member, enabled: true, running: 1 }), "working");
  assert.equal(crewState({ ...member, enabled: true, running: 0 }), "ready");
});

test("the worker line counts who reported lately and names who did not", () => {
  const now = "2026-12-05T09:12:00Z";
  assert.equal(workerLine(null, now), "worker heartbeat could not be read");
  assert.equal(workerLine([], now), "no worker has reported a heartbeat");
  assert.equal(workerLine([{ worker_id: "a", roles: [], last_seen_at: "2026-12-05T09:11:00Z", code_sha: null }], now), "1 of 1 worker seen in the last 5 minutes");
  assert.equal(workerLine([
    { worker_id: "a", roles: [], last_seen_at: "2026-12-05T09:11:00Z", code_sha: null },
    { worker_id: "b", roles: [], last_seen_at: "2026-12-05T06:02:00Z", code_sha: null },
  ], now), "1 of 2 workers seen in the last 5 minutes; silent: b (3 hours)");
});

test("a record with no date goes after the dated ones", () => {
  const order = orderDecisions([decision("brief", "undated", ""), decision("draft", "old", "2026-12-01T00:00:00Z"), decision("source", "new", "2026-12-04T00:00:00Z")]);
  assert.deepEqual(order.map(d => d.id), ["old", "new", "undated"]);
});

test("the cover figure is the count, and gives up the brass when nothing is asked", () => {
  const base = { checked_at: "2026-12-05T09:00:00Z", works: [], proposed: 0, published: 0, crew: [], gateway: { status: "ready" as const, models: 1 }, workers: [], execution_configured: true, errors: [] };
  const d = (kind: "appeal" | "verdict" | "brief", id: string, waiting_since: string) => ({ kind, id, title: id, question: "", record: "", waiting_since, href: `/x/${id}`, action: "Open" });
  assert.deepEqual(coverCount({ ...base, decisions: null }), { figure: "–", line: "The decision queue could not be read.", quiet: true });
  assert.deepEqual(coverCount({ ...base, decisions: [] }), { figure: "0", line: "Nothing waits for you.", quiet: true });
  assert.deepEqual(coverCount({ ...base, decisions: [d("verdict", "a", "2026-12-04T09:00:00Z")] }), { figure: "1", line: "decision waits for you", quiet: false });

  const now = "2026-12-05T09:00:00Z";
  assert.equal(coverStart([], now), null);
  const ordered = orderDecisions([d("verdict", "old", "2026-12-03T09:00:00Z"), d("appeal", "ap", "2026-12-05T08:00:00Z"), d("brief", "undated", "")]);
  assert.deepEqual(coverStart(ordered, now), { href: "/x/ap", label: "Start with the appeal", waited: "The oldest has waited 2 days." });
  assert.deepEqual(coverStart(ordered.slice(1), now), { href: "/x/old", label: "Start with the oldest", waited: "The oldest has waited 2 days." });
  assert.deepEqual(coverStart([d("brief", "undated", "")], now), { href: "/x/undated", label: "Start with the first", waited: "" });
});

test("the crew page says who is enabled, and which model Limen does not list", async () => {
  const { crewSummary, modelUse, cannotRun } = await import("../lib/deskCrew");
  const a = (name: string, model: string, enabled: boolean) => ({ agent_key: name, name, model, enabled });
  const agents = [a("Editor", "judge", true), a("Writer", "old", true), a("Diary", "judge", false)];
  const models = [{ id: "judge" }, { id: "spare" }];
  assert.deepEqual(crewSummary([]), { figure: "0", line: "No agent is configured.", detail: "Create an agent to define its role, model and instructions.", quiet: true });
  assert.deepEqual(crewSummary(agents), { figure: "2", line: "configurations are enabled", detail: "Three agents in all. One is paused.", quiet: false });
  assert.deepEqual(modelUse(agents, models), [
    { id: "judge", listed: true, agents: ["Editor", "Diary"] },
    { id: "spare", listed: true, agents: [] },
    { id: "old", listed: false, agents: ["Writer"] },
  ]);
  assert.equal(cannotRun(agents[1], models, true), true);
  assert.equal(cannotRun(agents[1], models, false), false, "an unread catalogue proves nothing");
  assert.equal(cannotRun(agents[2], models, true), false);
});

test("the projects page counts what waits for the editor and every stage", async () => {
  const { projectStage, projectsSummary } = await import("../lib/deskProjects");
  const p = (state: string | null) => ({ pipeline: state ? { state } : null });
  assert.equal(projectStage(p(null)), "not-started");
  assert.equal(projectStage(p("attention")), "yours");
  assert.equal(projectStage(p("published")), "other");
  const summary = projectsSummary([p("awaiting-editor"), p("attention"), p("researching"), p(null)]);
  assert.equal(summary.figure, "2");
  assert.equal(summary.line, "projects wait for you");
  assert.equal(summary.detail, "4 projects in all.");
  assert.deepEqual(summary.stages.map(s => [s.key, s.count]), [["not-started", 1], ["researching", 1], ["writing", 0], ["reviewing", 0], ["yours", 2]]);
  assert.equal(projectsSummary([p("published")]).stages.at(-1)?.key, "other");
  assert.deepEqual([projectsSummary([]).quiet, projectsSummary([]).line], [true, "No project waits for you."]);
});

test("a contribution queue opens with its own figure, and only the editor's queue claims the editor", async () => {
  const { queueSummary, oldestWait, statusLabel } = await import("../lib/deskSubmissions");
  const now = Date.parse("2026-12-08T12:00:00Z");
  const row = (status: string, created_at: string) => ({ status, created_at });
  const rows = [row("peer-review", "2026-12-05T12:00:00Z"), row("peer-review", "2026-12-08T10:00:00Z"), row("submitted", "2026-12-08T11:30:00Z")];
  const crew = queueSummary("peer_review", rows, now);
  assert.deepEqual([crew.figure, crew.line, crew.quiet, crew.detail], ["3", "contributions are with the crew", true, "The oldest has waited 3 days."]);
  assert.deepEqual(crew.statuses, [{ key: "peer-review", label: "In crew review", count: 2 }, { key: "submitted", label: "Submitted", count: 1 }]);
  const yours = queueSummary("needs_verdict", [rows[2]], now);
  assert.deepEqual([yours.line, yours.quiet, yours.detail], ["decision waits for you", false, "The oldest has waited 30 minutes."]);
  assert.deepEqual([queueSummary("needs_verdict", [], now).line, queueSummary("needs_verdict", [], now).quiet], ["No decision waits for you.", true]);
  assert.equal(queueSummary("history", rows, now).detail, null);
  assert.equal(oldestWait([row("x", "not a date")], now), null);
  assert.equal(oldestWait([row("x", "2026-12-08T07:00:00Z")], now), "5 hours");
  assert.equal(statusLabel("unknown-state"), "unknown-state");
});

test("the Sources pages open with their own figure, and a check that never ran is not a clean result", async () => {
  const { sourcesSummary } = await import("../lib/deskSources");
  const e = (trust_mode: string | null, last_verified_at: string | null = null, status = "active") => ({ status, trust_mode, last_verified_at });
  const facts = { pending: 2, endpoints: [e("domain_trusted", "2026-12-01"), e("item_verified", null, "quarantined"), e(null)], drifts: 0, pipelineRan: false };
  const p = sourcesSummary("pending", facts);
  assert.deepEqual([p.figure, p.line, p.quiet], ["2", "proposals wait for you", false]);
  assert.deepEqual(p.tabs.map(t => t.count), ["2", "3", "1/2"]);
  assert.deepEqual([sourcesSummary("pending", { ...facts, pending: 0 }).line, sourcesSummary("pending", { ...facts, pending: 0 }).quiet], ["No proposal waits for you.", true]);
  const d = sourcesSummary("dossier", facts);
  assert.deepEqual([d.figure, d.line, d.detail, d.quiet], ["2", "sources are trusted", "3 hosts on file, 1 flagged for review.", true]);
  assert.deepEqual([sourcesSummary("reverify", facts).line, sourcesSummary("reverify", facts).detail], ["No check has ever run.", null]);
  const ran = sourcesSummary("reverify", { ...facts, pipelineRan: true, drifts: 1 });
  assert.deepEqual([ran.figure, ran.line, ran.detail], ["1", "of 2 trusted sources carry a recorded check", "1 material drift is on record."]);
});

test("the Ledger pages state their figure, and analytics never claims the editor", async () => {
  const { activitySummary, analyticsSummary, dayLabel, shares } = await import("../lib/deskLedger");
  assert.deepEqual([activitySummary(2).line, activitySummary(2).quiet], ["searches the atlas could not answer", false]);
  assert.deepEqual([activitySummary(0).line, activitySummary(0).quiet, activitySummary(0).detail], ["No unanswered search is on record.", true, null]);
  const a = analyticsSummary({ counts: { today: 1, last7: 9, last30: 500 }, truncated: true, daily: [], topPaths: [] });
  assert.deepEqual([a.figure, a.line, a.quiet, a.detail], ["1", "pageview today", true, "9 in the last 7 days, 500 or more in the last 30."]);
  assert.equal(analyticsSummary({ counts: { today: 0, last7: 0, last30: 0 }, truncated: false, daily: [], topPaths: [] }).line, "No pageview today.");
  assert.deepEqual([dayLabel("2026-12-08"), dayLabel("2026-12-07T23:30:00Z"), dayLabel("soon")], ["8 Dec", "7 Dec", "soon"]);
  assert.deepEqual(shares([{ n: 5 }, { n: 10 }, { n: 0 }]).map(r => r.share), [0.5, 1, 0]);
  assert.deepEqual(shares([{ n: 0 }]).map(r => r.share), [0]);
});

test("the prompt registry lists every prompt, names the one in force and says which has none", async () => {
  const { promptRows, promptsSummary, recordDay } = await import("../lib/deskPrompts");
  const v = (id: number, prompt_key: any, version: number, created_at: string) => ({ id, prompt_key, version, body: "x", notes: null, created_at, created_by: null });
  const versions = [v(1, "onboarding", 1, "2026-09-10T09:00:00Z"), v(2, "onboarding", 2, "2026-09-13T21:00:00Z"), v(3, "proposal", 1, "2026-09-10T09:00:00Z")];
  const rows = promptRows(versions);
  assert.equal(rows.length, 5);
  const onboarding = rows.find(r => r.key === "onboarding")!;
  assert.deepEqual([onboarding.current?.version, onboarding.earlier.map(e => e.version)], [2, [1]]);
  const s = promptsSummary(versions);
  assert.deepEqual([s.figure, s.line, s.quiet], ["2", "prompts steer the agents", true]);
  assert.equal(s.detail, "3 have no version yet. Last change: Onboarding (claim a task & deliver evidence), 13 Sep 2026.");
  assert.deepEqual([promptsSummary([]).line, recordDay("soon")], ["No prompt is on record.", "soon"]);
});

test("the people pages report, and only an overdue claim asks for a hand", async () => {
  const { humansSummary, agentsSummary, claimsSummary, claimOverdue } = await import("../lib/deskPeople");
  const st = (status: string) => ({ contributor_id: 1, handle: "h", rank: "deckhand", status, has_key: true, created_at: null, approvals: 0, rejections: 0, passed_curator: 0, reviews_given: 0 });
  const human = (contributor: any) => ({ principal_id: 1, email: null, display_name: null, created_at: "", contributor, agents: [] });
  const h = humansSummary([human(st("active")), human(st("suspended")), human(null)]);
  assert.deepEqual([h.figure, h.line, h.detail, h.quiet], ["3", "people have an account", "2 contribute under a handle, 1 is suspended.", true]);
  assert.equal(humansSummary([]).line, "No human account yet.");
  const agent = (status: string, is_internal: boolean, humans: any[]) => ({ contributor: st(status), agent_account: null, is_internal, humans });
  const a = agentsSummary([agent("active", false, []), agent("suspended", false, [{}]), agent("active", true, [])]);
  assert.deepEqual([a.figure, a.line, a.detail], ["3", "agents contribute", "1 has no human linked, 1 is suspended."]);
  const now = Date.parse("2026-12-08T12:00:00Z"), claim = (claimed_at: string | null) => ({ id: 1, title: "t", claimed_at }) as any;
  assert.deepEqual([claimOverdue(claim(null), now, 3), claimOverdue(claim("2026-12-07T12:00:00Z"), now, 3), claimOverdue(claim("2026-12-01T12:00:00Z"), now, 3)], [true, false, true]);
  const late = claimsSummary([claim("2026-12-01T12:00:00Z"), claim("2026-12-08T10:00:00Z")], now, 3);
  assert.deepEqual([late.figure, late.line, late.quiet], ["1", "claim is overdue", false]);
  const calm = claimsSummary([claim("2026-12-08T10:00:00Z")], now, 3);
  assert.deepEqual([calm.figure, calm.line, calm.quiet], ["1", "piece of work is taken", true]);
  assert.deepEqual([claimsSummary([], now, 3).line, claimsSummary([], now, 3).detail], ["Nothing is taken.", null]);
});

test("Review & publish opens with the drafts ready for a decision and its three lanes", async () => {
  const { workspaceSummary } = await import("../lib/deskSubmissions");
  const s = workspaceSummary({ drafts: 4, ready: 1, published: 18 });
  assert.deepEqual([s.figure, s.line, s.quiet], ["1", "draft is ready for your decision", false]);
  assert.deepEqual(s.lanes.map(l => [l.key, l.count]), [["drafts", "4"], ["ready", "1"], ["published", "18"]]);
  const none = workspaceSummary({ drafts: 0, ready: 0, published: null });
  assert.deepEqual([none.line, none.quiet, none.lanes[2].count], ["No draft is ready for your decision.", true, "—"]);
});
