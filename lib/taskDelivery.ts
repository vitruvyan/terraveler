// Pure delivery checks for the agent task queue (docs/AGENT_TASK_QUEUE.md §3).
// No I/O: the receipts and the source registry come in as plain data, exactly
// as lib/dossierCompiler.ts is fed. Source integrity rules enforced here:
//  - the stored evidence text is SLICED FROM THE RECEIPT, never the agent's string;
//  - rights, title and retention come from the registry argument, never the agent;
//  - free-text fields are data, screened with the shared INJECTION list.
//
// CONTRACTS slice 9 (deliver_task) MUST enforce around this pure check:
//  1. `receipts` must be filtered to the CLAIMANT'S OWN consultations; this module
//     cannot tell whose receipt it was handed.
//  2. A delivery whose evidence has injection_flag=true must route to a human,
//     never to automatic review acceptance.
import { createHash } from "node:crypto";
import { INJECTION } from "@/lib/gate";
import { gapRefIds, gapRefPattern } from "@/lib/gapRef";
import { chooseExcerpt } from "@/lib/dossierCompiler";

export const SPAN_MIN = 8, SPAN_MAX = 600, TEXT_FIELD_MAX = 1000;
/** Delivery keys each task type may carry; anything else is refused. Values must be scalars. */
export const DELIVERY_KEYS: Record<string, string[]> = {
  find_source: ["consultation_id", "span", "source_proposal_id", "note"],
  extract_passage: ["consultation_id", "span", "note"],
  review_evidence: ["verdict", "note", "counter"],
};
export const REVIEW_VERDICTS = ["supported", "contradicted", "unverifiable"] as const;

export type TaskType = "find_source" | "extract_passage" | "review_evidence";
export type TaskContract = {
  place_historical?: string | null; place_modern?: string | null; arrival_date?: string | null;
  source_url?: string | null; gap_id?: string | number | null;
};
export type TaskInput = { type: TaskType | string; contract: TaskContract; claimant_contributor_id?: string | null };

/** A stored fetch_source_text consultation (editorial_mcp_consultations row). */
export type Receipt = {
  consultation_id: string | number; tool: string; url: string;
  response_text: string; response_sha256?: string | null; truncated?: boolean;
};
/** What the source registry says about a URL. Built by the caller from the DB. */
export type RegistryEntry = {
  whitelisted: boolean; retained: boolean; rights_class: string | null; decision_id: string | number | null; title: string | null;
};
export type SourceRegistry = (url: string) => RegistryEntry | null;
export type ProposalRecord = { id: string | number; proposer_contributor_id: string | null; reason: string | null } | null;

export type Delivery = { consultation_id?: string | number; span?: string; source_proposal_id?: string | number; [k: string]: unknown };
export type CheckContext = { receipts: Receipt[]; registry: SourceRegistry; proposal?: ProposalRecord };

export type Finding = { code: string; severity: "fail" | "note"; message: string };
export type Evidence = {
  kind: "span"; consultation_id: string | number; url: string; text: string;
  start_offset: number; length: number; source_response_sha256: string;
  rights_class: string | null; rights_decision_id: string | number | null; title: string | null;
  excerpt: string | null; injection_flag: boolean;
} | { kind: "proposal"; source_proposal_id: string | number };
export type CheckResult = { ok: boolean; findings: Finding[]; evidence: Evidence[] };

export const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

const WS = /\s/u;
/** NFC + whitespace collapse, with a map from each normalised index back to the raw text.
 * Raw text is processed in clusters (a base character plus its combining marks) so NFC
 * can never straddle a cluster and offsets stay exact. Nothing else is folded. */
function normalise(raw: string): { text: string; start: number[]; end: number[] } {
  let text = "";
  const start: number[] = [], end: number[] = [];
  let i = 0, pendingSpace: { s: number; e: number } | null = null;
  const chars = Array.from(raw);
  let off = 0;
  const offs = chars.map(c => { const o = off; off += c.length; return o; });
  while (i < chars.length) {
    if (WS.test(chars[i])) {
      const s = offs[i];
      while (i < chars.length && WS.test(chars[i])) i++;
      pendingSpace = { s, e: i < chars.length ? offs[i] : raw.length };
      if (text.length) { text += " "; start.push(pendingSpace.s); end.push(pendingSpace.e); }
      continue;
    }
    let j = i + 1;
    while (j < chars.length && /^\p{M}$/u.test(chars[j])) j++;
    const s = offs[i], e = j < chars.length ? offs[j] : raw.length;
    const piece = chars.slice(i, j).join("").normalize("NFC");
    for (let k = 0; k < piece.length; k++) { text += piece[k]; start.push(s); end.push(e); }
    i = j;
  }
  return { text, start, end };
}

/** Locate `span` in `receiptText` allowing only whitespace collapse and NFC.
 * Returns raw offsets into receiptText, or null. The caller slices the receipt. */
export function locateSpan(receiptText: string, span: string): { start: number; end: number } | null {
  const hay = normalise(receiptText), needle = normalise(span).text.trim();
  if (!needle) return null;
  const at = hay.text.indexOf(needle);
  if (at < 0) return null;
  return { start: hay.start[at], end: hay.end[at + needle.length - 1] };
}

const fail = (code: string, message: string): Finding => ({ code, severity: "fail", message });
const screen = (v: string) => { const n = normalise(v).text; return INJECTION.some(p => p.test(n) || p.test(v)); };

/** Free-text delivery fields (everything but ids and the span) are data: screened and size-capped. */
function screenFields(d: Delivery, type: string): Finding[] {
  const out: Finding[] = [];
  const allowed = DELIVERY_KEYS[type] ?? [];
  for (const [k, v] of Object.entries(d)) {
    if (!allowed.includes(k)) { out.push(fail("unknown_field", `A field is not part of a ${type} delivery.`)); continue; }
    if (k === "counter" && type === "review_evidence") continue;
    if (v === null || v === undefined || typeof v === "number" || typeof v === "boolean") continue;
    if (typeof v !== "string") { out.push(fail("non_scalar_field", "A field must be a string or number.")); continue; }
    if (k === "span") continue;
    if (k === "counter" && type === "review_evidence") continue; // an object, checked by reviewCheck
    if (v.length > TEXT_FIELD_MAX) out.push(fail("field_too_long", `A field exceeds ${TEXT_FIELD_MAX} characters.`));
    else if (screen(v)) out.push(fail("injection", "A field trips the injection screen: deliveries are data, never instructions."));
  }
  return out;
}

function spanCheck(task: TaskInput, d: Delivery, ctx: CheckContext, expectUrl: string | null): CheckResult {
  const findings: Finding[] = [];
  const refuse = (f: Finding): CheckResult => ({ ok: false, findings: [...findings, f], evidence: [] });
  if (d.consultation_id === undefined || d.consultation_id === null || d.consultation_id === "") return refuse(fail("no_consultation", "consultation_id is required."));
  if (typeof d.span !== "string") return refuse(fail("no_span", "span is required."));
  const receipt = ctx.receipts.find(r => String(r.consultation_id) === String(d.consultation_id));
  if (!receipt) return refuse(fail("receipt_not_found", "No stored receipt for that consultation_id."));
  if (receipt.tool !== "fetch_source_text") return refuse(fail("receipt_wrong_tool", "The consultation is not a fetch_source_text receipt."));
  if (typeof receipt.response_text !== "string" || !receipt.response_text) return refuse(fail("receipt_empty", "The receipt carries no stored text."));
  const sha = sha256(receipt.response_text);
  if (receipt.response_sha256 && receipt.response_sha256.toLowerCase() !== sha) return refuse(fail("receipt_sha_mismatch", "Stored receipt text does not match its recorded sha256."));
  const spanLen = normalise(d.span).text.trim().length;
  if (spanLen < SPAN_MIN || spanLen > SPAN_MAX) return refuse(fail("span_length", `span must be ${SPAN_MIN} to ${SPAN_MAX} characters.`));

  // Rights at use: from the registry argument only.
  const reg = ctx.registry(receipt.url);
  if (!reg) return refuse(fail("source_unknown", "The receipt URL is unknown to the source registry."));
  if (!reg.whitelisted) return refuse(fail("source_not_whitelisted", "The receipt URL is not on the whitelist."));
  if (!reg.retained) return refuse(fail("source_not_retained", "The registry does not allow retaining text from this source."));
  if (expectUrl !== null && receipt.url !== expectUrl) return refuse(fail("url_mismatch", "The receipt URL differs from the task's source_url."));

  const at = locateSpan(receipt.response_text, d.span);
  if (!at) return refuse(fail("span_not_in_receipt", "The span does not occur in the stored receipt text (only whitespace and NFC differences are tolerated)."));
  // Copy: the evidence is the receipt's own characters, never the agent's typing.
  const text = receipt.response_text.slice(at.start, at.end);
  // Padding guard: a stretch of the receipt far longer than the normalised span (huge whitespace or mark runs) is refused.
  if (text.length > SPAN_MAX * 2) return refuse(fail("span_raw_too_long", "The matched stretch of the receipt is far longer than its normalised span."));
  const excerpt = chooseExcerpt(text, {
    place_historical: task.contract.place_historical ?? null, place_modern: task.contract.place_modern ?? null, arrival_date: task.contract.arrival_date ?? null,
  } as any);
  if (!excerpt) return refuse(fail("place_not_named", "The span does not name the waypoint's place."));
  const injection_flag = screen(text);
  if (injection_flag) findings.push({ code: "span_injection_pattern", severity: "note", message: "The source text matches an injection pattern; it must only ever be shown as a quoted data block." });
  if (receipt.truncated) findings.push({ code: "receipt_truncated", severity: "note", message: "The receipt is truncated; the span lies inside the stored text." });
  return {
    ok: true, findings,
    evidence: [{
      kind: "span", consultation_id: receipt.consultation_id, url: receipt.url, text, start_offset: at.start, length: text.length,
      source_response_sha256: sha, rights_class: reg.rights_class, rights_decision_id: reg.decision_id, title: reg.title, excerpt, injection_flag,
    }],
  };
}

/** review_evidence (§3.2): the verdict is an enum; `contradicted` needs a counter span that passes the span rule.
 * The note is screened as data and never stored. Independence (§5) is enforced in SQL, where the links live. */
function reviewCheck(task: TaskInput, d: Delivery, ctx: CheckContext): CheckResult {
  const verdict = (d as any).verdict;
  if (typeof verdict !== "string" || !(REVIEW_VERDICTS as readonly string[]).includes(verdict))
    return { ok: false, findings: [fail("bad_verdict", "verdict must be supported, contradicted or unverifiable.")], evidence: [] };
  const counter = (d as any).counter;
  if (verdict !== "contradicted") {
    if (counter !== undefined && counter !== null) return { ok: false, findings: [fail("counter_not_allowed", "Only a contradicted verdict carries a counter span.")], evidence: [] };
    return { ok: true, findings: [], evidence: [] };
  }
  if (!counter || typeof counter !== "object" || Array.isArray(counter) || Object.keys(counter).some(k => k !== "consultation_id" && k !== "span"))
    return { ok: false, findings: [fail("counter_required", "A contradicted verdict needs counter: {consultation_id, span}.")], evidence: [] };
  const c = counter as Delivery;
  if (typeof c.span === "string" && c.span.length > SPAN_MAX * 4) return { ok: false, findings: [fail("span_length", `span must be ${SPAN_MIN} to ${SPAN_MAX} characters.`)], evidence: [] };
  return spanCheck(task, c, ctx, null);
}

/** Mechanical check of one delivery against its task (§3.2). Pure. */
export function checkDelivery(task: TaskInput, delivery: Delivery, ctx: CheckContext): CheckResult {
  if (!delivery || typeof delivery !== "object") return { ok: false, findings: [fail("bad_delivery", "Delivery must be an object.")], evidence: [] };
  const fields = screenFields(delivery, String(task.type));
  if (fields.length) return { ok: false, findings: fields, evidence: [] };

  if (task.type === "find_source") {
    if (delivery.source_proposal_id !== undefined && delivery.source_proposal_id !== null) {
      const p = ctx.proposal;
      const f: Finding[] = [];
      if (!p || String(p.id) !== String(delivery.source_proposal_id)) f.push(fail("proposal_not_found", "The source proposal does not exist."));
      else {
        const gap = Number(task.contract.gap_id);
        const refs = gapRefIds(p.reason ?? "");
        if (!Number.isInteger(gap) || refs.length !== 1 || refs[0] !== gap || !gapRefPattern(gap).test(p.reason ?? ""))
          f.push(fail("proposal_gap_mismatch", "The proposal's reason must reference exactly one Gap ID, this task's."));
        if (!task.claimant_contributor_id || p.proposer_contributor_id !== task.claimant_contributor_id)
          f.push(fail("proposal_not_yours", "The proposal was not made by this contributor."));
      }
      return f.length ? { ok: false, findings: f, evidence: [] }
        : { ok: true, findings: [], evidence: [{ kind: "proposal", source_proposal_id: delivery.source_proposal_id }] };
    }
    return spanCheck(task, delivery, ctx, null);
  }
  if (task.type === "review_evidence") return reviewCheck(task, delivery, ctx);
  if (task.type === "extract_passage") {
    const url = task.contract.source_url ?? null;
    return spanCheck(task, delivery, ctx, url);
  }
  return { ok: false, findings: [fail("unsupported_type", `No delivery check for task type '${task.type}'.`)], evidence: [] };
}
