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
    { id: 2, topic_id: 3, state: "researching", revision: 1, current_task_id: 11, attention_reason: null },
    { id: 1, topic_id: 2, state: "awaiting-editor", revision: 1, current_task_id: 10, attention_reason: null },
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
  const data = await readDeskHome(reader(full), catalogue);
  assert.deepEqual(data.errors, []);
  assert.deepEqual(data.decisions!.map(d => `${d.kind}:${d.id}`).sort(), [
    "appeal:submission-8", "brief:project-1", "draft:project-2", "source:source-14", "verdict:submission-10", "verdict:submission-7"]);
  const by = Object.fromEntries(data.decisions!.map(d => [d.id, d]));
  assert.equal(by["submission-8"].waiting_since, "2026-12-04T19:00:00Z", "an appeal waits from the appeal, not from the submission");
  assert.equal(by["submission-8"].title, "Batavia");
  assert.match(by["submission-8"].record, /appealed by tupaia/);
  assert.equal(by["source-14"].title, "archive.org");
  assert.equal(by["source-14"].waiting_since, "2026-12-05T03:00:00Z");
  assert.equal(by["project-2"].waiting_since, "2026-12-04T07:30:00Z");
  assert.equal(data.proposed, 1, "a contribution still in peer review is proposed, not the editor's");
});

test("works are the projects the crew is moving, and the crew is read by name", async () => {
  const data = await readDeskHome(reader(full), catalogue);
  assert.deepEqual(data.works!.map(w => [w.id, w.stage, w.running]), [[3, "research", 1]]);
  const crew = Object.fromEntries(data.crew!.map(c => [c.key, c]));
  assert.equal(crew.history.running, 1);
  assert.equal(crew.history.last, null, "no result on record is a finding");
  assert.deepEqual(crew.diary.last, { at: "2026-12-04T07:30:00Z", what: "The wreck of the Batavia" });
  assert.deepEqual(data.gateway, { status: "ready", models: 2 });
  assert.ok(data.published! > 0);
});

test("a queue that is only partly read is not shown as a queue", async () => {
  const data = await readDeskHome(reader({ ...full, source_proposals: Error("down"), editorial_results: Error("down") }), catalogue);
  assert.deepEqual(data.errors, ["Agent results", "Source proposals"]);
  assert.equal(data.decisions, null);
  assert.equal(data.proposed, 1);
  assert.equal(data.crew![0].last, undefined, "unread is not the same as none");
});

test("an empty desk is read as empty, not as a failure", async () => {
  const data = await readDeskHome(reader({ ...full, editorial_topics: [], submissions: [], source_proposals: [], editorial_results: [] }), catalogue);
  assert.deepEqual(data.errors, []);
  assert.deepEqual(data.decisions, []);
  assert.deepEqual(data.works, []);
  assert.equal(data.proposed, 0);
});
