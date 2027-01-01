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
import { chooseExcerpt } from "@/lib/dossierCompiler";
import { SPAN_MAX, SPAN_MIN } from "@/lib/draftLimits";
import { WINDOW_GAP_MARKER, type TextWindow } from "@/lib/sourceTextWindows";

export { SPAN_MIN, SPAN_MAX };
export const TEXT_FIELD_MAX = 1000;
/** Delivery keys each task type may carry; anything else is refused. Values must be scalars. */
export const DELIVERY_KEYS: Record<string, string[]> = {
  find_source: ["consultation_id", "span", "note"],
  extract_passage: ["consultation_id", "span", "note"],
  review_evidence: ["verdict", "note", "counter"],
  find_image: ["consultation_id", "note"],
};
export const REVIEW_VERDICTS = ["supported", "contradicted", "unverifiable"] as const;

export type TaskType = "find_source" | "extract_passage" | "review_evidence" | "find_image";
export type TaskContract = {
  place_historical?: string | null; place_modern?: string | null; arrival_date?: string | null;
  source_url?: string | null; gap_id?: string | number | null;
};
export type TaskInput = { type: TaskType | string; contract: TaskContract; claimant_contributor_id?: string | null };

/** A stored fetch_source_text consultation (editorial_mcp_consultations row). */
export type Receipt = {
  consultation_id: string | number; tool: string; url: string;
  response_text: string; response_sha256?: string | null; truncated?: boolean;
  /**
   * Where `response_text` sits in the source's full text (lib/sourceTextWindows.ts). A default receipt is the head
   * of the text (source_offset 0, no windows); an offset receipt is one chunk (source_offset = where it starts);
   * a find receipt is several windows joined by a gap marker (`windows`, and a span must lie inside ONE of them).
   */
  mode?: "find" | "offset"; source_offset?: number; windows?: TextWindow[];
  total_length?: number | null; full_text_sha256?: string | null;
};
/** What the source registry says about a URL. Built by the caller from the DB. */
export type RegistryEntry = {
  whitelisted: boolean; retained: boolean; rights_class: string | null; decision_id: string | number | null; title: string | null;
};
export type SourceRegistry = (url: string) => RegistryEntry | null;

export type Delivery = { consultation_id?: string | number; span?: string; [k: string]: unknown };
/**
 * A stored fetch_commons_image consultation: the Commons API's own metadata snapshot of one file
 * (lib/commonsImages.ts CommonsImage), exactly as Terraveler read it. Never the agent's description of it.
 */
export type CommonsReceipt = {
  consultation_id: string | number; tool: string; response_sha256: string; snapshot: Record<string, any>;
};
export type CheckContext = { receipts: Receipt[]; registry: SourceRegistry; commons?: CommonsReceipt[] };

export type Finding = { code: string; severity: "fail" | "note"; message: string };
export type Evidence = {
  kind: "span"; consultation_id: string | number; url: string; text: string;
  /** RECEIPT-relative: an index into the stored text (a find receipt's joined windows). Its meaning never changed. */
  start_offset: number; length: number; source_response_sha256: string;
  /** ABSOLUTE: where the span begins in the source's full text. Null only when it cannot be computed. */
  source_offset: number | null; receipt_mode: "default" | "find" | "offset"; source_total_length: number | null; full_text_sha256: string | null;
  rights_class: string | null; rights_decision_id: string | number | null; title: string | null;
  excerpt: string | null; injection_flag: boolean;
};
/** A find_image delivery's evidence: every field copied from the Commons receipt, none from the agent. */
export type ImageEvidence = {
  kind: "commons-image"; consultation_id: string | number; title: string; page_url: string; page_id: number; revision_id: number;
  image_url: string; thumb_url: string | null; mime: string; width: number; height: number; sha1: string;
  licence: { class: string; code: string | null; short_name: string; url: string | null; attribution_required: boolean };
  artist: string | null; credit: string | null; date_original: string; date_year: number | null;
  object_name: string | null; description: string | null; source_response_sha256: string; injection_flag: boolean;
  /** Copied from the receipt; an image uploaded shortly before its task is never published unseen. */
  uploaded_at: string | null;
};
export type CheckResult = { ok: boolean; findings: Finding[]; evidence: Array<Evidence | ImageEvidence> };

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
export const screen = (v: string) => { const n = normalise(v).text; return INJECTION.some(p => p.test(n) || p.test(v)); };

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

/** The span rule. `needPlace` false: a stage draft's passage need not name the place itself (lib/stageDraft.ts asks that one does). */
export function spanCheck(task: TaskInput, d: Delivery, ctx: CheckContext, expectUrl: string | null, needPlace = true): CheckResult {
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
  // A find receipt joins its windows with a marker. A span that names it spans two windows, which is not one passage.
  if (normalise(d.span).text.includes(WINDOW_GAP_MARKER)) return refuse(fail("span_crosses_windows", "The span crosses a gap between two windows of the receipt: a span must lie inside one window."));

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
  // Where in the full source text? A find receipt: inside exactly one window, or the span is refused.
  let sourceOffset: number | null;
  if (receipt.windows?.length) {
    const w = receipt.windows.find(x => at.start >= x.text_start && at.end <= x.text_start + x.length);
    if (!w) return refuse(fail("span_crosses_windows", "The span is not inside a single window of the receipt: a span must lie inside one window."));
    sourceOffset = w.source_offset + (at.start - w.text_start);
  } else sourceOffset = (receipt.source_offset ?? 0) + at.start;
  const excerpt = chooseExcerpt(text, {
    place_historical: task.contract.place_historical ?? null, place_modern: task.contract.place_modern ?? null, arrival_date: task.contract.arrival_date ?? null,
  } as any);
  if (!excerpt && needPlace) return refuse(fail("place_not_named", "The span does not name the waypoint's place."));
  const injection_flag = screen(text);
  if (injection_flag) findings.push({ code: "span_injection_pattern", severity: "note", message: "The source text matches an injection pattern; it must only ever be shown as a quoted data block." });
  if (receipt.truncated) findings.push({ code: "receipt_truncated", severity: "note", message: "The receipt is truncated; the span lies inside the stored text." });
  return {
    ok: true, findings,
    evidence: [{
      kind: "span", consultation_id: receipt.consultation_id, url: receipt.url, text, start_offset: at.start, length: text.length,
      source_offset: sourceOffset, receipt_mode: receipt.mode ?? "default",
      source_total_length: receipt.total_length ?? null, full_text_sha256: receipt.full_text_sha256 ?? null,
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

const ACCEPTED_IMAGE_LICENCES = new Set(["public_domain", "cc0", "cc_by", "cc_by_sa"]);
const httpsOn = (v: unknown, hosts: string[]) => {
  if (typeof v !== "string") return false;
  try { const u = new URL(v); return u.protocol === "https:" && hosts.includes(u.hostname) && !u.username && !u.password; } catch { return false; }
};
const textOf = (v: unknown, cap: number): string | null => (typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim().slice(0, cap) : null);

/**
 * find_image: the delivery names ONE consultation, the claimant's own fetch_commons_image read of a file. Everything
 * the atlas would print (the file, its licence, author, date) is copied from that receipt: the Commons API's
 * per-file metadata as Terraveler read it, never anything the agent typed. A file is refused unless its licence is
 * public domain, CC0, CC BY or CC BY-SA, its original sits on upload.wikimedia.org, and Commons states an author (or
 * credit), a licence name and a date: a plate carries its provenance or it does not enter (Carta 3.1).
 */
function imageCheck(d: Delivery, ctx: CheckContext): CheckResult {
  const refuse = (f: Finding): CheckResult => ({ ok: false, findings: [f], evidence: [] });
  if (d.consultation_id === undefined || d.consultation_id === null || d.consultation_id === "") return refuse(fail("no_consultation", "consultation_id is required: your own fetch_commons_image read of the file."));
  const r = (ctx.commons ?? []).find(x => String(x.consultation_id) === String(d.consultation_id));
  if (!r) return refuse(fail("receipt_not_found", "No fetch_commons_image receipt of yours has that consultation_id."));
  if (r.tool !== "fetch_commons_image") return refuse(fail("receipt_wrong_tool", "The consultation is not a fetch_commons_image receipt."));
  const s = r.snapshot ?? {};
  if (s.kind !== "commons-image" || typeof s.title !== "string" || !s.title.startsWith("File:")) return refuse(fail("receipt_not_an_image", "The receipt is not a Commons file record."));
  const lic = s.licence ?? {};
  if (lic.usable !== true || !ACCEPTED_IMAGE_LICENCES.has(lic.class)) return refuse(fail("licence_not_accepted", "Commons does not record a public-domain, CC0, CC BY or CC BY-SA licence for this file."));
  if (!httpsOn(s.image_url, ["upload.wikimedia.org"]) || !httpsOn(s.page_url, ["commons.wikimedia.org"])) return refuse(fail("image_host", "The file is not served from Wikimedia Commons."));
  if (s.thumb_url != null && !httpsOn(s.thumb_url, ["upload.wikimedia.org", "thumb.wikimedia.org"])) return refuse(fail("image_host", "The file's preview is not served from Wikimedia."));
  if (typeof s.sha1 !== "string" || !/^[0-9a-f]{40}$/.test(s.sha1) || ![s.page_id, s.revision_id, s.width, s.height].every(n => Number.isSafeInteger(n) && n > 0))
    return refuse(fail("incomplete_file_identity", "The receipt does not identify one revision of one file."));
  const artist = textOf(s.artist, 500), credit = textOf(s.credit, 500), shortName = textOf(lic.short_name, 200), date = textOf(s.date_original, 200);
  if (!artist && !credit) return refuse(fail("author_missing", "Commons states no author or credit for this file; choose one whose record names them."));
  if (!shortName) return refuse(fail("licence_name_missing", "Commons states no licence name for this file."));
  if (!date) return refuse(fail("date_missing", "Commons states no date for this file; choose one whose record says when it was made."));
  const description = textOf(s.description, 600), objectName = textOf(s.object_name, 300);
  const injection_flag = [artist, credit, description, objectName, shortName, date, s.title].some(v => typeof v === "string" && screen(v));
  const findings: Finding[] = injection_flag
    ? [{ code: "metadata_injection_pattern", severity: "note", message: "The file's Commons metadata matches an injection pattern; a human looks first." }] : [];
  return {
    ok: true, findings,
    evidence: [{
      kind: "commons-image", consultation_id: r.consultation_id, title: s.title, page_url: s.page_url, page_id: s.page_id, revision_id: s.revision_id,
      image_url: s.image_url, thumb_url: s.thumb_url ?? null, mime: String(s.mime ?? ""), width: s.width, height: s.height, sha1: s.sha1,
      licence: { class: lic.class, code: textOf(lic.code, 100), short_name: shortName, url: textOf(lic.url, 500), attribution_required: lic.attribution_required === true },
      artist, credit, date_original: date, date_year: Number.isSafeInteger(s.date_year) ? s.date_year : null,
      object_name: objectName, description, source_response_sha256: r.response_sha256, injection_flag,
      uploaded_at: typeof s.uploaded_at === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(s.uploaded_at) ? s.uploaded_at : null,
    }],
  };
}

/** Mechanical check of one delivery against its task (§3.2). Pure. */
export function checkDelivery(task: TaskInput, delivery: Delivery, ctx: CheckContext): CheckResult {
  if (!delivery || typeof delivery !== "object") return { ok: false, findings: [fail("bad_delivery", "Delivery must be an object.")], evidence: [] };
  const fields = screenFields(delivery, String(task.type));
  if (fields.length) return { ok: false, findings: fields, evidence: [] };

  if (task.type === "find_source") {
    return spanCheck(task, delivery, ctx, null);
  }
  if (task.type === "review_evidence") return reviewCheck(task, delivery, ctx);
  if (task.type === "find_image") return imageCheck(delivery, ctx);
  if (task.type === "extract_passage") {
    const url = task.contract.source_url ?? null;
    return spanCheck(task, delivery, ctx, url);
  }
  return { ok: false, findings: [fail("unsupported_type", `No delivery check for task type '${task.type}'.`)], evidence: [] };
}
