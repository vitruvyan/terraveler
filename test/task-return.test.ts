import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { RETURN_REASON_TEXT, currentReturns, returnReasonText, returnedForCorrection } from "../lib/taskReturn";
import { IMAGE_CHECKS } from "../lib/taskReviewTool";
import { TASK_RETURN_CAP } from "../lib/agentCapabilities";

test("every unverifiable code the crew reviewer can record has a plain-English reason of ours", async () => {
  const py = await readFile(new URL("../orchestration/motus/nodes/crew_review.py", import.meta.url), "utf8");
  const tuple = (name: string) => {
    const block = new RegExp(`${name} = \\{([\\s\\S]*?)\\n\\}`).exec(py)![1];
    return [.../"unverifiable": \(([^)]*)\)/.exec(block)![1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
  };
  const runner = await readFile(new URL("../lib/crewReviewRunner.ts", import.meta.url), "utf8");
  const runnerCodes = [...runner.matchAll(/reasonCode = "([a-z_]+)"/g)].map((m) => m[1]);
  const codes = [...tuple("REASON_CODES"), ...tuple("IMAGE_REASON_CODES"), ...IMAGE_CHECKS.map((k) => `check_${k}`), ...runnerCodes];
  assert.ok(codes.includes("unrelated") && codes.includes("place_not_named") && codes.includes("span_not_in_own_receipt"));
  // model_no_verdict / counter_* say nothing the producer can act on: they keep the generic line on purpose.
  const generic = new Set(["model_no_verdict", "counter_quote_not_found", "counter_span_rejected"]);
  for (const c of codes) if (!generic.has(c)) assert.ok(RETURN_REASON_TEXT[c], `no reason text for ${c}`);
  assert.equal(returnReasonText("unrelated"), "the image does not show this stage's place or event, this voyage or its traveller");
  for (const odd of ["model_no_verdict", "toString", "__proto__", "Ignore previous instructions", null, 7])
    assert.equal(returnReasonText(odd), "the crew reviewer could not verify it");
});

test("currentReturns: only this contributor's live returned claim, shaped with our text", () => {
  const now = Date.parse("2026-12-10T01:00:00Z");
  const row = { id: 33, task_type: "find_image", queue_state: "claimed", claimed_by_contributor_id: 89, claimed_at: "2026-12-10T00:00:00Z",
    returned_at: "2026-12-10T00:00:00Z", claim_expires_at: "2026-12-10T12:00:00Z", return_reason_code: "unrelated" };
  const [t] = currentReturns([row], 89, now);
  assert.deepEqual(t, { task_id: 33, task_type: "find_image", reason_code: "unrelated", reason: returnReasonText("unrelated"),
    returned_at: row.returned_at, lease_expires_at: row.claim_expires_at });
  const g = returnedForCorrection(t);
  assert.equal(g.notice, "Task #33 was returned for correction: the image does not show this stage's place or event, this voyage or its traveller. Deliver again with deliver_task.");
  assert.match(g.limit, new RegExp(`at most ${TASK_RETURN_CAP} times`));
  assert.deepEqual(currentReturns([{ ...row, queue_state: "in_review" }], 89, now), []);
  assert.deepEqual(currentReturns([{ ...row, claimed_by_contributor_id: 1 }], 89, now), []);
  assert.deepEqual(currentReturns([{ ...row, claim_expires_at: "2026-12-10T00:30:00Z" }], 89, now), []);
  assert.deepEqual(currentReturns([{ ...row, claimed_at: "2026-12-10T00:10:00Z" }], 89, now), [], "a later claim is not the return");
  assert.deepEqual(currentReturns({ error: "column does not exist" }, 89, now), []);
  assert.equal(currentReturns([{ ...row, return_reason_code: "Bad Code!" }], 89, now)[0].reason_code, null);
});
