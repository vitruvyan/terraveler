/**
 * Proposal triage, the model part (docs/AGENT_TASK_QUEUE.md sections 8 and 9, slice 18).
 *
 * Two flags, both off by default; with both off nothing here is called.
 *  - PROPOSAL_TRIAGE_ENABLED: the operator runner (scripts/triage_proposals.ts) judges proposals that
 *    lib/proposalTriage.ts passed on as needs_model_judgment, using the Motus graph in
 *    orchestration/motus/nodes/proposal_triage.py, records the outcome and runs the effects.
 *  - SUBMIT_DRAFT_AS_PROPOSAL: submit_draft of a new voyage by an external contributor may only
 *    PROPOSE. The draft becomes an idea for triage; claims backed by the submitter's own receipts
 *    become credited deliveries; the rest of the draft is discarded.
 *
 * Nothing here dispatches work, calls the publisher or writes a submissions row in human-review
 * beyond the idea that propose_idea would have written. The model's reply is re-validated here
 * (defence in depth: the graph already did) and only server-authored text is ever recorded.
 */
import { createHash } from "node:crypto";
import { ATLAS } from "./voyages";
import { VOYAGELESS_TYPES, badText } from "./gate";
import { allPlaces, searchNames } from "./gazetteer";
import { taskDeliveryEnabled } from "./agentCapabilities";
import { checkDelivery, locateSpan, type Receipt, type RegistryEntry } from "./taskDelivery";
import { loadOwnReceipt, titleFromUrl, type RegistryLookup, type Sb, type RpcFn } from "./taskDeliveryTool";
import type { TriageResult } from "./proposalTriage";

export const submitDraftAsProposalEnabled = (env: Record<string, string | undefined> = process.env): boolean =>
  (env.SUBMIT_DRAFT_AS_PROPOSAL ?? "").trim() === "1";

export const MODEL_TRIAGER = "proposal-triage";
export const MODEL_TRIAGER_VERSION = "1";
export const MODEL_OUTCOMES = ["accepted", "rejected", "needs_sources"] as const;
export type ModelOutcome = (typeof MODEL_OUTCOMES)[number];
export const REASON_CODES: Record<ModelOutcome, readonly string[]> = {
  accepted: ["voyage_with_sources"],
  rejected: ["not_a_voyage", "duplicate_of_voyage", "no_pd_sources", "out_of_scope", "too_vague"],
  needs_sources: ["sources_unconfirmed", "needs_primary_source"],
};
const SLUG = /^[a-z0-9][a-z0-9-]{0,98}$/;
const PLACE = /^[A-Za-z][A-Za-z .'-]{1,58}[A-Za-z.]$/;
const HEX = /^[0-9a-f]{64}$/;

export type ModelVerdict = {
  outcome: ModelOutcome; reason_code: string; reason: string; duplicate_of?: string; places: string[];
};
export type NodeSummary = {
  route: ModelOutcome | "human";
  verdict: ModelVerdict | null;
  model: string | null;
  trace: { root: string; status: string; evidence: string; reply_sha256: string | null; prompt_sha256: string | null };
};

/** Same sanitiser as the graph: printable, single-spaced, no links or addresses, 300 chars. */
export function sanitiseReason(value: unknown): string {
  let s = String(value ?? "").normalize("NFC").replace(/[^\P{C}\n\t]/gu, " ");
  s = s.replace(/\s+/g, " ").trim();
  s = s.replace(/\b(?:https?:\/\/|www\.)\S+/gi, "[link removed]").replace(/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, "[address removed]");
  s = s.replace(/[<>`{}\\]/g, "").replace(/\s+/g, " ").trim();
  return s.slice(0, 300);
}

/** The runner trusts nothing the subprocess printed: anything off-schema is a "human" route (nothing recorded). */
export function parseNodeOutput(raw: unknown, slugs: ReadonlySet<string> = new Set(ATLAS.map((v) => v.slug))): NodeSummary | null {
  const o: any = raw;
  if (!o || typeof o !== "object" || !o.trace || typeof o.trace.root !== "string" || !HEX.test(o.trace.root)) return null;
  const trace = {
    root: o.trace.root, status: String(o.trace.status ?? "").slice(0, 40), evidence: String(o.trace.evidence ?? "").slice(0, 40),
    reply_sha256: HEX.test(String(o.trace.reply_sha256)) ? o.trace.reply_sha256 : null,
    prompt_sha256: HEX.test(String(o.trace.prompt_sha256)) ? o.trace.prompt_sha256 : null,
  };
  const model = typeof o.model === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,99}$/.test(o.model) ? o.model : null;
  if (o.route === "human") return { route: "human", verdict: null, model, trace };
  const v = o.verdict;
  if (!MODEL_OUTCOMES.includes(o.route) || !v || v.outcome !== o.route) return null;
  if (!REASON_CODES[v.outcome as ModelOutcome].includes(v.reason_code)) return null;
  const reason = sanitiseReason(v.reason);
  if (!reason) return null;
  const dup = v.duplicate_of;
  if (dup !== undefined && dup !== null) {
    if (v.outcome !== "rejected" || v.reason_code !== "duplicate_of_voyage" || typeof dup !== "string" || !SLUG.test(dup) || !slugs.has(dup)) return null;
  } else if (v.reason_code === "duplicate_of_voyage") return null;
  const places: string[] = [];
  if (v.places !== undefined) {
    if (!Array.isArray(v.places)) return null;
    for (const p of v.places) if (typeof p === "string" && PLACE.test(p) && !places.includes(p)) places.push(p);
  }
  if (places.length && v.outcome !== "needs_sources") return null;
  return { route: o.route, model, trace, verdict: { outcome: v.outcome, reason_code: v.reason_code, reason,
    ...(dup ? { duplicate_of: dup } : {}), places: places.slice(0, 3) } };
}

/** editorial_record_proposal_triage arguments for a model verdict. The reason is the sanitised, server-owned text. */
export function modelTriageRpcArgs(submissionId: number, det: TriageResult, out: NodeSummary) {
  if (!out.verdict) return null;
  return {
    p_submission_id: submissionId,
    p_outcome: out.verdict.outcome,
    p_checks: { ...det.checks, ...(out.verdict.duplicate_of ? { duplicate: { hit: true, of: out.verdict.duplicate_of, via: "model" } } : {}),
      motus: { graph: "terraveler-proposal-triage/1.1.0", ...out.trace, places: out.verdict.places } },
    p_reasons: [["info", out.verdict.reason_code, out.verdict.reason]],
    p_triager: { agent_key: MODEL_TRIAGER, version: MODEL_TRIAGER_VERSION, model: out.model ?? "unknown" },
    p_request_id: `triage-llm-${submissionId}`,
  };
}

// ------------------------------------------------------------------ effects
const slugify = (s: string, n: number) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, n).replace(/-+$/g, "");
export const topicKeyFor = (id: number, title: string) => `proposal-${id}-${slugify(title, 60) || "voyage"}`;
export const voyageSlugFor = (id: number, title: string) => slugify(title, 80) || `proposal-${id}`;
const cleanTitle = (t: string) => t.normalize("NFC").replace(/[^\P{C}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 200);

export type EffectsResult = { topic_id?: number; prepared?: unknown; prepare_error?: string; tasks?: unknown; credit?: unknown; error?: string };
export type EffectPorts = {
  rpc: RpcFn;
  /** Bounded preparation: Wikipedia orientation, plan and independent review. Never dispatches. */
  prepare?: (topicId: number, submissionId: number) => Promise<unknown>;
};

/**
 * accepted: open the topic, then prepare (when a preparation port is given).
 * needs_sources: open the topic, then find_source tasks for the places the node named (none: none, the Desk decides).
 * rejected: nothing beyond the recorded outcome.
 */
const fold = (x: string) => x.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** A model-named place survives only if the proposal's own words or the gazetteer contain it, and it passes the injection screen. */
export function admissiblePlaces(places: readonly string[], proposalText: string): string[] {
  const hay = ` ${fold(proposalText)} `;
  let known: Set<string> | null = null;
  const gazetteer = () => (known ??= new Set(allPlaces().flatMap((p) => searchNames(p).map(fold))));
  return places.filter((p) => {
    const f = fold(p);
    if (!f || badText({ p }, ["p"])) return false;
    return hay.includes(` ${f} `) || gazetteer().has(f);
  });
}

export async function applyTriageEffects(ports: EffectPorts, sub: { id: number; title: string; description?: string }, out: NodeSummary, carta: string): Promise<EffectsResult> {
  const v = out.verdict;
  if (!v || v.outcome === "rejected") return {};
  const title = cleanTitle(sub.title);
  if (!title) return { error: "empty title" };
  const opened = await ports.rpc("editorial_triage_open_topic", {
    p_submission_id: sub.id, p_topic_key: topicKeyFor(sub.id, title), p_title: title,
    p_objective: `Prepare an editorial plan for the proposed voyage "${title}". Proposal #${sub.id}, accepted by proposal triage; a human authorises anything that becomes public.`.slice(0, 2000),
    p_carta: carta,
  });
  const topicId = Number(opened?.topic_id);
  if (!Number.isInteger(topicId) || topicId <= 0) return { error: "topic was not opened" };
  const res: EffectsResult = { topic_id: topicId };
  if (v.outcome === "accepted") {
    if (ports.prepare) {
      try { res.prepared = await ports.prepare(topicId, sub.id); }
      catch (e: any) { res.prepare_error = String(e?.code ?? e?.message ?? "preparation failed").slice(0, 80); }
    }
    return res;
  }
  const places = admissiblePlaces(v.places, `${title} ${sub.description ?? ""}`);
  if (places.length) {
    res.tasks = await ports.rpc("editorial_create_proposal_find_source_tasks", {
      p_topic_id: topicId, p_voyage: voyageSlugFor(sub.id, title), p_places: places, p_carta: carta,
    });
  }
  return res;
}

// ------------------------------------------------- submit_draft as a proposal
export const MAX_CREDITED_CLAIMS = 10;
const CHECK_VERSION = "taskDelivery/1";

/** A new-voyage draft by an external contributor: the only kind submit_draft may not send to review under the flag. */
export function isNewVoyageDraft(sub: any, internal: boolean): boolean {
  const type = sub?.meta?.type;
  return typeof type === "string" && !VOYAGELESS_TYPES.has(type) && !internal;
}

/** The proposal a draft stands for: title and description from its own voyage block. Null when it names no voyage. */
export function draftAsProposal(sub: any): { title: string; description: string; kind: "voyage"; origin: "submit_draft"; claims: DraftClaim[] } | null {
  const voyage = sub?.voyage ?? {};
  const raw = voyage.title ?? voyage.name ?? sub?.meta?.target_voyage ?? sub?.meta?.title;
  const title = typeof raw === "string" ? cleanTitle(raw).slice(0, 240) : "";
  if (!title) return null;
  const d = voyage.summary ?? voyage.description ?? voyage.what_was_lost;
  const description = (typeof d === "string" ? d : "").replace(/\s+/g, " ").trim().slice(0, 2000) || "Proposed through a draft submission.";
  return { title, description, kind: "voyage", origin: "submit_draft", claims: receiptClaims(sub).slice(0, MAX_CREDITED_CLAIMS) };
}

export type DraftClaim = { place: string; arrival: string; consultation_id: string; span: string };
/** Claims whose evidence cites a receipt id and carries a span. Everything else is not a candidate. */
export function receiptClaims(sub: any): DraftClaim[] {
  const out: DraftClaim[] = [];
  for (const w of Array.isArray(sub?.waypoints) ? sub.waypoints : []) {
    for (const c of Array.isArray(w?.claims) ? w.claims : []) {
      const e = c?.evidence ?? {};
      const span = typeof e.quote === "string" && e.quote.trim() ? e.quote : typeof e.excerpt === "string" ? e.excerpt : "";
      if (typeof e.consultation_id !== "string" || !span || typeof w?.place_historical !== "string") continue;
      out.push({ place: w.place_historical.slice(0, 200), arrival: String(w.arrival_date ?? "").slice(0, 40), consultation_id: e.consultation_id.slice(0, 40), span: span.slice(0, 1200) });
    }
  }
  return out;
}

export type CreditSummary = { credited: number; discarded: number; reasons: Record<string, number> };

/**
 * On ACCEPTANCE only (section 8): turn the receipt-backed claims kept with the proposal into credited
 * deliveries (one RPC each). A claim is credited once per contributor, receipt and span, however many
 * proposals repeat it (the request id is derived from those three, and the RPC replays it). Never throws.
 */
export async function creditDraftClaims(
  deps: { sb: Sb; rpc: RpcFn; registry: RegistryLookup; carta: string },
  claimantId: number, submissionId: number, claims: readonly DraftClaim[],
): Promise<CreditSummary> {
  const summary: CreditSummary = { credited: 0, discarded: 0, reasons: {} };
  const why = (r: string) => { summary.discarded++; summary.reasons[r] = (summary.reasons[r] ?? 0) + 1; };
  if (!taskDeliveryEnabled()) { for (const _ of claims) why("deliveries_not_enabled"); return summary; }
  const seen = new Set<string>();
  for (const cand of claims.slice(0, MAX_CREDITED_CLAIMS)) {
    try {
      if (!cand || typeof cand.consultation_id !== "string" || typeof cand.span !== "string") { why("malformed"); continue; }
      const receipt: Receipt | null = await loadOwnReceipt(deps.sb, claimantId, cand.consultation_id);
      if (!receipt) { why("receipt_not_yours"); continue; }
      const entry = await deps.registry(receipt.url);
      const reg: RegistryEntry | null = entry ? { ...entry, title: titleFromUrl(receipt.url) } : null;
      const result = checkDelivery(
        { type: "extract_passage", contract: { place_historical: cand.place, arrival_date: cand.arrival, source_url: receipt.url }, claimant_contributor_id: String(claimantId) },
        { consultation_id: cand.consultation_id, span: cand.span }, { receipts: [receipt], registry: () => reg });
      const at = result.ok ? locateSpan(receipt.response_text, cand.span) : null;
      if (!result.ok || !at) { why(result.findings[0]?.code ?? "span_not_located"); continue; }
      const key = createHash("sha256").update(`${claimantId}|${cand.consultation_id}|${at.start}|${at.end}`).digest("hex");
      if (seen.has(key)) { why("duplicate_span"); continue; }
      seen.add(key);
      const rec = await deps.rpc("editorial_record_draft_extract", {
        p_contributor_id: claimantId, p_submission_id: submissionId, p_request_id: `draftx-${key.slice(0, 40)}`,
        p_place: cand.place, p_arrival: cand.arrival, p_source_url: receipt.url,
        p_evidence: { items: result.evidence },
        p_check_result: { findings: result.findings.map((f) => ({ code: f.code, severity: f.severity })), task_type: "extract_passage", origin: "submit_draft" },
        p_check_version: CHECK_VERSION, p_consultation_id: cand.consultation_id, p_declared_model: null, p_carta: deps.carta,
      });
      if (!rec || rec.error) why("not_recorded");
      else if (rec.replayed) why("already_credited");
      else summary.credited++;
    } catch { why("not_recorded"); }
  }
  return summary;
}

/** What submit_draft tells the agent when it recorded the draft as a proposal. English, server-authored. */
export function draftProposalNote(kept: number, discarded: number, reasons: Record<string, number> = {}): string {
  const why = Object.entries(reasons).map(([k, n]) => `${k}: ${n}`).join(", ");
  return "Your draft was recorded as a PROPOSAL (an idea), not as a full draft: on this server a new voyage enters through " +
    "proposal triage, and the internal editorial plan owns its structure, writing and independent review. " +
    (kept
      ? `${kept} claim(s) that cite a source receipt (evidence.consultation_id) were kept; they are credited as passage deliveries only if triage accepts the proposal, and only after the server verifies each span in your own receipt. `
      : "No claim cited a receipt (evidence.consultation_id), so none was kept for credit. ") +
    (discarded ? `${discarded} claim(s) were discarded (${why || "no receipt"}). ` : "") +
    "The rest of the draft was not kept. To contribute evidence, fetch a source with fetch_source_text, then claim a task and use deliver_task. " +
    "Check get_submission_status for the triage outcome.";
}
