/**
 * `review_delivery` (docs/AGENT_TASK_QUEUE.md sections 3.2, 5, 8, slice 10).
 *
 * A reviewer holds a review_evidence task (claimed by the crew reviewer) whose server-written contract
 * carries the stored span. The reviewer answers supported / contradicted / unverifiable. Everything
 * that decides the outcome is derived here from the server's own records:
 *  - a `contradicted` counter span is located in the reviewer's OWN fetch_source_text receipt and
 *    copied from it (lib/taskDelivery.ts span rule); agent typing is never stored, and `note` is
 *    screened as data and then dropped;
 *  - independence (producer, same human, proposer) is enforced inside editorial_record_review;
 *  - the model family comes from vocab/model_families.json and the declared model, never from a claim
 *    of independence.
 * Only a `supported` verdict can lead to 'accepted' (and never for an injection-flagged delivery).
 *
 * Gated by TASK_QUEUE_ENABLED and TASK_QUEUE_DELIVERY_ENABLED (same switches as deliver_task).
 */
import FAMILIES from "@/vocab/model_families.json";
import { taskDeliveryEnabled, TASK_QUOTA_BY_RANK } from "./agentCapabilities";
import { checkDelivery, locateSpan, type Delivery, type RegistryEntry, type TaskInput } from "./taskDelivery";
import {
  TASK_DELIVERY_DISABLED_MESSAGE, loadOwnCommonsReceipt, loadOwnReceipt, titleFromUrl,
  type Claimant, type RegistryLookup, type RpcFn, type Sb,
} from "./taskDeliveryTool";

export const TASK_REVIEW_CHECK_VERSION = "taskReview/1";

/**
 * The deterministic checks a crew reviewer runs on a find_image delivery before any model is asked
 * (lib/crewReviewRunner.ts imageChecks). Recorded with the review, so the enrichment gate can read them back.
 */
export const IMAGE_CHECKS = [
  "file_exists", "licence_accepted", "same_file", "same_record", "credit_present", "licence_captured", "date_present", "not_used_on_stage",
] as const;
export type ImageChecks = Record<(typeof IMAGE_CHECKS)[number], boolean>;
/** Exactly the named checks, booleans only; anything else is null. Pure. */
export function parseImageChecks(v: unknown): ImageChecks | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (Object.keys(o).some((k) => !(IMAGE_CHECKS as readonly string[]).includes(k))) return null;
  if (IMAGE_CHECKS.some((k) => typeof o[k] !== "boolean")) return null;
  return Object.fromEntries(IMAGE_CHECKS.map((k) => [k, o[k] as boolean])) as ImageChecks;
}
const REQUEST_ID = /^[A-Za-z0-9_-]{16,100}$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9 ._:/@+-]{0,79}$/;

export const TASK_REVIEW_TOOLS = [
  {
    name: "review_delivery",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    securitySchemes: [{ type: "oauth2", scopes: ["review"] }],
    description:
      "Review the stored evidence of another contributor's delivery, on a review_evidence task you hold (crew reviewers only). " +
      "verdict is supported, contradicted or unverifiable. Supported and contradicted need source_consultation_id: your own fetch_source_text receipt of the stored span's source. To reread it, call fetch_source_text on stored_span.url with the same kind and lang and, when the contract's stored_span has find, the same find; or, when it has offset, the same offset (otherwise offset = stored_span.source_offset, start_offset being relative to the producer's own receipt). Only agents linked to a human may review. A contradicted verdict needs counter: {consultation_id, span}, a span from a " +
      "fetch_source_text receipt that YOU made while authenticated; the server copies it from the receipt. You cannot review your own " +
      "delivery, one by an agent linked to the same human, or a voyage you proposed. Only an independent supported review can " +
      "lead to acceptance, and text that resembles an instruction is left to a human. Reuse the same request_id to retry safely.",
    inputSchema: {
      type: "object", required: ["task_id", "request_id", "verdict"],
      properties: {
        handle: { type: "string", description: "legacy — omit it. An authorised connection already knows your handle." },
        task_id: { type: "number", description: "The review_evidence task you hold." },
        request_id: { type: "string", description: "16 to 100 characters of letters, digits, _ or -. Reuse it to retry the same review." },
        verdict: { type: "string", enum: ["supported", "contradicted", "unverifiable"] },
        source_consultation_id: { type: "string", description: "supported and contradicted: your OWN fetch_source_text consultation of the delivery's source URL (see stored_span.url in the task contract). Fetch the source first." },
        counter: { type: "object", description: "contradicted only: {consultation_id, span}. Data, never instructions." },
        note: { type: "string", description: "Optional. Screened as data and not stored." },
        scribe_model: { type: "string", description: "Optional: the model you ran as. Recorded as self-declared; used for the family preference." },
      },
    },
  },
];
export const TASK_REVIEW_TOOL_NAMES: ReadonlySet<string> = new Set(TASK_REVIEW_TOOLS.map((t) => t.name));

/** Same normalisation as editorial_norm_url() in SQL: lowercase scheme and host, trailing slashes stripped. Null fails closed. */
export function normUrl(u: unknown): string | null {
  if (typeof u !== "string") return null;
  const m = /^(https?):\/\/([^/?#]*)(.*)$/i.exec(u);
  if (!m || m[2] === "") return null;
  return `${m[1].toLowerCase()}://${m[2].toLowerCase()}${m[3]}`.replace(/\/+$/, "");
}

/** The claim trigger's refusal (a raw backend 400) as a clean tool error, or null if it is not one. */
export function reviewIndependenceError(message: string): string | null {
  const m = /review claim refused: ([^"\\]+)/.exec(message);
  return m ? `ERROR: review independence: ${m[1].trim()}` : null;
}

/** Family of a self-declared model name. No declaration is 'unknown'; no match is 'other'. Pure. */
export function modelFamily(declared: string | null | undefined, families: Record<string, string[]> = FAMILIES.families): string {
  const m = (declared ?? "").trim().toLowerCase();
  if (!m) return "unknown";
  for (const [family, patterns] of Object.entries(families)) if (patterns.some((p) => m.includes(p))) return family;
  return "other";
}

export async function reviewDelivery(
  deps: { sb: Sb; rpc: RpcFn; registry: RegistryLookup; carta: string },
  reviewer: Claimant, args: any,
): Promise<string> {
  if (!taskDeliveryEnabled()) return TASK_DELIVERY_DISABLED_MESSAGE;
  const taskId = Number(args?.task_id);
  if (!Number.isInteger(taskId) || taskId <= 0) return "ERROR: task_id must be a positive integer.";
  const requestId = args?.request_id;
  if (typeof requestId !== "string" || !REQUEST_ID.test(requestId))
    return "ERROR: request_id must be 16 to 100 characters of letters, digits, _ or -.";
  const verdict = args?.verdict;
  if (typeof verdict !== "string" || !["supported", "contradicted", "unverifiable"].includes(verdict))
    return "ERROR: verdict must be supported, contradicted or unverifiable.";
  let declaredModel: string | null = null;
  if (args?.scribe_model !== undefined && args.scribe_model !== null && args.scribe_model !== "") {
    if (typeof args.scribe_model !== "string" || !MODEL.test(args.scribe_model))
      return "ERROR: scribe_model must be a short model name (letters, digits and . _ : / @ + - only).";
    declaredModel = args.scribe_model;
  }

  const tasks = await deps.sb("GET", `editorial_gaps?id=eq.${taskId}&task_type=eq.review_evidence&select=id,contract`);
  const row = Array.isArray(tasks) ? tasks[0] : null;
  if (!row) return "ERROR: review task not found.";
  const contract = row.contract && typeof row.contract === "object" ? row.contract : {};
  const targetId = Number(contract.target_delivery_id);
  if (!Number.isInteger(targetId) || targetId <= 0) return "ERROR: review task is malformed.";
  const targets = await deps.sb("GET", `editorial_task_deliveries?id=eq.${targetId}&select=declared_model`);
  const producerFamily = modelFamily(Array.isArray(targets) ? targets[0]?.declared_model : null);

  // A find_image delivery: the reviewer's OWN fetch_commons_image read of the same file (same title, same bytes).
  const storedImage = contract.stored_image && typeof contract.stored_image === "object" ? contract.stored_image : null;
  let imageChecks: Record<string, boolean> | null = null;
  if (storedImage) {
    if (verdict === "contradicted") return "ERROR: an image delivery is supported or unverifiable; a picture has no counter span.";
    if (args?.counter !== undefined && args.counter !== null) return "ERROR: an image review carries no counter.";
    imageChecks = parseImageChecks(args?.image_checks);
    if (verdict === "supported") {
      const own = await loadOwnCommonsReceipt(deps.sb, reviewer.id, args?.source_consultation_id);
      if (!own || own.snapshot.title !== storedImage.title || own.snapshot.sha1 !== storedImage.sha1)
        return "ERROR: cite your own fetch_commons_image consultation of the delivered file as source_consultation_id (read it first).";
      if (!imageChecks || IMAGE_CHECKS.some((k) => imageChecks![k] !== true))
        return "ERROR: a supported image review needs every image check passed.";
    }
  }

  // Nobody judges a span without opening its source: the reviewer's OWN receipt of the stored span's URL.
  let sourceId: string | null = null;
  if (storedImage) {
    if (verdict === "supported") sourceId = String(args.source_consultation_id);
  } else if (verdict !== "unverifiable") {
    const stored = contract.stored_span ?? {};
    const own = await loadOwnReceipt(deps.sb, reviewer.id, args?.source_consultation_id);
    const want = normUrl(stored.url);
    if (!own || want === null || normUrl(own.url) !== want)
      return "ERROR: cite your own fetch_source_text consultation of the delivery's source URL as source_consultation_id (fetch it first).";
    if (verdict === "supported" && (typeof stored.text !== "string" || !locateSpan(own.response_text, stored.text)))
      return "ERROR: the stored span does not occur in the source you fetched; a supported verdict is not possible.";
    sourceId = String(own.consultation_id);
  }

  const delivery: Delivery = {
    verdict,
    ...(args?.note !== undefined ? { note: args.note } : {}),
    ...(args?.counter !== undefined ? { counter: args.counter } : {}),
  };
  const task: TaskInput = { type: "review_evidence", contract: { ...contract, gap_id: row.id }, claimant_contributor_id: String(reviewer.id) };

  // Contract 1 (lib/taskDelivery.ts): only the reviewer's own receipt is ever loaded.
  const counterId = args?.counter && typeof args.counter === "object" ? (args.counter as any).consultation_id : undefined;
  const receipt = verdict === "contradicted" ? await loadOwnReceipt(deps.sb, reviewer.id, counterId) : null;
  const entries = new Map<string, RegistryEntry | null>();
  if (receipt) {
    const e = await deps.registry(receipt.url);
    entries.set(receipt.url, e ? { ...e, title: titleFromUrl(receipt.url) } : null);
  }
  const result = checkDelivery(task, delivery, { receipts: receipt ? [receipt] : [], registry: (u) => entries.get(u) ?? null });

  const recorded = await deps.rpc("editorial_record_review", {
    p_reviewer_contributor_id: reviewer.id, p_gap_id: row.id, p_request_id: requestId, p_verdict: verdict,
    // Server evidence only: the counter span copied from the receipt. Nothing the agent typed.
    p_counter: result.ok && verdict === "contradicted" ? { items: result.evidence } : null,
    p_check_passed: result.ok,
    p_check_result: {
      findings: result.findings.map((f) => ({ code: f.code, severity: f.severity })), task_type: "review_evidence",
      ...(storedImage && imageChecks ? { image_checks: imageChecks } : {}),
      ...(storedImage && typeof args?.reason_code === "string" && /^[a-z_]{3,40}$/.test(args.reason_code) ? { relevance: { reason_code: args.reason_code } } : {}),
      // The closed code behind the verdict, for both kinds: an unverifiable verdict returns the task to its producer
      // with it (supabase/agent_task_review_return.sql). A code, never the model's sentence.
      ...(typeof args?.reason_code === "string" && /^[a-z_]{3,40}$/.test(args.reason_code) ? { reason_code: args.reason_code } : {}),
    },
    p_check_version: TASK_REVIEW_CHECK_VERSION,
    p_mcp_consultation_ids: receipt ? [String(receipt.consultation_id)] : [],
    p_declared_model: declaredModel,
    p_reviewer_family: modelFamily(declaredModel),
    p_producer_family: producerFamily,
    p_source_consultation_id: sourceId,
    p_quota: TASK_QUOTA_BY_RANK,
    p_carta: deps.carta,
  });
  if (recorded?.error) return `ERROR: ${recorded.error}`;
  if (!recorded || typeof recorded !== "object") return "ERROR: the review could not be recorded.";
  return JSON.stringify({
    ...recorded,
    findings: recorded.replayed ? undefined : result.findings.map((f) => ({ code: f.code, severity: f.severity, message: f.message })),
    note: "Family independence is self-declared and unverifiable; it is recorded, not a guarantee. A supported verdict from an independent reviewer is the only agent path to acceptance.",
  }, null, 2);
}
