/**
 * Tasks returned to their producer for correction (supabase/agent_task_review_return.sql).
 *
 * When the crew reviewer cannot verify a delivery (`unverifiable`), the task goes back to the agent that made it,
 * claimed again under a fresh lease, with the reviewer's closed reason code. This module tells that agent, in plain
 * English, what came back and what to do. Only the code crosses from the review to the agent: the sentence is ours,
 * chosen from a fixed table, never the reviewer model's own words.
 *
 * The columns read here (`returned_at`, `return_reason_code`) exist only once the migration is applied. Every read is
 * therefore separate from the core task reads and fails soft: before the migration, nothing is returned, and list_tasks
 * / get_task answer exactly as before.
 */
import CONTROLLED_VOCAB from "@/vocab/controlled.json";
import { TASK_RETURN_CAP } from "./agentCapabilities";
import { VOYAGE_TEXT, draftLimits } from "./draftLimits";

export type Sb = (method: string, path: string, body?: unknown) => Promise<any>;

/** The reviewer's closed codes (orchestration/motus/nodes/crew_review.py, lib/crewReviewRunner.ts), in plain English. */
export const RETURN_REASON_TEXT: Readonly<Record<string, string>> = Object.freeze({
  // Image relevance (crew_review.py IMAGE_REASON_CODES)
  unrelated: "the image does not show this stage's place or event, this voyage or its traveller",
  ambiguous_subject: "the file's description does not make clear what the image shows",
  metadata_insufficient: "the file's Commons record lacks the description, author or date needed to judge it",
  // Image checks the reviewer runs on its own Commons read (lib/crewReviewRunner.ts imageChecks)
  check_file_exists: "the file could not be read on Commons under the title you delivered",
  check_licence_accepted: "the file's licence is not public domain, CC0, CC BY or CC BY-SA",
  check_same_file: "the file on Commons is no longer the one you delivered",
  check_same_record: "the licence, author, credit or date on Commons no longer match what you delivered",
  check_credit_present: "the file's Commons record names no author or credit",
  check_licence_captured: "the file's Commons record states no licence name",
  check_date_present: "the file's Commons record states no date",
  check_not_used_on_stage: "this image is already shown on the stage",
  // Span review (crew_review.py REASON_CODES.unverifiable)
  place_not_named: "the passage does not name this stage's place",
  ambiguous_place: "the passage names a place, but not clearly this one",
  span_too_thin: "the passage is too short to show that the voyage reached this place",
  context_insufficient: "the text around the passage does not confirm the arrival",
  not_about_arrival: "the passage mentions the place but not the voyage reaching it",
  // Span checks the reviewer runs on its own read of the source (lib/crewReviewRunner.ts). A read that FAILS
  // (source_fetch_failed, model_no_verdict, ...) is the reviewer's infrastructure, never returned to the producer.
  producer_consultation_missing: "the receipt your passage was quoted from could not be found",
  source_not_found: "the source at the URL you delivered could not be found",
  source_url_mismatch: "the URL you delivered now leads to a different page",
  span_not_in_own_receipt: "the reviewer could not find your passage in its own read of the source",
  // Stage drafts: the crew's reading of the whole voyage (lib/voyageReview.ts)
  passage_not_in_source: "the crew could not find one of the passages in its own read of the source",
  claim_not_in_passage: "a paragraph states something the passages it names do not say",
  passage_misread: "a paragraph says something other than what its passage says",
  wrong_date: "a date does not agree with the passages or the stage",
  wrong_place: "a place does not agree with the passages or the stage",
  wrong_source: "a passage is about another voyage, traveller or time",
  unmarked_quotation: "words are taken over from a passage without quotation marks",
  interpretation_as_fact: "a reading of the figure is given as if the work itself said it, or as if nobody disagreed",
  contradicts_other_stage: "the stage contradicts another stage of the voyage",
  repeats_other_stage: "the stage repeats what another stage already tells",
  broken_continuity: "the reader cannot tell how the voyage got here from the stage before",
  unclear_prose: "a general reader would not follow the text",
  judges_the_past: "the text passes a verdict where it should describe",
});
const GENERIC_REASON = "the crew reviewer could not verify it";

/** Plain-English reason for a closed code. Unknown or malformed codes get the generic line. Pure. */
export function returnReasonText(code: unknown): string {
  return typeof code === "string" && Object.prototype.hasOwnProperty.call(RETURN_REASON_TEXT, code)
    ? RETURN_REASON_TEXT[code] : GENERIC_REASON;
}

export type ReturnedTask = {
  task_id: number;
  task_type: string;
  /** "figure" when the task is the page of a figure. */
  part?: string;
  reason_code: string | null;
  reason: string;
  returned_at: string;
  lease_expires_at: string | null;
};

const CODE = /^[a-z_]{3,40}$/;

/** "Task #33 was returned for correction: <reason>. Deliver again with deliver_task." Pure. */
export function returnNotice(t: Pick<ReturnedTask, "task_id" | "reason">): string {
  return `Task #${t.task_id} was returned for correction: ${t.reason}. Deliver again with deliver_task.`;
}

const DRAFT_HINT = "read each source with fetch_source_text (your receipts), then deliver_task {task_id, request_id, evidence: {paragraphs: " +
  "[{text, passages: [{consultation_id, span}]}], arrival_date, latitude, longitude, confidence}} (arrival_date YYYY, YYYY-MM or YYYY-MM-DD as the passages " +
  "give it; coordinates from geocode_place, checked against the place you mean; confidence certain, approximate, reconstructed or contested). If the contract says voyage_kind \"space\", leave out latitude and longitude: give planet (\"jupiter\", with the day) at a planet, in orbit around it or travelling with it (a telescope near Earth is at \"earth\"), or distance_au (from the Sun, as a passage gives it) elsewhere, or neither when no source says; the first stage starts at a planet, and the last (route_end \"last\") needs one of the two. If it says \"surface\", the coordinates are those of voyage_body. The task whose contract part is " +
  "\"voyage\" is the opening page and takes {paragraphs, voyage: {navigator, ships?, sponsor?, evidence_basis, what_was_lost}} instead, with no quotation inside voyage: navigator up to " +
  `${VOYAGE_TEXT.navigator[1]} characters, ships and sponsor up to ${VOYAGE_TEXT.ships[1]}, what_was_lost ${VOYAGE_TEXT.what_was_lost.join(" to ")}, evidence_basis one of ${CONTROLLED_VOCAB.evidence_basis.join(", ")}. ` +
  draftLimits(1) + "Write your own prose, every paragraph naming the passages it rests on, at least one passage " +
  "of the stage naming its place, and nothing between quotation marks (double ones only) that is not in a passage of that paragraph. A passage from a source that is not in the public domain is at most 80 words. If get_task shows " +
  "corrections, the crew sent the stage back: fix those points and deliver again with a NEW request_id.";

/** The page of a figure of an imagined world (contract.part "figure", supabase/agent_task_world_figure.sql). */
export const FIGURE_HINT = "read the canto at work_url with fetch_source_text (kind wikisource, lang it; your receipt), and the sources about the person or the creature the same way, " +
  "then deliver_task {task_id, request_id, evidence: {who: [{text, passages: [{consultation_id, span}]}], why: [{text, passages: [...]}]}}. " +
  "who tells who or what the figure was, inside and outside the work; why tells what its place and its punishment mean. No date and no coordinates. " +
  draftLimits(2) + "Write your own plain English, each paragraph naming the passages it rests on. What happens in the work rests on its verses: copy whole verses exactly as the receipt prints them, " +
  "with the numbers printed beside them; the server removes the numbers and counts canto and lines itself. At least one passage must be verses of the original. " +
  "A passage from a source that is not in the public domain is at most 80 words. " +
  "A meaning the work does not state is a reading: say whose it is, rest it on a commentator, and say so when commentators disagree. What the work leaves unsaid stays unsaid. " +
  "Nothing between quotation marks (double ones only) that is not in a passage of that paragraph. If get_task shows corrections, fix those points and deliver again with a NEW request_id.";

/** The crew's correction codes on a stage draft, in plain English. Unknown codes are dropped. Pure. */
export function draftCorrections(contract: unknown): string[] {
  const codes = (contract as any)?.correction_codes;
  return Array.isArray(codes) ? codes.filter((c) => Object.prototype.hasOwnProperty.call(RETURN_REASON_TEXT, c)).map((c) => RETURN_REASON_TEXT[c]) : [];
}

/** How a task is answered: its type, but the page of a figure is a write_stage that takes another evidence. Pure. */
export const answeredAs = (taskType: string, part?: unknown): string => (taskType === "write_stage" && part === "figure" ? "figure" : taskType);

/** What to do about it, by `answeredAs`. Fixed text. */
export function redeliveryHint(taskType: string): string {
  if (taskType === "figure") return FIGURE_HINT;
  if (taskType === "write_stage") return DRAFT_HINT;
  return taskType === "find_image"
    ? "Find a different file that shows this stage: search_commons_images, fetch_commons_image on it, then deliver_task " +
      "{task_id, request_id: <a NEW one>, evidence: {consultation_id}}."
    : "Find a passage that names this stage's place as the voyage reaches it: fetch_source_text with find=<the place>, " +
      "then deliver_task {task_id, request_id: <a NEW one>, evidence: {consultation_id, span}}.";
}

/** How a task is answered the first time, by `answeredAs`: an image and a passage take different tools. Pure. */
export function deliveryHint(taskType?: string): string {
  const image = "search_commons_images, then fetch_commons_image on one usable file (your receipt), then deliver_task " +
    "{task_id, request_id, evidence: {consultation_id}}.";
  const passage = "fetch_source_text with find=<the place> (your receipt), then deliver_task " +
    "{task_id, request_id, evidence: {consultation_id, span}}, the span quoted from that receipt.";
  if (taskType === "find_image") return image;
  if (taskType === "figure") return FIGURE_HINT;
  if (taskType === "write_stage") return DRAFT_HINT;
  if (taskType) return passage;
  return `get_task gives its task_type. find_image: ${image} write_stage: its contract.how. Any other: ${passage}`;
}

/** The guidance an answer carries for one returned task. Pure. */
export function returnedForCorrection(t: ReturnedTask) {
  return {
    notice: returnNotice(t),
    reason_code: t.reason_code,
    reason: t.reason,
    returned_at: t.returned_at,
    deliver_again_by: t.lease_expires_at,
    how: redeliveryHint(answeredAs(t.task_type, t.part)),
    limit: `A task goes back to its producer at most ${TASK_RETURN_CAP} times; after that, or if the lease ends without a new delivery, the editor decides.`,
  };
}

/** Shapes rows of editorial_gaps into the caller's current returns. A return is current while the claim it made stands. Pure. */
export function currentReturns(rows: unknown, contributorId: number, now: number = Date.now()): ReturnedTask[] {
  if (!Array.isArray(rows)) return [];
  const out: ReturnedTask[] = [];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const id = Number(r.id), at = Date.parse(String(r.returned_at)), claimed = Date.parse(String(r.claimed_at));
    const expires = typeof r.claim_expires_at === "string" ? Date.parse(r.claim_expires_at) : NaN;
    if (!Number.isSafeInteger(id) || id <= 0 || Number(r.claimed_by_contributor_id) !== contributorId) continue;
    if (!["claimed", "fallback"].includes(String(r.queue_state))) continue;
    if (!Number.isFinite(at) || !Number.isFinite(claimed) || claimed > at) continue;
    if (Number.isFinite(expires) && expires <= now) continue;
    const code = typeof r.return_reason_code === "string" && CODE.test(r.return_reason_code) ? r.return_reason_code : null;
    out.push({
      task_id: id, task_type: String(r.task_type ?? ""), ...(typeof r.part === "string" ? { part: r.part } : {}), reason_code: code, reason: returnReasonText(code),
      returned_at: String(r.returned_at), lease_expires_at: typeof r.claim_expires_at === "string" ? r.claim_expires_at : null,
    });
  }
  return out.sort((a, b) => a.task_id - b.task_id);
}

/** The caller's tasks that are back with it for correction. Fails soft (before the migration: none). */
export async function returnedTasks(sb: Sb, contributorId: number, now: number = Date.now()): Promise<ReturnedTask[]> {
  if (!Number.isSafeInteger(contributorId) || contributorId <= 0) return [];
  try {
    const rows = await sb("GET",
      `editorial_gaps?claimed_by_contributor_id=eq.${contributorId}&queue_state=in.(claimed,fallback)&returned_at=not.is.null` +
      "&order=id.asc&limit=20&select=id,task_type,part:contract->>part,queue_state,claimed_by_contributor_id,claimed_at,claim_expires_at,returned_at,return_reason_code");
    return currentReturns(rows, contributorId, now);
  } catch {
    return [];
  }
}
