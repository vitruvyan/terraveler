import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMISSION_NOTE, sendPlace, sendWithdraw, type Send, type VerdictBody } from "../lib/deskVoyageWrite";

/* Every answer here is simulated: `send` is a function in this file. Nothing
   reaches a network, and no task can be opened by running these. */

function answering(status: number, json: any) {
  const sent: VerdictBody[] = [];
  const send: Send = async (body) => { sent.push(body); return { status, json }; };
  return { send, sent };
}

test("Place it here sends the place verdict with the idea's field, and reads a task placement", async () => {
  const { send, sent } = answering(200, { ok: true, placement: { route: "task", task_id: 60, task_state: "open", step: "task_open" } });
  const out = await sendPlace(send, 115, { field: "plate" });
  assert.deepEqual(sent, [{ submission_id: 115, verdict: "place", field: "plate" }]);
  assert.deepEqual(out, { kind: "placed", route: "task", taskId: 60, reread: true, message: "Idea #115 is placed, and task #60 is open for it. It is not online yet." });
});

test("an idea that names no field is sent without one: the backend chooses", async () => {
  const { send, sent } = answering(200, { ok: true, placement: { route: "commission", task_id: null } });
  const out = await sendPlace(send, 107, { field: null });
  assert.deepEqual(sent, [{ submission_id: 107, verdict: "place" }]);
  assert.equal(out.kind, "placed");
  assert.equal(out.kind === "placed" && out.route, "commission");
  assert.ok(out.message.endsWith(COMMISSION_NOTE));
});

test("Replace it sends mode replace, and the answer says it is a commission that waits for the editor", async () => {
  const { send, sent } = answering(200, { ok: true, placement: { route: "commission", task_id: null, step: "placed" } });
  const out = await sendPlace(send, 9006, { field: "plate", mode: "replace" });
  assert.deepEqual(sent, [{ submission_id: 9006, verdict: "place", field: "plate", mode: "replace" }]);
  assert.equal(out.message, "Idea #9006 is placed as a commission. The newsroom writes a draft, the draft waits for your decision, and nothing goes online on its own.");
  assert.equal(out.reread, true);
});

test("a filled slot records nothing and asks for no second read", async () => {
  const out = await sendPlace(answering(409, { error: "slot_filled", reason: "slot_filled", submission_id: 115 }).send, 115, { field: "plate" });
  assert.deepEqual(out, { kind: "slot_filled", reread: false, message: "This stage already has a plate. Nothing was recorded." });
});

test("503: the migration is missing, said in plain words", async () => {
  for (const json of [{ error: "placements_not_installed", reason: "placements_not_installed" }, {}]) {
    const out = await sendPlace(answering(503, json).send, 115, { field: "plate" });
    assert.equal(out.kind, "refused");
    assert.equal(out.message, "Placements are not installed on the data plane yet (the editorial_placements migration). Nothing was recorded.");
    assert.equal(out.reread, false);
  }
  const back = await sendWithdraw(answering(503, { reason: "placements_not_installed" }).send, 115, "wrong portrait");
  assert.match(back.message, /not installed/);
});

test("every refusal the backend names has a sentence, and none is shown raw", async () => {
  const reasons = ["already_placed", "withdrawn", "idea_closed", "not_stage_bound", "not_an_idea", "unknown_stage", "proposer_inactive", "already_dispatched",
    "task_closed", "task_not_gap_fill", "task_stage_moved"];
  for (const reason of reasons) {
    const out = await sendPlace(answering(409, { error: reason, reason }).send, 115, { field: "plate" });
    assert.equal(out.kind, "refused", reason);
    if (reason.includes("_")) assert.doesNotMatch(out.message, new RegExp(reason), reason);
    assert.notEqual(out.message, reason);
    assert.ok(out.message.length > 30, reason);
  }
  /* A state that may have changed under the page is read again. */
  assert.equal((await sendPlace(answering(409, { reason: "already_placed" }).send, 115)).reread, true);
  assert.equal((await sendPlace(answering(409, { reason: "task_closed" }).send, 115)).reread, false);
  /* A task refusal the page has no sentence for still says it is the task, and that nothing was recorded. */
  assert.equal((await sendPlace(answering(409, { reason: "task_frozen" }).send, 115)).message, "This stage's task does not allow it (task_frozen). Nothing was recorded.");
});

test("a signed-out session, a server error and a dropped connection are told apart", async () => {
  const out401 = await sendPlace(answering(401, { error: "not signed in" }).send, 115);
  assert.match(out401.message, /session has ended/);
  assert.equal(out401.reread, false);
  /* A 500 can follow a write that went through: the page does not claim either way, and reads again. */
  const out500 = await sendPlace(answering(500, { error: "rpc editorial_place_idea: 500" }).send, 115);
  assert.match(out500.message, /It may have been recorded/);
  assert.equal(out500.reread, true);
  const dropped = await sendPlace(async () => { throw new Error("network"); }, 115);
  assert.match(dropped.message, /could not confirm/);
  assert.equal(dropped.reread, true);
});

test("Withdraw needs a reason before anything is sent, then sends the withdraw verdict", async () => {
  const none = answering(200, { ok: true });
  const empty = await sendWithdraw(none.send, 115, "   ");
  assert.equal(empty.kind, "refused");
  assert.deepEqual(none.sent, []);
  const { send, sent } = answering(200, { ok: true, placement: { ok: true } });
  const out = await sendWithdraw(send, 115, " wrong portrait ");
  assert.deepEqual(sent, [{ submission_id: 115, verdict: "withdraw", note: "wrong portrait" }]);
  assert.deepEqual(out, { kind: "withdrawn", reread: true, message: "The placement of idea #115 is withdrawn. A task already open for it stays open for the atlas." });
  const gone = await sendWithdraw(answering(404, { reason: "not_placed" }).send, 115, "x");
  assert.match(gone.message, /no placement to withdraw/);
});
