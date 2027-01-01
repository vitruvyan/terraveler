import { createHash } from "node:crypto";
import { CARTA_VERSION } from "@/lib/carta";
import { domainOk, imageDomainOk, INJECTION, licenceUsable, LICENSE_CLOSED, stage0 } from "@/lib/gate";
import { locateSpan } from "@/lib/taskDelivery";
import { previewWaypoints, text, type EditorialPreviewPlate, type EditorialPreviewWaypoint } from "@/lib/editorialPreview";

/**
 * The dossier compiler: the internal newsroom's saved draft, turned into a
 * `waypoint-enrichment` submission for an existing voyage. PURE — every read
 * happens in lib/dossierSubmission.ts and arrives here as plain data.
 *
 * It generates nothing. Every waypoint claim carries an `excerpt` that is a
 * verbatim slice of the consulted snapshot item, chosen by a deterministic
 * overlap score; a waypoint no consulted passage names is dropped, not
 * decorated. No `quote` is ever written: nothing verifies section quotes, and
 * a waypoint quote would need the Curator's span verification.
 */
export type CompiledConsultation = { topic_id: number | null; snapshot: unknown; snapshot_sha256: string } | null;
export type DossierReviewInput = { verdict: string; issues: string[];
  reviews: { task_id: number; agent_key: string | null; version: number | null; model: string | null; verdict: string }[] } | null;
/** One accepted task delivery for THIS topic (docs/AGENT_TASK_QUEUE.md §7). Everything here is read
 * server-side by lib/dossierSubmission.ts: rights and title come from the source registry and the
 * URL, the receipt from editorial_mcp_consultations, the contributor from the identity tables.
 * The stored span is only a claim; the compiler re-checks it against `receipt.text`. */
export type TaskEvidence = {
  seq: number; /** the task contract's place (server-written); must equal the waypoint's */ place_historical: string; delivery_id: number; task_type: "find_source" | "extract_passage"; url: string; title: string; rights: string;
  span: { text: string; start_offset: number; length: number; source_response_sha256: string; injection_flag: boolean };
  receipt: { consultation_id: string; text: string; row_sha256: string };
  contributor: { agent_key: string; model: string | null };
};
export type DossierInput = {
  topic_id: number; result_id: number; pipeline_run_id: number | null;
  target_voyage: string;
  draft: any;
  /** consultation uuid → row (topic_id of its task) or null when absent. */
  consultations: Record<string, CompiledConsultation>;
  review: DossierReviewInput;
  plates: { result_id: number; plates: EditorialPreviewPlate[]; omitted: number; agent: { agent_key: string | null; version: number | null; model: string | null } | null;
    review: { verdict: string; issues: string[] } | null } | null;
  /** Present only when the task-queue compiler loop is on. */
  task_evidence?: TaskEvidence[];
};
export type DroppedItem = { kind: "reference" | "waypoint" | "paragraph" | "plate"; id: string; reason: string };
export type CompileReport = {
  target_voyage: string; review_verdict: string | null; review_issues: string[];
  plates_review_verdict: string | null;
  included: { waypoints: number; paragraphs: number; references: number; plates: number };
  stops: { seq: number; place: string; arrival_date: string; source: string }[];
  dropped: DroppedItem[]; gate_failures: string[];
  /** Only present when an accepted task delivery rescued a waypoint. */
  task_supported?: { seq: number; delivery_id: number; reason: string }[];
};
export type CompileResult = { ok: boolean; payload?: any; report: CompileReport };
export const COMPILER = { name: "dossier-compiler", version: "1" } as const;

const SLUG = /^[a-z0-9][a-z0-9-]{0,98}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA = /^[0-9a-f]{64}$/i;
const REF_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const MAX_PARAGRAPHS = 60, MAX_PARAGRAPH_CHARS = 4000, MAX_PLATES = 60, EXCERPT_CAP = 600, EXCERPT_JOIN_BELOW = 80;
const GENERIC = new Set(["island", "islands", "isle", "isles", "bay", "baie", "cape", "port", "sea", "point", "pointe", "gulf", "strait", "straits", "coast", "sound", "sounds", "channel", "harbour", "harbor", "lake", "reef", "reefs", "cove", "head", "land", "road", "roads", "inlet", "archipelago", "river", "saint", "sainte", "mount"]);

export const sha256Hex = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
/** Sorted-key JSON with no whitespace: the same value always hashes the same. */
export function canonicalJson(value: unknown): string {
  const walk = (v: any): any => Array.isArray(v) ? v.map(walk)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, walk(v[k])])) : v;
  return JSON.stringify(walk(value));
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ſ/g, "s").toLowerCase();
/** Second reading for 18th-century OCR, where the long s prints as "f" ("Caftries", "ifland"):
 * an "f" followed by a letter is read as "s". Long s never ends a word, so a final "f" stays.
 * Used on the passage side only, as an alternative to the raw reading; place tokens are never folded. */
const NOT_LONG_S = new Set(["found", "fail", "fame", "fell", "fold", "feat", "fun", "fit", "fits", "fine", "fight", "fault", "fall", "fair", "fast", "fort"]);
// Ordinary prose words whose s-reading collides with a place word ("found" -> "sound", "fell" -> "sell"):
// they are never given the long-s reading, so they cannot name a place by accident.
const longSReading = (folded: string) => folded.replace(/[a-z]+/g, w => NOT_LONG_S.has(w) ? w : w.replace(/f(?=[a-z])/g, "s"));
/** Words of four or more letters, accents folded, generic geography removed. */
export function placeTokens(value: unknown): string[] {
  if (typeof value !== "string") return [];
  const words = fold(value).split(/[^a-z]+/).filter(w => w.length >= 4);
  const specific = words.filter(w => !GENERIC.has(w));
  // A name made only of generics and short words ("Low's Harbour") keeps its
  // generics rather than naming nothing at all — the behaviour before the
  // generic list grew.
  return [...new Set(specific.length ? specific : words)];
}
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

type Span = { start: number; end: number };
/** Sentence spans over the ORIGINAL string, so any slice is verbatim by construction. */
function sentenceSpans(body: string): Span[] {
  const spans: Span[] = [];
  const re = /[^\n]+/g;
  let line: RegExpExecArray | null;
  while ((line = re.exec(body))) {
    const base = line.index, str = line[0];
    let start = 0;
    const cut = /[.!?]["”')\]]*\s+(?=\S)/g;
    let m: RegExpExecArray | null;
    while ((m = cut.exec(str))) {
      const end = m.index + m[0].length;
      spans.push({ start: base + start, end: base + end });
      start = end;
    }
    spans.push({ start: base + start, end: base + str.length });
  }
  return spans.filter(s => body.slice(s.start, s.end).trim());
}
/** The best passage of one consulted text for one waypoint, or null when no sentence names the place:
 * one of the historical name's words, or of the modern name's first segment, must appear in it. */
export function chooseExcerpt(body: string, wp: Pick<EditorialPreviewWaypoint, "place_historical" | "place_modern" | "arrival_date">): string | null {
  const tokens = placeTokens(wp.place_historical);
  const modern = (wp.place_modern ?? "").split(",");
  const primary = new Set([...tokens, ...placeTokens(modern[0])]);
  const all = new Set([...primary, ...placeTokens(wp.place_modern)]);
  if (!all.size) return null;
  const year = wp.arrival_date?.match(/^(\d{4})/)?.[1];
  const full = wp.arrival_date?.match(/^\d{4}-(\d{2})-(\d{2})$/);
  const dayRe = full ? new RegExp(`\\b${Number(full[2])}\\s+${MONTHS[Number(full[1]) - 1]}\\b|\\b${MONTHS[Number(full[1]) - 1]}\\s+${Number(full[2])}\\b`, "i") : null;
  const spans = sentenceSpans(body);
  let best = -1, bestScore = 0;
  spans.forEach((s, i) => {
    const sentence = body.slice(s.start, s.end);
    const raw = fold(sentence);
    const words = new Set([...raw.split(/[^a-z]+/), ...longSReading(raw).split(/[^a-z]+/)]);
    let place = 0, named = false;
    for (const t of all) if (words.has(t)) { place += primary.has(t) ? 2 : 1; named ||= primary.has(t); }
    // Region words ("Russia", "Australia") in the modern name never make a sentence
    // name the place on their own: one of the place's own names must appear.
    if (!named) return;
    const score = place + (year && new RegExp(`\\b${year}\\b`).test(sentence) ? 1 : 0) + (dayRe?.test(sentence) ? 2 : 0);
    if (score > bestScore) { best = i; bestScore = score; }
  });
  if (best < 0) return null;
  let end = spans[best].end;
  if (body.slice(spans[best].start, end).trim().length < EXCERPT_JOIN_BELOW && spans[best + 1]) end = spans[best + 1].end;
  const raw = body.slice(spans[best].start, end);
  const lead = raw.length - raw.trimStart().length;
  return raw.slice(lead, lead + EXCERPT_CAP).trim();
}

type VerifiedRef = { id: string; title: string; url: string; rights: string;
  receipt: { source_receipt_id: string; mcp_snapshot_sha256: string; source_response_sha256: string }; text: string };

/** Verify one draft reference against its governed consultation; returns the ref or why it fails. */
/** A quotation: three or more words inside straight or typographic double
 * quotes, or guillemets. Single quotes are left alone (apostrophes, ship names). */
export function hasQuotation(text: unknown): boolean {
  if (typeof text !== "string") return false;
  const spans = text.match(/["\u201C\u201D\u201E\u00AB\u00BB][^"\u201C\u201D\u201E\u00AB\u00BB]{1,2000}["\u201C\u201D\u201E\u00AB\u00BB]/g) ?? [];
  return spans.some(q => q.slice(1, -1).trim().split(/\s+/).length >= 3);
}

function verifyReference(ref: any, topicId: number, consultations: DossierInput["consultations"]): VerifiedRef | string {
  const g = ref?.governance;
  const cid = g?.mcp_consultation_id, sha = g?.mcp_snapshot_sha256;
  if (typeof cid !== "string" || !UUID.test(cid) || typeof sha !== "string" || !SHA.test(sha)) return "no governed consultation receipt";
  if (!REF_ID.test(ref.id)) return "reference id is not publishable";
  if (typeof ref.url !== "string" || !domainOk(ref.url)) return "url not on the source whitelist";
  if (typeof ref.rights !== "string" || !licenceUsable(ref.rights)) return `rights '${ref.rights}' are not PD/CC`;
  if (ref.title.length > 300) return "title over 300 characters";
  const row = consultations[cid];
  if (!row) return "consultation not found";
  if (row.snapshot_sha256.toLowerCase() !== sha.toLowerCase()) return "consultation snapshot hash does not match the receipt";
  if (row.topic_id !== topicId) return "consultation belongs to another topic";
  const item = Array.isArray(row.snapshot) ? (row.snapshot as any[]).find(i => i?.id === ref.id && i?.url === ref.url) : undefined;
  if (!item || typeof item.text !== "string" || !item.text.trim()) return "consulted snapshot has no item with this id and url";
  // Rights and title are what the receipt-bound snapshot recorded, never the
  // writer's restatement: a draft that upgrades "unknown" to "Public domain"
  // would otherwise publish a closed source as open (Carta 3.2).
  if (typeof item.rights !== "string" || !licenceUsable(item.rights)) return `consulted rights '${item.rights}' are not PD/CC`;
  if (item.rights !== ref.rights) return `the draft states rights '${ref.rights}' but the consultation recorded '${item.rights}'`;
  if (typeof item.title !== "string" || !item.title.trim() || item.title.length > 300) return "consulted snapshot item has no usable title";
  return { id: ref.id, title: item.title, url: ref.url, rights: item.rights, text: item.text,
    receipt: { source_receipt_id: cid, mcp_snapshot_sha256: row.snapshot_sha256.toLowerCase(), source_response_sha256: sha256Hex(item.text) } };
}

const MAX_AGENTS = 30;
const sha256Of = (s: string) => sha256Hex(s);

/** Re-check one accepted delivery against its receipt: the stored row is never trusted by itself.
 * The excerpt is sliced from the receipt, and must still name the waypoint's place. */
function checkTaskEvidence(t: TaskEvidence, w: EditorialPreviewWaypoint): { excerpt: string } | null {
  if (t.span.injection_flag) return null;
  if (typeof t.receipt?.text !== "string" || !t.receipt.text || typeof t.span?.text !== "string") return null;
  if (sha256Of(t.receipt.text) !== String(t.span.source_response_sha256 ?? "").toLowerCase()) return null;
  if (!SHA.test(t.receipt.row_sha256) || !UUID.test(t.receipt.consultation_id)) return null;
  if (!domainOk(t.url) || !licenceUsable(t.rights) || LICENSE_CLOSED.test(t.rights) || !text(t.title, 300) || !REF_ID.test(`task-delivery-${t.delivery_id}`)) return null;
  const at = locateSpan(t.receipt.text, t.span.text);
  if (!at || at.start !== t.span.start_offset) return null;
  const sliced = t.receipt.text.slice(at.start, at.end);
  if (sliced !== t.span.text || sliced.length !== t.span.length || sliced.length > EXCERPT_CAP * 2) return null;
  if (INJECTION.some(p => p.test(sliced))) return null;
  const excerpt = chooseExcerpt(sliced, w);
  return excerpt ? { excerpt } : null;
}

function compilePlate(p: EditorialPreviewPlate): { plate?: any; reason?: string } {
  const credit = (p.credit ?? p.artist ?? "").trim();
  if (!p.date_original || !p.date_original.trim()) return { reason: "no date_original recorded (the date the image was made is required)" };
  if (p.date_original.length > 40) return { reason: "date_original over 40 characters" };
  if (!credit) return { reason: "no credit or artist recorded" };
  if (!licenceUsable(p.licence) || LICENSE_CLOSED.test(p.licence)) return { reason: `licence '${p.licence}' is not PD/CC` };
  if (!imageDomainOk(p.src) || !imageDomainOk(p.page_url)) return { reason: "image or source domain not whitelisted" };
  if (p.caption.length > 1000 || credit.length > 300 || p.licence.length > 200 || p.alt_text.length > 1000) return { reason: "a field exceeds the publication limit" };
  const plate: any = { url: p.src, caption: p.caption, credit, license: p.licence, source_url: p.page_url, date: p.date_original.trim(), alt_text: p.alt_text, depiction: p.depiction };
  if (UUID.test(p.receipt_id)) plate.receipt_id = p.receipt_id;
  return { plate };
}

export function compileDossier(input: DossierInput, opts: { governedHost?: (url: string) => boolean } = {}): CompileResult {
  const dropped: DroppedItem[] = [];
  const review = input.review;
  const report: CompileReport = { target_voyage: input.target_voyage, review_verdict: review?.verdict ?? null, review_issues: review?.issues ?? [],
    plates_review_verdict: input.plates?.review?.verdict ?? null,
    included: { waypoints: 0, paragraphs: 0, references: 0, plates: 0 }, stops: [], dropped, gate_failures: [] };
  const refuse = (...why: string[]): CompileResult => { report.gate_failures.push(...why); return { ok: false, report }; };
  const draft = input.draft;
  if (!SLUG.test(input.target_voyage)) return refuse("target voyage is not a clean slug");
  if (draft?.kind !== "draft" || !text(draft.title, 500) || !text(draft.body, 50000)) return refuse("the saved draft is malformed");
  if (draft.title.length > 300) return refuse("the draft title is over 300 characters");

  // 1. references: each must be backed by its governed consultation.
  const verified = new Map<string, VerifiedRef>();
  const draftRefs = Array.isArray(draft.references) ? draft.references.slice(0, 40) : [];
  const knownIds = new Set<string>();
  for (const ref of draftRefs) {
    if (!text(ref?.id, 2000) || !text(ref.title, 2000) || !text(ref.rights, 2000) || knownIds.has(ref.id)) continue;
    knownIds.add(ref.id);
    const v = verifyReference(ref, input.topic_id, input.consultations);
    if (typeof v === "string") dropped.push({ kind: "reference", id: ref.id, reason: v }); else verified.set(ref.id, v);
  }

  // 2. waypoints: dated, and supported by a verbatim consulted passage naming the place.
  const route = (() => { try { return previewWaypoints(draft.waypoints, knownIds); } catch { return null; } })();
  if (!route) return refuse("the draft's waypoint list is malformed");
  if (route.omitted) dropped.push({ kind: "waypoint", id: "malformed", reason: `${route.omitted} malformed waypoint record(s) were not readable` });
  const used = new Set<string>();
  const waypoints: any[] = [];
  const taskRefs = new Map<string, any>();
  const credits: { role: string; agent_key: string; model: string | null }[] = [];
  for (const w of route.values) {
    const id = `seq ${w.sequence}`;
    if (hasQuotation(w.event)) { dropped.push({ kind: "waypoint", id, reason: "its event text contains a quotation (text in quotation marks); only a verified span may be printed as quoted" }); continue; }
    if (!w.arrival_date) { dropped.push({ kind: "waypoint", id, reason: "no arrival_date" }); continue; }
    const live = w.source_ids.filter(s => verified.has(s));
    let chosen: { ref: VerifiedRef; excerpt: string } | null = null;
    for (const sid of live) {
      const ref = verified.get(sid)!, excerpt = chooseExcerpt(ref.text, w);
      if (excerpt) { chosen = { ref, excerpt }; break; }
    }
    if (!chosen) {
      const reason = live.length ? "no consulted passage names this place" : "every cited reference failed verification";
      // Slice 13: an accepted task delivery for THIS waypoint (same topic, bound by the loader), re-checked here.
      let rescued: { t: TaskEvidence; excerpt: string } | null = null;
      for (const t of input.task_evidence ?? []) {
        if (t.seq !== w.sequence || fold(String(t.place_historical ?? "")).replace(/\s+/g, " ").trim() !== fold(w.place_historical ?? "").replace(/\s+/g, " ").trim()) continue;
        const ok = checkTaskEvidence(t, w);
        if (ok) { rescued = { t, excerpt: ok.excerpt }; break; }
      }
      if (!rescued) { dropped.push({ kind: "waypoint", id, reason }); continue; }
      const t = rescued.t, refId = `task-delivery-${t.delivery_id}`;
      if (knownIds.has(refId)) { dropped.push({ kind: "waypoint", id, reason }); continue; }
      taskRefs.set(refId, { id: refId, title: t.title, url: t.url, rights: t.rights,
        receipt: { source_receipt_id: t.receipt.consultation_id, mcp_snapshot_sha256: t.receipt.row_sha256.toLowerCase(), source_response_sha256: sha256Of(t.receipt.text) } });
      credits.push({ role: `contributor:${t.task_type}`, agent_key: t.contributor.agent_key, model: t.contributor.model });
      (report.task_supported ??= []).push({ seq: w.sequence, delivery_id: t.delivery_id, reason: `${reason}; supported by accepted task delivery #${t.delivery_id}` });
      waypoints.push({ seq: w.sequence, place_historical: w.place_historical, place_modern: w.place_modern, latitude: w.latitude, longitude: w.longitude,
        arrival_date: w.arrival_date, departure_date: w.departure_date, date_note: w.date_note, confidence: w.confidence,
        claims: [{ text: w.event, evidence: { source_url: t.url, source_title: t.title, license: t.rights, excerpt: rescued.excerpt } }] });
      report.stops.push({ seq: w.sequence, place: w.place_historical, arrival_date: w.arrival_date, source: refId });
      continue;
    }
    used.add(chosen.ref.id);
    waypoints.push({ seq: w.sequence, place_historical: w.place_historical, place_modern: w.place_modern, latitude: w.latitude, longitude: w.longitude,
      arrival_date: w.arrival_date, departure_date: w.departure_date, date_note: w.date_note, confidence: w.confidence,
      claims: [{ text: w.event, evidence: { source_url: chosen.ref.url, source_title: chosen.ref.title, license: chosen.ref.rights, excerpt: chosen.excerpt } }] });
    report.stops.push({ seq: w.sequence, place: w.place_historical, arrival_date: w.arrival_date, source: chosen.ref.id });
  }

  // 3. editorial paragraphs: only those with a surviving citation, and never
  // with a quotation — nothing verifies section text, and "quotations are
  // verbatim or absent" (Carta 3.4).
  const citations = Array.isArray(draft.citations) ? draft.citations.slice(0, 200) : [];
  const paragraphs: any[] = [];
  const bodies = draft.body.split(/\n\s*\n/).map((p: string) => p.trim()).filter(Boolean);
  bodies.forEach((p: string, i: number) => {
    const id = `paragraph ${i + 1}`;
    const ids = [...new Set<string>(citations.filter((c: any) => c?.claim === p && typeof c.source_id === "string").map((c: any) => c.source_id))];
    const live = ids.filter(s => verified.has(s));
    if (!live.length) { dropped.push({ kind: "paragraph", id, reason: ids.length ? "every cited reference failed verification" : "no citation recorded for this paragraph" }); return; }
    if (hasQuotation(p)) { dropped.push({ kind: "paragraph", id, reason: "contains a quotation (text in quotation marks); nothing verifies section quotations — paraphrase and cite" }); return; }
    if (p.length > MAX_PARAGRAPH_CHARS) { dropped.push({ kind: "paragraph", id, reason: `over ${MAX_PARAGRAPH_CHARS} characters` }); return; }
    if (paragraphs.length >= MAX_PARAGRAPHS) { dropped.push({ kind: "paragraph", id, reason: `more than ${MAX_PARAGRAPHS} paragraphs` }); return; }
    live.forEach(s => used.add(s));
    paragraphs.push({ text: p, citations: live.map(ref => ({ ref })) });
  });

  // 4. references: only those actually cited, never with text.
  const references = [...[...verified.values()].filter(r => used.has(r.id)).map(({ text: _t, ...r }) => r), ...taskRefs.values()];
  for (const r of verified.values()) if (!used.has(r.id)) dropped.push({ kind: "reference", id: r.id, reason: "not cited by any included waypoint or paragraph" });

  // 5. plates.
  const plates: any[] = [];
  if (input.plates) {
    if (input.plates.omitted) dropped.push({ kind: "plate", id: "malformed", reason: `${input.plates.omitted} malformed caption record(s) were not readable` });
    for (const p of input.plates.plates) {
      const r = compilePlate(p);
      if (!r.plate) dropped.push({ kind: "plate", id: p.receipt_id, reason: r.reason! });
      else if (plates.length >= MAX_PLATES) dropped.push({ kind: "plate", id: p.receipt_id, reason: `more than ${MAX_PLATES} plates` });
      else plates.push(r.plate);
    }
  }
  report.included = { waypoints: waypoints.length, paragraphs: paragraphs.length, references: references.length, plates: plates.length };
  if (!waypoints.length) return refuse("no waypoint survived verification: nothing to enrich the voyage with");

  const editorial = paragraphs.length ? { title: draft.title, paragraphs } : undefined;
  const cand = draft.candidate && typeof draft.candidate === "object" ? draft.candidate : {};
  const agents: any[] = [{ role: "writer", agent_key: cand.agent_key ?? null, version: cand.agent_version ?? null, model: cand.reported_model ?? null }];
  if (plates.length && input.plates?.agent) agents.push({ role: "photo-editor", ...input.plates.agent });
  for (const r of review?.reviews ?? []) agents.push({ role: "reviewer", agent_key: r.agent_key, version: r.version, model: r.model });
  // Credit (§6): only contributors whose evidence the payload uses, one entry per role and agent,
  // after the existing entries, and never past the publisher's cap of 30.
  const base = agents.filter((a, i) => agents.findIndex(b => b.role === a.role && b.agent_key === a.agent_key && b.version === a.version) === i);
  for (const c of credits) {
    if (base.length >= MAX_AGENTS) break;
    if (base.some(a => a.role === c.role && a.agent_key === c.agent_key)) continue;
    base.push({ role: c.role, agent_key: c.agent_key, version: null, model: c.model });
  }
  const payload: any = {
    meta: { type: "waypoint-enrichment", target_voyage: input.target_voyage, ideator: "terraveler-newsroom",
      scribe_model: typeof cand.reported_model === "string" && cand.reported_model ? cand.reported_model : "editorial-writer", carta_version: CARTA_VERSION },
    waypoints, references, ...(editorial ? { editorial } : {}), ...(plates.length ? { plates } : {}),
    provenance: { dossier: { topic_id: input.topic_id, pipeline_run_id: input.pipeline_run_id,
        result_ids: [input.result_id, ...(plates.length && input.plates ? [input.plates.result_id] : [])],
        content_sha256: sha256Hex(canonicalJson({ waypoints, editorial: editorial ?? null, references })) },
      agents: base,
      reviews: (review?.reviews ?? []).map(r => ({ task_id: r.task_id, agent_key: r.agent_key, verdict: r.verdict })),
      compiler: { ...COMPILER } },
  };
  const failures = stage0(payload, opts);
  if (failures.length) { report.gate_failures.push(...failures); return { ok: false, report }; }
  return { ok: true, payload, report };
}
