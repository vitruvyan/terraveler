import test from "node:test";
import assert from "node:assert/strict";
import { readDeskHome } from "../lib/deskHomeRead";

type Tables = Record<string, any[] | Error>;
const reader = (tables: Tables) => async (method: string, path: string) => {
  assert.equal(method, "GET", "the home page only reads");
  if (/offset=[1-9]/.test(path)) return [];
  const table = path.split("?")[0];
  const value = tables[table];
  if (value instanceof Error) throw value;
  if (!value) throw Error(`unexpected read: ${table}`);
  return value;
};
const LEDGER = { tasks: [
  { id: 40, task_type: "find_source", title: "Find the primary account", state: "in_review", created_at: "2026-12-01T00:00:00Z",
    voyage: { slug: "magellan" }, waypoint: { seq: 14, place: "Mactan" },
    delivery: { id: 9, delivered_at: "2026-12-03T10:00:00Z", by: { handle: "scribe", kind: "guest", rank: "deckhand" } },
    review: { task_id: 41, verdict: "unverifiable", reviewed_at: "2026-12-04T10:00:00Z", reviewer: { handle: "terraveler-reviewer", kind: "crew", rank: null } },
    needs_editor: true, needs_editor_reason: "unverifiable_three_rounds", needs_editor_reasons: ["unverifiable_three_rounds", "returned_twice"] },
  { id: 39, task_type: "find_source", title: null, state: "claimed", created_at: "2026-12-01T00:00:00Z", voyage: null, waypoint: null,
    claimed_by: { handle: "idle", kind: "guest", rank: "cabin-boy" }, lease_expires_at: "2026-12-02T00:00:00Z",
    needs_editor: true, needs_editor_reason: "claim_past_ttl", needs_editor_reasons: ["claim_past_ttl"] },
], next_cursor: null };
const WORKERS = [{ worker_id: "editorial-a", roles: ["research"], last_seen_at: "2026-12-05T09:00:00Z", code_sha: "abc1234" }];
type Rpcs = { ledger?: any; workers?: any };
const rpcOf = ({ ledger = { tasks: [], next_cursor: null }, workers = WORKERS }: Rpcs = {}) => async (name: string) => {
  const value = name === "desk_task_ledger" ? ledger : name === "desk_worker_health" ? workers : Error(`unexpected rpc: ${name}`);
  if (value instanceof Error) throw value;
  return value;
};
const catalogue = async () => ({ status: "ready" as const, models: [{ id: "a" }, { id: "b" }] });
const full: Tables = {
  editorial_topics: [
    { id: 3, topic_key: "endurance", title: "The Endurance expedition", objective: "o" },
    { id: 2, topic_key: "batavia", title: "The wreck of the Batavia", objective: "o" },
    { id: 1, topic_key: "mali", title: "Ibn Battuta in Mali", objective: "o" },
  ],
  editorial_topic_submissions: [],
  editorial_tasks: [
    { id: 11, topic_id: 3, role: "research", state: "running", attempt: 1, editorial_specialist_assignments: [{ agent_key: "history", specialty: "history" }], editorial_task_agents: [] },
    { id: 10, topic_id: 2, role: "writer", state: "completed", attempt: 1, editorial_specialist_assignments: [], editorial_task_agents: [{ editorial_agent_versions: { name: "Diary writer", version: 1, model: "m" } }] },
  ],
  editorial_pipeline_runs: [
    { id: 2, topic_id: 3, state: "researching", revision: 1, current_task_id: 11, attention_reason: null, state_changed_at: "2026-12-05T01:00:00Z" },
    { id: 1, topic_id: 2, state: "awaiting-editor", revision: 1, current_task_id: 10, attention_reason: null, state_changed_at: "2026-12-04T09:15:00Z" },
  ],
  editorial_specialist_agents_current: [
    { agent_key: "diary", name: "Diary writer", role: "writer", model: "m", enabled: true, version: 1 },
    { agent_key: "history", name: "Historical reporter", role: "research", model: "m", enabled: true, version: 2 },
  ],
  editorial_results: [{ id: 5, task_id: 10, created_at: "2026-12-04T07:30:00Z" }],
  submissions: [
    { id: 7, type: "idea", target_voyage: null, status: "human-review", created_at: "2026-12-03T08:00:00Z", contributor_id: 1, title: "Cabeza de Vaca", meta_title: null },
    { id: 8, type: "new-voyage", target_voyage: "batavia", status: "appealed", created_at: "2026-12-01T08:00:00Z", contributor_id: 1, title: null, meta_title: "Batavia" },
    { id: 9, type: "new-voyage", target_voyage: "x", status: "peer-review", created_at: "2026-12-02T08:00:00Z", contributor_id: 2, title: "Quiet", meta_title: null },
    { id: 10, type: "new-voyage", target_voyage: "y", status: "submitted", created_at: "2026-12-02T09:00:00Z", contributor_id: 2, title: "Escalated", meta_title: null },
  ],
  audit_log: [
    { id: 1, submission_id: 8, actor: "contributor", action: "appeal", findings: null, created_at: "2026-12-04T19:00:00Z" },
    { id: 2, submission_id: 10, actor: "curator", action: "review", findings: [["ESCALATE", 0, "stage 2: unclear"]], created_at: "2026-12-02T10:00:00Z" },
  ],
  contributors: [{ id: 1, handle: "tupaia" }, { id: 2, handle: "other" }],
  source_proposals: [{ id: 14, target_url: "https://www.archive.org/details/book", proposed_by_actor_type: "agent", proposed_by_actor_id: 4, source_proposal_intents: [{ timestamp: "2026-12-05T04:05:00Z" }, { timestamp: "2026-12-05T03:00:00Z" }] }],
};

test("the queue gathers every kind of decision from the records", async () => {
  const data = await readDeskHome(reader(full), catalogue, rpcOf());
  assert.deepEqual(data.errors, []);
  assert.deepEqual(data.decisions!.map(d => `${d.kind}:${d.id}`).sort(), [
    "appeal:submission-8", "brief:projects-without-brief", "draft:project-2", "source:source-14", "verdict:submission-10", "verdict:submission-7"]);
  const by = Object.fromEntries(data.decisions!.map(d => [d.id, d]));
  assert.equal(by["submission-8"].waiting_since, "2026-12-04T19:00:00Z", "an appeal waits from the appeal, not from the submission");
  assert.equal(by["submission-8"].title, "Batavia");
  assert.match(by["submission-8"].record, /appealed by tupaia/);
  assert.equal(by["source-14"].title, "archive.org");
  assert.equal(by["source-14"].waiting_since, "2026-12-05T03:00:00Z");
  assert.equal(by["project-2"].waiting_since, "2026-12-04T09:15:00Z");
  assert.equal(data.proposed, 1, "a contribution still in peer review is proposed, not the editor's");
});

test("works are the projects the crew is moving, and the crew is read by name", async () => {
  const data = await readDeskHome(reader(full), catalogue, rpcOf());
  assert.deepEqual(data.works!.map(w => [w.id, w.stage, w.running]), [[3, "research", 1]]);
  const crew = Object.fromEntries(data.crew!.map(c => [c.key, c]));
  assert.equal(crew.history.running, 1);
  assert.equal(crew.history.last, null, "no result on record is a finding");
  assert.deepEqual(crew.diary.last, { at: "2026-12-04T07:30:00Z", what: "The wreck of the Batavia" });
  assert.deepEqual(data.gateway, { status: "ready", models: 2 });
  assert.ok(data.published! > 0);
});

test("a queue that is only partly read is not shown as a queue", async () => {
  const data = await readDeskHome(reader({ ...full, source_proposals: Error("down"), editorial_results: Error("down") }), catalogue, rpcOf());
  assert.deepEqual(data.errors, ["Agent results", "Source proposals"]);
  assert.equal(data.decisions, null);
  assert.equal(data.proposed, 1);
  assert.equal(data.crew![0].last, undefined, "unread is not the same as none");
});

test("an empty desk is read as empty, not as a failure", async () => {
  const data = await readDeskHome(reader({ ...full, editorial_topics: [], submissions: [], source_proposals: [], editorial_results: [] }), catalogue, rpcOf());
  assert.deepEqual(data.errors, []);
  assert.deepEqual(data.decisions, []);
  assert.deepEqual(data.works, []);
  assert.equal(data.proposed, 0);
});

test("the ledger's own exceptions join the queue, with the ledger's reason", async () => {
  const data = await readDeskHome(reader(full), catalogue, rpcOf({ ledger: LEDGER }));
  assert.deepEqual(data.errors, []);
  const by = Object.fromEntries(data.decisions!.map(d => [d.id, d]));
  assert.equal(by["task-40"].kind, "delivery");
  assert.equal(by["task-40"].waiting_since, "2026-12-04T10:00:00Z", "waits from the last review, not from the task");
  assert.match(by["task-40"].record, /task #40 · find_source · magellan · stop 14 · Mactan · in_review · delivered by scribe \(guest\) · returned_twice/);
  assert.equal(by["task-39"].kind, "claim");
  assert.equal(by["task-39"].waiting_since, "2026-12-02T00:00:00Z");
  assert.equal(by["task-39"].title, "find_source task #39");
  assert.deepEqual(data.workers, WORKERS);
});

test("real dates replace the approximations", async () => {
  const tables = { ...full, source_proposals: [{ ...(full.source_proposals as any[])[0], created_at: "2026-12-04T23:00:00Z" }] };
  const data = await readDeskHome(reader(tables), catalogue, rpcOf());
  const by = Object.fromEntries(data.decisions!.map(d => [d.id, d]));
  assert.equal(by["source-14"].waiting_since, "2026-12-04T23:00:00Z");
  assert.equal(by["project-2"].waiting_since, "2026-12-04T09:15:00Z", "a draft waits from the moment the project reached the editor");
});

test("an unread or partial ledger leaves no queue, and an unread heartbeat is said", async () => {
  const failed = await readDeskHome(reader(full), catalogue, rpcOf({ ledger: Error("down"), workers: Error("down") }));
  assert.equal(failed.decisions, null);
  assert.equal(failed.workers, null);
  assert.deepEqual(failed.errors, ["Task ledger", "Worker heartbeat"]);
  const partial = await readDeskHome(reader(full), catalogue, rpcOf({ ledger: { tasks: [], next_cursor: 12 } }));
  assert.equal(partial.decisions, null);
});

test("projects with no brief are one row, however many they are", async () => {
  const topics = [...(full.editorial_topics as any[]), { id: 4, topic_key: "tasman", title: "Tasman", objective: "o" }];
  const data = await readDeskHome(reader({ ...full, editorial_topics: topics }), catalogue, rpcOf());
  const briefs = data.decisions!.filter(d => d.kind === "brief");
  assert.equal(briefs.length, 1);
  assert.equal(briefs[0].title, "2 projects have no brief");
  assert.match(briefs[0].record, /#4 tasman/);
  assert.match(briefs[0].record, /#1 mali/);
});
