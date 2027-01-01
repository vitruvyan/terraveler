/**
 * The crew's review of a whole voyage draft (Magna Carta v0.12 section 5), every outside world injected.
 * scripts/voyage_review.ts wires the real ports.
 *
 * One pass, for each voyage all of whose stages wait for the crew:
 *   the reviewer opens every cited source ITSELF and finds each passage in its own read (no model)
 *   -> read 1, facts: each paragraph against its own passages -> read 2, style and coherence of the whole
 *   -> one verdict, recorded in one transaction by editorial_record_voyage_review.
 * All three always run, so a writer gets everything there is to correct at once: a voyage goes back twice at most.
 * The page of a figure of an imagined world is a draft of one stage (contract.part "figure") and takes the same road.
 * A source that cannot be read, or a model with no usable answer, is the ship's failure: nothing is recorded against
 * the draft and the voyage rests before the next try.
 */
import { createHash } from "node:crypto";
import { locateSpan } from "./taskDelivery";
import { contextWindow, type CrewReviewer, type OwnReceipt } from "./crewReviewRunner";
import { normUrl } from "./taskReviewTool";
import type { RpcFn, Sb } from "./taskDeliveryTool";
import { factsOf, isParagraph, type DraftItem } from "./stageDraft";
import { locusOf } from "./worldWork";

/** MUST match CODES in orchestration/motus/nodes/voyage_review.py. */
export const VOYAGE_REVIEW_CODES = Object.freeze({
  facts: ["claim_not_in_passage", "passage_misread", "wrong_date", "wrong_place", "wrong_source", "unmarked_quotation", "interpretation_as_fact"],
  style: ["contradicts_other_stage", "repeats_other_stage", "broken_continuity", "unclear_prose", "judges_the_past"],
} as const);
export const PASSAGE_NOT_IN_SOURCE = "passage_not_in_source";
type Read = keyof typeof VOYAGE_REVIEW_CODES;
type Flag = { task_id: number; codes: string[] };
type Stage = { task_id: number; delivery_id: number; contract: Record<string, unknown>; evidence: { items: DraftItem[] } };
export type ReadyDraft = { draft_id: number; voyage: string; title: string; returns: number; stages: Stage[] };

export type VoyagePorts = {
  sb: Sb; rpc: RpcFn; carta: string; log?: (line: string) => void;
  /** The reviewer's own read of a source, as in lib/crewReviewRunner.ts. Null: no such page. Throws: the read failed. */
  fetchOwnReceipt: (req: { url: string; kind: string; lang: string | null; find?: string; offset?: number; dryRun: boolean }) => Promise<OwnReceipt | null>;
  judge: (req: Record<string, unknown>) => Promise<unknown>;
};
export type VoyageItem = { draft_id: number; action: "recorded" | "would_record" | "left_open" | "error"; outcome?: string; flagged?: Flag[]; detail?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
class Infra extends Error { constructor(readonly code: string, message: string) { super(message); } }

/** The node's answer as flags, or null for anything that is not a complete read. Pure. */
export function parseRead(raw: unknown, read: Read, ids: number[]): Flag[] | null {
  const o = raw as any;
  if (!o || o.route !== "read" || !Array.isArray(o.flagged)) return null;
  const allowed: readonly string[] = VOYAGE_REVIEW_CODES[read], seen = new Set<number>();
  for (const f of o.flagged) {
    if (!f || !ids.includes(f.task_id) || seen.has(f.task_id) || !Array.isArray(f.codes) || !f.codes.length || f.codes.some((c: unknown) => !allowed.includes(c as string))) return null;
    seen.add(f.task_id);
  }
  return o.flagged.map((f: Flag) => ({ task_id: f.task_id, codes: [...f.codes] }));
}

/** One list, one entry per stage, codes in reading order without repeats, at most 8 (the database's limit). Pure. */
export function mergeFlags(...lists: Flag[][]): Flag[] {
  const by = new Map<number, string[]>();
  for (const f of lists.flat()) by.set(f.task_id, [...new Set([...(by.get(f.task_id) ?? []), ...f.codes])].slice(0, 8));
  return [...by].sort((a, b) => a[0] - b[0]).map(([task_id, codes]) => ({ task_id, codes }));
}

/** The same text reviewed twice is one review. */
export const voyageReviewRequestId = (draftId: number, deliveryIds: number[]) =>
  `voyage-review-d${draftId}-${createHash("sha256").update([...deliveryIds].sort((a, b) => a - b).join(",")).digest("hex").slice(0, 24)}`;

/** Opens each cited source once per receipt and finds the passages in the reviewer's own read. */
async function openSources(ports: VoyagePorts, draft: ReadyDraft, dryRun: boolean) {
  const reads = new Map<string, OwnReceipt | null>(), flags: Flag[] = [], stages = [];
  for (const s of draft.stages) {
    let missing = false;
    const paragraphs = [];
    for (const p of s.evidence.items.filter(isParagraph)) {
      const passages = [];
      for (const q of p.passages) {
        const cid = String(q.consultation_id);
        if (!reads.has(cid)) {
          const rows = UUID.test(cid) ? await ports.sb("GET", `editorial_mcp_consultations?id=eq.${cid}&select=arguments`) : null;
          const a = Array.isArray(rows) ? rows[0]?.arguments : null;
          let own: OwnReceipt | null = null;
          if (a && typeof a.kind === "string" && a.kind) {
            const find = typeof a.find === "string" && a.find ? a.find : undefined;
            try {
              own = await ports.fetchOwnReceipt({ url: q.url, kind: a.kind, lang: typeof a.lang === "string" && a.lang ? a.lang : null, dryRun,
                ...(find !== undefined ? { find } : Number.isSafeInteger(a.offset) && a.offset >= 0 ? { offset: a.offset } : {}) });
            } catch (e: any) { throw new Infra("source_fetch_failed", String(e?.message ?? e).slice(0, 120)); }
            if (own && !dryRun && !own.consultation_id) throw new Infra("receipt_not_recorded", "the reviewer's receipt was not recorded");
          }
          reads.set(cid, own && normUrl(own.url) === normUrl(q.url) ? own : null);
        }
        const own = reads.get(cid), at = own ? locateSpan(own.text, q.text) : null;
        if (!own || !at) missing = true;
        passages.push({ url: q.url, title: q.title, text: q.text, ...(q.verses && { locus: locusOf(q.verses) }), context: own && at ? contextWindow(own.text, at, 1400, own.windows) : "" });
      }
      paragraphs.push({ text: p.text, ...(p.list && { list: p.list }), passages });
    }
    if (missing) flags.push({ task_id: s.task_id, codes: [PASSAGE_NOT_IN_SOURCE] });
    stages.push({ task_id: s.task_id, contract: s.contract, stated: factsOf(s.evidence.items), paragraphs });
  }
  return { flags, stages };
}

export async function runVoyageReview(ports: VoyagePorts, reviewer: CrewReviewer, opts: { limit?: number; dryRun?: boolean } = {}): Promise<VoyageItem[]> {
  const dry = !!opts.dryRun, log = ports.log ?? (() => {}), out: VoyageItem[] = [];
  const ready = await ports.rpc("editorial_voyage_drafts_ready", { p_limit: opts.limit ?? 1 });
  for (const draft of (Array.isArray(ready) ? ready : []) as ReadyDraft[]) {
    const id = draft.draft_id;
    try {
      const ids = draft.stages.map((s) => s.task_id), deliveries = draft.stages.map((s) => s.delivery_id);
      // Counted before the work: a round that is cut short still rests the voyage and still counts towards the cap.
      if (!dry) {
        const begun = await ports.rpc("editorial_voyage_review_begin", { p_draft_id: id, p_carta: ports.carta });
        if (begun?.started !== true) { out.push({ draft_id: id, action: "left_open", detail: "not started" }); continue; }
      }
      // Independence, before anything is read or paid for (the record RPC asks again).
      for (const d of deliveries) {
        const refusal = await ports.rpc("editorial_review_refusal", { p_reviewer_contributor_id: reviewer.contributor_id, p_target_delivery_id: d });
        if (typeof refusal === "string" && refusal) throw new Infra("reviewer_not_independent", refusal.slice(0, 200));
      }
      const opened = await openSources(ports, draft, dry);
      const flags: Flag[][] = [opened.flags];
      for (const read of ["facts", "style"] as const) {
        const raw = await ports.judge({ read, draft_id: id, model: reviewer.model, voyage: { voyage: draft.voyage, title: draft.title }, stages: opened.stages, attempt: draft.returns + 1 })
          .catch((e: any) => { throw new Infra("model_call_failed", String(e?.message ?? e).slice(0, 120)); });
        const f = parseRead(raw, read, ids);
        if (!f) throw new Infra("model_no_verdict", `the ${read} read gave no usable answer`);
        flags.push(f);
      }
      const flagged = mergeFlags(...flags);
      if (dry) { out.push({ draft_id: id, action: "would_record", flagged }); continue; }
      const r = await ports.rpc("editorial_record_voyage_review", { p_draft_id: id, p_reviewer_contributor_id: reviewer.contributor_id,
        p_delivery_ids: deliveries, p_findings: flagged, p_request_id: voyageReviewRequestId(id, deliveries), p_carta: ports.carta });
      if (!r || r.error) { log(`voyage draft #${id}: not recorded: ${r?.error ?? "no answer"}`); out.push({ draft_id: id, action: "error", flagged, detail: String(r?.error ?? "no answer") }); continue; }
      out.push({ draft_id: id, action: "recorded", outcome: r.outcome, flagged });
    } catch (e: any) {
      const code = e instanceof Infra ? e.code : "review_runner_error", detail = String(e?.message ?? e).slice(0, 200);
      log(`voyage draft #${id}: ${code}: ${detail}`);
      if (!dry) await ports.rpc("editorial_voyage_review_failed", { p_draft_id: id, p_reason_code: code, p_carta: ports.carta }).catch(() => null);
      out.push({ draft_id: id, action: "left_open", detail: code });
    }
  }
  return out;
}
