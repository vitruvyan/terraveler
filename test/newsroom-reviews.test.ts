import test from "node:test";
import assert from "node:assert/strict";
import { namedReviews, newsroomReviewsFor } from "../lib/newsroomReviews";

const payload = (reviews: unknown, topic: unknown = 10) => ({ provenance: { dossier: { topic_id: topic }, reviews } });

const fakeRead = (tasks: any[], results: any[]) => async (_m: "GET", path: string) =>
  path.startsWith("editorial_tasks") ? tasks : path.startsWith("editorial_results") ? results : [];

test("namedReviews reads task ids and topic, refuses a malformed provenance", () => {
  assert.deepEqual(namedReviews(payload([{ task_id: 716 }, { task_id: "717" }, { task_id: 716 }, { task_id: -1 }])), { topic_id: 10, task_ids: [716, 717] });
  assert.equal(namedReviews(payload([{ task_id: 716 }], "x")), null);
  assert.equal(namedReviews(payload([])), null);
  assert.equal(namedReviews({}), null);
});

test("newsroom reviews come from the database, not the payload's verdicts", async () => {
  const tasks = [
    { id: 716, topic_id: 10, role: "reviewer" },
    { id: 717, topic_id: 10, role: "reviewer" },
    { id: 718, topic_id: 99, role: "reviewer" },   // another topic: not this dossier
    { id: 719, topic_id: 10, role: "writer" },     // not a reviewer
  ];
  const results = [
    { task_id: 716, created_at: "t1", result: { kind: "review", verdict: "changes-requested", issues: ["miscited", 3], candidate: { agent_key: "agent-copy-editor" } } },
    { task_id: 717, created_at: "t2", result: { kind: "review", verdict: "ready-for-editor", issues: [] } },
    { task_id: 718, created_at: "t3", result: { kind: "review", verdict: "ready-for-editor", issues: [] } },
    { task_id: 719, created_at: "t4", result: { kind: "draft" } },
  ];
  const sub = { id: 114, payload: payload([716, 717, 718, 719, 720].map((task_id) => ({ task_id, verdict: "ready-for-editor" }))) };
  const got = (await newsroomReviewsFor(fakeRead(tasks, results), [sub])).get(114)!;
  assert.deepEqual(got.map((r) => [r.task_id, r.verdict, r.newsroom_verdict]), [[716, "refute", "changes-requested"], [717, "confirm", "ready-for-editor"]]);
  assert.deepEqual(got[0].findings, ["miscited"]);
  assert.equal(got[0].reviewer.handle, "newsroom reviewer · agent-copy-editor");
});

test("an unreadable database means no newsroom reviews, never a clean dossier", async () => {
  const boom = async () => { throw new Error("down"); };
  const got = await newsroomReviewsFor(boom, [{ id: 1, payload: payload([{ task_id: 5 }]) }]);
  assert.equal(got.size, 0);
});

test("the verdict guard counts newsroom reviews: two change requests block approval", async (t) => {
  process.env.POSTGREST_URL = "https://data.example.com";
  process.env.POSTGREST_SERVICE_KEY = "svc";
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const patched: string[] = [];
  globalThis.fetch = async (input: any, init?: any) => {
    const url = typeof input === "string" ? input : input.url;
    if ((init?.method ?? "GET") !== "GET") patched.push(url);
    const body = url.includes("/submissions?") ? [{ status: "human-review", type: "waypoint-enrichment", contributor_id: 5, payload: payload([{ task_id: 716 }, { task_id: 717 }]) }]
      : url.includes("/reviews?") ? []
      : url.includes("/editorial_tasks?") ? [{ id: 716, topic_id: 10, role: "reviewer" }, { id: 717, topic_id: 10, role: "reviewer" }]
      : url.includes("/editorial_results?") ? [716, 717].map((task_id) => ({ task_id, created_at: "t", result: { kind: "review", verdict: "changes-requested", issues: ["x"] } }))
      : [];
    return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body } as any;
  };
  const { resolveVerdict } = await import("../lib/deskVerdict");
  const r = await resolveVerdict(114, "approve");
  assert.equal(r.ok, false);
  assert.equal((r as any).reviews, 2);
  assert.equal((r as any).refutations, 2);
  assert.equal(patched.length, 0, "nothing written when the dossier blocks");
});
