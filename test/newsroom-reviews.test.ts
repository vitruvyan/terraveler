import test from "node:test";
import assert from "node:assert/strict";
import { namedReviews, newsroomReviewsFor } from "../lib/newsroomReviews";

const payload = (reviews: unknown, topic: unknown = 10) => ({ provenance: { dossier: { topic_id: topic, result_ids: [900] }, reviews } });
const PIPELINE = 5;
const WRITERS = [{ id: 900, task_id: 700 }];

const fakeRead = (tasks: any[], results: any[]) => async (_m: "GET", path: string) =>
  path.startsWith("contributors") ? [{ id: PIPELINE }]
  : path.startsWith("editorial_tasks") ? tasks
  : path.startsWith("editorial_results?id=") ? WRITERS
  : path.startsWith("editorial_results") ? results : [];

test("namedReviews reads task ids and topic, refuses a malformed provenance", () => {
  assert.deepEqual(namedReviews(payload([{ task_id: 716 }, { task_id: "717" }, { task_id: 716 }, { task_id: -1 }])), { topic_id: 10, task_ids: [716, 717], writer_result_id: 900 });
  assert.equal(namedReviews({ provenance: { dossier: { topic_id: 10 }, reviews: [{ task_id: 716 }] } }), null, "no writer result: no binding");
  assert.equal(namedReviews(payload([{ task_id: 716 }], "x")), null);
  assert.equal(namedReviews(payload([])), null);
  assert.equal(namedReviews({}), null);
});

test("newsroom reviews come from the database, not the payload's verdicts", async () => {
  const tasks = [
    { id: 716, topic_id: 10, role: "reviewer", dependency_id: 700 },
    { id: 717, topic_id: 10, role: "reviewer", dependency_id: 700 },
    { id: 718, topic_id: 99, role: "reviewer", dependency_id: 700 },  // another topic: not this dossier
    { id: 719, topic_id: 10, role: "writer", dependency_id: 700 },    // not a reviewer
    { id: 721, topic_id: 10, role: "reviewer", dependency_id: 555 },  // reviewed another draft
    { id: 722, topic_id: 10, role: "reviewer", dependency_id: 700 },  // malformed confirm
  ];
  const results = [
    { task_id: 716, created_at: "t1", result: { kind: "review", verdict: "changes-requested", issues: ["miscited", 3], candidate: { agent_key: "agent-copy-editor" } } },
    { task_id: 717, created_at: "t2", result: { kind: "review", verdict: "ready-for-editor", issues: [] } },
    { task_id: 718, created_at: "t3", result: { kind: "review", verdict: "ready-for-editor", issues: [] } },
    { task_id: 719, created_at: "t4", result: { kind: "draft" } },
    { task_id: 721, created_at: "t5", result: { kind: "review", verdict: "ready-for-editor", issues: [] } },
    { task_id: 722, created_at: "t6", result: { kind: "review", verdict: "ready-for-editor", issues: ["open"] } },
  ];
  const sub = { id: 114, contributor_id: PIPELINE, payload: payload([716, 717, 718, 719, 720, 721, 722].map((task_id) => ({ task_id, verdict: "ready-for-editor" }))) };
  const got = (await newsroomReviewsFor(fakeRead(tasks, results), [sub])).get(114)!;
  assert.deepEqual(got.map((r) => [r.task_id, r.verdict, r.newsroom_verdict]), [[716, "refute", "changes-requested"], [717, "confirm", "ready-for-editor"]]);
  assert.deepEqual(got[0].findings, ["miscited"]);
  assert.equal(got[0].reviewer.handle, "newsroom reviewer · agent-copy-editor");
  const stranger = await newsroomReviewsFor(fakeRead(tasks, results), [{ ...sub, contributor_id: 77 }]);
  assert.equal(stranger.size, 0, "a payload by anyone but the newsroom carries no dossier");
});

test("an unreadable database means no newsroom reviews, never a clean dossier", async () => {
  const boom = async () => { throw new Error("down"); };
  const got = await newsroomReviewsFor(boom, [{ id: 1, contributor_id: PIPELINE, payload: payload([{ task_id: 5 }]) }]);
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
    const body = url.includes("/submissions?") ? [{ status: "human-review", type: "waypoint-enrichment", contributor_id: PIPELINE, payload: payload([{ task_id: 716 }, { task_id: 717 }]) }]
      : url.includes("/reviews?") ? []
      : url.includes("/contributors?") ? [{ id: PIPELINE }]
      : url.includes("/editorial_tasks?") ? [{ id: 716, topic_id: 10, role: "reviewer", dependency_id: 700 }, { id: 717, topic_id: 10, role: "reviewer", dependency_id: 700 }]
      : url.includes("/editorial_results?id=") ? WRITERS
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

test("a page of a painted world cannot be sent back: nobody would receive the request", async () => {
  const sent: string[] = [], before = globalThis.fetch;
  globalThis.fetch = (async (_u: string, init: any) => { sent.push(init?.method ?? "GET"); const body = [{ status: "human-review", type: "world-page", contributor_id: 1, payload: {} }]; return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body }; }) as any;
  const { resolveVerdict } = await import("../lib/deskVerdict"), r = await resolveVerdict(44, "changes");
  globalThis.fetch = before;
  assert.equal(r.ok, false); assert.equal((r as any).status, 409); assert.deepEqual(sent, ["GET"]);
});

test("a voyage drafted by Scribes carries the crew's whole-voyage review, found from the database alone", async () => {
  const read = (drafts: any[]) => async (_m: "GET", p: string): Promise<any> =>
    p.startsWith("editorial_voyage_drafts?") ? drafts : p.startsWith("editorial_voyage_draft_reviews?") ? [{ id: 9, draft_id: 3, model: "gpt-5.5", created_at: "2027-01-01" }] : [];
  const sub = { id: 44, contributor_id: 1, payload: { meta: { type: "new-voyage" }, provenance: { reviews: [{ task_id: "voyage-draft-review-9", verdict: "accepted" }] } } };
  assert.equal((await newsroomReviewsFor(read([{ id: 3, submission_id: 44 }]), [sub])).get(44)![0].verdict, "confirm");
  assert.equal((await newsroomReviewsFor(read([]), [sub])).size, 0, "what the payload claims is not a review");
  assert.equal((await newsroomReviewsFor(async () => { throw new Error("no such table"); }, [sub])).size, 0);
});
