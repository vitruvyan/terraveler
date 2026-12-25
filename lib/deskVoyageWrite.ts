/* The editor's three decisions on a voyage page, sent to the backend.
 *
 * POST /api/desk/verdict (docs/DESK_PLACEMENTS.md):
 *   place     {submission_id, verdict: "place", field?}                  "Place it here"
 *   replace   {submission_id, verdict: "place", field, mode: "replace"}  "Replace it"
 *   withdraw  {submission_id, verdict: "withdraw", note}                 "Withdraw placement"
 *
 * The backend decides; this only sends and reads the answer. Every answer the
 * route can give is turned into one outcome and one sentence for the editor,
 * so a refusal is never a raw word on the page. `send` is injected: the tests
 * answer in its place and nothing is written anywhere.
 *
 * `reread` tells the page to read the voyage again: after a decision that was
 * recorded, and after any answer that leaves it unknown whether it was.
 */
import type { StageField } from "./deskVoyage";

export type VerdictBody = { submission_id: number; verdict: "place" | "withdraw"; field?: StageField; mode?: "replace"; note?: string };
export type Send = (body: VerdictBody) => Promise<{ status: number; json: any }>;

export type WriteOutcome =
  | { kind: "placed"; route: "task" | "commission"; taskId: number | null; message: string; reread: true }
  | { kind: "slot_filled"; message: string; reread: false }
  | { kind: "withdrawn"; message: string; reread: true }
  | { kind: "refused"; reason: string; message: string; reread: boolean };

const FIELD_NAME: Record<StageField, string> = { narration: "narration", quotation: "quotation", plate: "plate" };

/** What a commission is, in the words the page uses everywhere it offers one. */
export const COMMISSION_NOTE = "The newsroom writes a draft, the draft waits for your decision, and nothing goes online on its own.";

const REFUSALS: Record<string, { message: string; reread?: boolean }> = {
  placements_not_installed: { message: "Placements are not installed on the data plane yet (the editorial_placements migration). Nothing was recorded." },
  already_placed: { message: "This idea is already placed. The page has been read again.", reread: true },
  withdrawn: { message: "This idea's placement was withdrawn, and a withdrawal is final: it cannot be placed again.", reread: true },
  idea_closed: { message: "This idea is closed and can no longer be placed.", reread: true },
  not_stage_bound: { message: "This idea names no stage, so it has no slot to take." },
  not_an_idea: { message: "This is not an idea, so it cannot be placed." },
  unknown_stage: { message: "The stage this idea names is not in the voyage any more." },
  proposer_inactive: { message: "The account that proposed this idea is no longer active. Nothing was recorded." },
  already_dispatched: { message: "The dispatcher has already carried this idea out another way, so it cannot become a revision." },
  task_closed: { message: "This stage's task is closed, and a stage has one task only. Nothing was recorded." },
  task_not_gap_fill: { message: "This stage's task belongs to a draft, not to an empty field. Nothing was recorded." },
  task_stage_moved: { message: "This stage's task was opened before the stage was renumbered. Nothing was recorded." },
  not_placed: { message: "This idea has no placement to withdraw. The page has been read again.", reread: true },
};

function refusal(status: number, json: any): WriteOutcome {
  const reason = String(json?.reason ?? json?.error ?? "");
  const known = REFUSALS[reason];
  if (known) return { kind: "refused", reason, message: known.message, reread: known.reread ?? false };
  if (status === 401) return { kind: "refused", reason: "signed_out", message: "Your session has ended. Sign in to the Desk again; nothing was recorded.", reread: false };
  if (status === 503) return { kind: "refused", reason: "unavailable", message: REFUSALS.placements_not_installed.message, reread: false };
  if (reason.startsWith("task_")) return { kind: "refused", reason, message: `This stage's task does not allow it (${reason}). Nothing was recorded.`, reread: false };
  if (status >= 500 || status === 0) {
    return { kind: "refused", reason: reason || "unknown", reread: true,
      message: "The Desk could not confirm this decision. It may have been recorded: the page has been read again, so check the stage before trying once more." };
  }
  return { kind: "refused", reason: reason || "refused", message: `The Desk refused this decision${reason ? ` (${reason})` : ""}. Nothing was recorded.`, reread: false };
}

async function ask(send: Send, body: VerdictBody): Promise<{ status: number; json: any }> {
  try { return await send(body); } catch { return { status: 0, json: {} }; }
}

/** "Place it here", or "Replace it" with `mode: "replace"`. The field is sent only where the idea names one. */
export async function sendPlace(send: Send, ideaId: number, opts: { field?: StageField | null; mode?: "replace" } = {}): Promise<WriteOutcome> {
  const body: VerdictBody = { submission_id: ideaId, verdict: "place" };
  if (opts.field) body.field = opts.field;
  if (opts.mode) body.mode = opts.mode;
  const { status, json } = await ask(send, body);
  if (status >= 200 && status < 300 && json?.ok) {
    const route = json.placement?.route === "commission" ? "commission" : "task";
    const taskId = Number.isSafeInteger(Number(json.placement?.task_id)) && Number(json.placement?.task_id) > 0 ? Number(json.placement.task_id) : null;
    return { kind: "placed", route, taskId, reread: true,
      message: route === "commission" ? `Idea #${ideaId} is placed as a commission. ${COMMISSION_NOTE}`
        : `Idea #${ideaId} is placed${taskId ? `, and task #${taskId} is open for it` : ""}. It is not online yet.` };
  }
  if ((json?.reason ?? json?.error) === "slot_filled") {
    const what = opts.field ? FIELD_NAME[opts.field] : "field";
    return { kind: "slot_filled", reread: false, message: `This stage already has a ${what}. Nothing was recorded.` };
  }
  return refusal(status, json);
}

/** "Withdraw placement". The backend keeps the reason in the audit, so one is required before anything is sent. */
export async function sendWithdraw(send: Send, ideaId: number, note: string): Promise<WriteOutcome> {
  const why = note.trim();
  if (!why) return { kind: "refused", reason: "no_note", message: "Say why in a few words: the reason is kept in the audit.", reread: false };
  const { status, json } = await ask(send, { submission_id: ideaId, verdict: "withdraw", note: why });
  if (status >= 200 && status < 300 && json?.ok) {
    return { kind: "withdrawn", reread: true, message: `The placement of idea #${ideaId} is withdrawn. A task already open for it stays open for the atlas.` };
  }
  return refusal(status, json);
}

/** The browser's sender. The session cookie goes with it; nothing else does. */
export const browserSend: Send = async (body) => {
  const r = await fetch("/api/desk/verdict", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
