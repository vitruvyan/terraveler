// The crew reads a whole voyage draft (lib/voyageReview.ts): own reads of the sources, two judgements, one record.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VOYAGE_REVIEW_CODES, mergeFlags, parseRead, runVoyageReview, voyageReviewRequestId } from "../lib/voyageReview";
import { RETURN_REASON_TEXT } from "../lib/taskReturn";

const CID = "11111111-1111-4111-8111-111111111111", URL_OK = "https://en.wikisource.org/wiki/Voyage";
const stage = (id: number, text = "we anchored at Taiti") => ({ task_id: id, delivery_id: id * 10, contract: { waypoint_seq: id },
  evidence: { items: [{ kind: "draft-paragraph", text: "prose", passages: [{ consultation_id: CID, url: URL_OK, text }] }] } });
const reviewer = { contributor_id: 2, handle: "terraveler-reviewer", rank: "deckhand", model: "gpt-5.5", agent_account_id: 2 };

function world(o: { stages?: any[]; reads?: any[]; own?: any; refusal?: string } = {}) {
  const rpcs: any[] = [], judged: any[] = [], replies = [...(o.reads ?? [{ route: "read", flagged: [] }, { route: "read", flagged: [] }])];
  let fetches = 0;
  return { rpcs, judged, fetches: () => fetches, ports: { carta: "0.12",
    sb: async () => [{ arguments: { kind: "wikisource", lang: "en" } }],
    rpc: async (n: string, a: any) => { rpcs.push([n, a]);
      if (n === "editorial_voyage_drafts_ready") return [{ draft_id: 3, voyage: "v", title: "V", returns: 0, stages: o.stages ?? [stage(1), stage(2)] }];
      if (n === "editorial_review_refusal") return o.refusal ?? null;
      if (n === "editorial_voyage_review_begin") return { started: true };
      return n === "editorial_record_voyage_review" ? { outcome: a.p_findings.length ? "returned" : "accepted" } : {}; },
    fetchOwnReceipt: async () => { fetches++; if (o.own instanceof Error) throw o.own; return o.own === undefined ? { consultation_id: "own", url: URL_OK, text: "Then we anchored at Taiti in the bay." } : o.own; },
    judge: async (r: any) => { judged.push(r); const x = replies.shift(); if (x instanceof Error) throw x; return x; } } };
}
const recorded = (w: ReturnType<typeof world>) => w.rpcs.find((x) => x[0] === "editorial_record_voyage_review")?.[1];
const failed = (w: ReturnType<typeof world>) => w.rpcs.find((x) => x[0] === "editorial_voyage_review_failed")?.[1].p_reason_code;

test("clean voyage: one source read, two judgements, accepted", async () => {
  const w = world(), r = await runVoyageReview(w.ports as any, reviewer);
  assert.equal(r[0].outcome, "accepted"); assert.equal(w.fetches(), 1);
  assert.deepEqual(w.judged.map((j) => j.read), ["facts", "style"]);
  assert.match(w.judged[0].stages[0].paragraphs[0].passages[0].context, /in the bay/); assert.equal(w.judged[0].stages[0].paragraphs[0].passages[0].url, URL_OK);
  assert.deepEqual(recorded(w).p_delivery_ids, [10, 20]); assert.deepEqual(recorded(w).p_findings, []);
});

test("flags of the three checks are merged into one verdict", async () => {
  const w = world({ stages: [stage(1), stage(2, "words the source never had")],
    reads: [{ route: "read", flagged: [{ task_id: 2, codes: ["wrong_date"] }] }, { route: "read", flagged: [{ task_id: 1, codes: ["unclear_prose"] }] }] });
  await runVoyageReview(w.ports as any, reviewer);
  assert.deepEqual(recorded(w).p_findings, [{ task_id: 1, codes: ["unclear_prose"] }, { task_id: 2, codes: ["passage_not_in_source", "wrong_date"] }]);
});

test("the ship's own failures record nothing against the draft", async () => {
  for (const [o, code] of [[{ own: new Error("503") }, "source_fetch_failed"], [{ reads: [new Error("quota")] }, "model_call_failed"],
    [{ reads: [{ route: "human" }] }, "model_no_verdict"], [{ refusal: "You proposed this voyage" }, "reviewer_not_independent"]] as const) {
    const w = world(o as any), r = await runVoyageReview(w.ports as any, reviewer);
    assert.equal(r[0].action, "left_open"); assert.equal(recorded(w), undefined); assert.equal(failed(w), code);
  }
  const w = world({ own: new Error("503") }); await runVoyageReview(w.ports as any, reviewer, { dryRun: true });
  assert.equal(failed(w), undefined); assert.ok(!w.rpcs.some((x) => /begin/.test(x[0])));
});

test("a read is taken only whole and from its own vocabulary; the request id depends on the deliveries", () => {
  assert.equal(parseRead({ route: "read", flagged: [{ task_id: 9, codes: ["wrong_date"] }] }, "facts", [1]), null);
  assert.equal(parseRead({ route: "read", flagged: [{ task_id: 1, codes: ["unclear_prose"] }] }, "facts", [1]), null);
  assert.deepEqual(mergeFlags([{ task_id: 1, codes: ["a"] }], [{ task_id: 1, codes: ["a", "b"] }]), [{ task_id: 1, codes: ["a", "b"] }]);
  assert.equal(voyageReviewRequestId(3, [2, 1]), voyageReviewRequestId(3, [1, 2]));
  assert.notEqual(voyageReviewRequestId(3, [1, 2]), voyageReviewRequestId(3, [1, 4]));
  assert.match(voyageReviewRequestId(3, [1]), /^[A-Za-z0-9_-]{16,100}$/);
});

test("the codes match the Python node, and each has its sentence", () => {
  const py = readFileSync(join(__dirname, "../orchestration/motus/nodes/voyage_review.py"), "utf8");
  for (const [read, codes] of Object.entries(VOYAGE_REVIEW_CODES)) {
    const block = new RegExp(`"${read}": \\(([^)]*)\\)`).exec(py)![1];
    assert.deepEqual([...block.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]), [...codes]);
    for (const c of codes) assert.ok(RETURN_REASON_TEXT[c], c);
  }
});
