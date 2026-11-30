/**
 * The crew reviewer's logic (docs/AGENT_TASK_QUEUE.md section 5), with every outside world injected so
 * it is testable offline. scripts/crew_review.ts wires the real ports: PostgREST, the Motus graph
 * subprocess and the shared fetch_source_text read (lib/sourceTextRead.ts).
 *
 * One pass, for each review_evidence task the crew reviewer may take:
 *   claim -> read the producer's consultation (kind, lang) -> fetch the source ITSELF and record its own
 *   receipt -> locate the stored span in that receipt -> ONE model call, only when the span is found
 *   (Principle 5) -> record through reviewDelivery(), the same function the MCP tool uses.
 *
 * The independence rule is the database's, not this file's: the claim guard trigger and
 * editorial_record_review refuse a reviewer that produced or proposed the work. A refusal is logged and
 * the task skipped. A malformed or failed model judgment records nothing: the task keeps its lease and is
 * resumed by the next run, or expires and goes back to the queue.
 */
import { CLAIM_TTL_DAYS, RANK_QUOTA } from "./agentCapabilities";
import { checkDelivery, locateSpan, type RegistryEntry } from "./taskDelivery";
import { normUrl, reviewDelivery } from "./taskReviewTool";
import type { TextWindow } from "./sourceTextWindows";
import { titleFromUrl, type Claimant, type RegistryLookup, type RpcFn, type Sb } from "./taskDeliveryTool";

/** The model node's closed vocabulary (orchestration/motus/nodes/crew_review.py). */
const ROUTES = new Set(["supported", "unverifiable", "contradicted"]);
const CONTEXT_CHARS = 1500;
const CONSULTATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The reviewer's own read. `windows` is set for a find read (lib/sourceTextWindows.ts): the text is then those windows, joined. */
export type OwnReceipt = { consultation_id: string | null; text: string; url: string; windows?: TextWindow[] };

export type CrewPorts = {
  sb: Sb;
  rpc: RpcFn;
  registry: RegistryLookup;
  /**
   * Fetches the source as the reviewer and, unless dryRun, records the reviewer's OWN receipt and its owner
   * row, through the code path fetch_source_text uses. Owner rows need no claim. Null when the page does not
   * exist or is empty; a throw means the fetch failed. `url` is the URL actually fetched.
   */
  fetchOwnReceipt: (req: { url: string; kind: string; lang: string | null; find?: string; offset?: number; dryRun: boolean }) => Promise<OwnReceipt | null>;
  /** Runs the Motus graph for one review and returns its parsed JSON, or throws. */
  judge: (req: Record<string, unknown>) => Promise<unknown>;
  carta: string;
  log?: (line: string) => void;
  now?: () => Date;
};

export type CrewItem = {
  task_id: number;
  action: "recorded" | "would_record" | "claim_refused" | "left_open" | "skipped" | "error";
  verdict?: string; reason_code?: string; model_called?: boolean; resumed?: boolean; dry_run?: boolean; detail?: string;
  result?: unknown;
};

export type CrewReviewer = { contributor_id: number; handle: string; rank: string; model: string; agent_account_id: number | null };

/** The registered crew reviewer, or null when the handle is unknown, not registered, or deactivated. The model comes from here only. */
export async function loadCrewReviewer(sb: Sb, handle: string): Promise<CrewReviewer | null> {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(handle)) return null;
  const c = await sb("GET", `contributors?handle=eq.${encodeURIComponent(handle)}&select=id,handle,rank,status&limit=1`);
  const who = Array.isArray(c) ? c[0] : null;
  if (!who || who.status !== "active") return null;
  const r = await sb("GET", `editorial_crew_reviewers?contributor_id=eq.${Number(who.id)}&active=eq.true&select=model&limit=1`);
  const model = Array.isArray(r) ? r[0]?.model : null;
  if (typeof model !== "string" || !model) return null;
  const a = await sb("GET", `agent_accounts?contributor_id=eq.${Number(who.id)}&select=id&limit=1`);
  const agent = Array.isArray(a) && a[0]?.id != null ? Number(a[0].id) : null;
  return { contributor_id: Number(who.id), handle: String(who.handle), rank: String(who.rank ?? "cabin-boy"), model, agent_account_id: agent };
}

/** Tasks the reviewer already holds under a valid lease (resumed first), then open ones not reserved for another agent. */
export async function reviewTasks(sb: Sb, who: CrewReviewer, limit: number, now: Date) {
  const held = await sb("GET",
    `editorial_gaps?task_type=eq.review_evidence&queue_state=eq.claimed&claimed_by_contributor_id=eq.${who.contributor_id}` +
    `&claim_expires_at=gt.${encodeURIComponent(now.toISOString())}&order=id.asc&limit=${limit}&select=id,contract`);
  const reserved = who.agent_account_id != null
    ? `or=(requested_agent_account_id.is.null,requested_agent_account_id.eq.${who.agent_account_id})`
    : "requested_agent_account_id=is.null";
  const open = await sb("GET",
    `editorial_gaps?task_type=eq.review_evidence&queue_state=eq.open&status=eq.open&${reserved}&order=id.asc&limit=${limit}&select=id,contract`);
  const out: Array<{ id: number; contract: any; resumed: boolean }> = [];
  for (const r of Array.isArray(held) ? held : []) out.push({ id: Number(r.id), contract: r.contract, resumed: true });
  for (const r of Array.isArray(open) ? open : []) if (out.length < limit && !out.some((o) => o.id === Number(r.id))) out.push({ id: Number(r.id), contract: r.contract, resumed: false });
  return out.slice(0, limit);
}

/** About CONTEXT_CHARS of the receipt centred on the located span. Pure. */
export function contextWindow(text: string, at: { start: number; end: number }, size = CONTEXT_CHARS, windows?: TextWindow[]): string {
  const pad = Math.max(0, Math.floor((size - (at.end - at.start)) / 2));
  // In a find receipt the neighbours in `text` are other, unrelated windows: context stays inside the span's own.
  const w = windows?.find((x) => at.start >= x.text_start && at.end <= x.text_start + x.length);
  const lo = w ? w.text_start : 0, hi = w ? w.text_start + w.length : text.length;
  return text.slice(Math.max(lo, at.start - pad), Math.min(hi, at.end + pad));
}

export type NodeVerdict = { route: "supported" | "unverifiable" | "contradicted"; reason_code: string; counter_quote?: string };

/** The node's output as a verdict, or null for anything else (human route, malformed, inconsistent). Pure. */
export function parseCrewNodeOutput(raw: unknown): NodeVerdict | null {
  const o = raw as any;
  if (!o || typeof o !== "object" || typeof o.route !== "string" || !ROUTES.has(o.route)) return null;
  const v = o.verdict;
  if (!v || typeof v !== "object" || v.verdict !== o.route || typeof v.reason_code !== "string" || !/^[a-z_]{3,40}$/.test(v.reason_code)) return null;
  if (o.route === "contradicted") {
    if (typeof v.counter_quote !== "string" || !v.counter_quote.trim()) return null;
    return { route: "contradicted", reason_code: v.reason_code, counter_quote: v.counter_quote };
  }
  if (v.counter_quote !== undefined && v.counter_quote !== null) return null;
  return { route: o.route, reason_code: v.reason_code };
}

/** One review per (task, receipt): replaying the same receipt replays the same record. */
export const reviewRequestId = (taskId: number, consultationId: string | null) => `crew-review-t${taskId}-${consultationId ?? "unknown"}`;

/** A model-call failure inside the node (network, quota): infrastructure, not a judgment on the delivery. */
const nodeInfraFailure = (raw: unknown) => (raw as any)?.route === "human" && (raw as any)?.why === "model call failed";

export async function runCrewReview(
  ports: CrewPorts, reviewer: CrewReviewer, opts: { limit?: number; dryRun?: boolean } = {},
): Promise<CrewItem[]> {
  const limit = Math.min(20, Math.max(1, opts.limit ?? 5)), dry = !!opts.dryRun, out: CrewItem[] = [];
  const log = ports.log ?? (() => {});
  const who: Claimant = { id: reviewer.contributor_id, handle: reviewer.handle, rank: reviewer.rank };
  const deps = { sb: ports.sb, rpc: ports.rpc, registry: ports.registry, carta: ports.carta };
  const mark = <T extends CrewItem>(i: T): T => (dry ? { ...i, dry_run: true } : i);

  // Work first, claim last: nothing is held while the source is read and the model is asked, so an
  // infrastructure failure leaves nothing behind. Anything about the delivery itself that prevents
  // verification is recorded as unverifiable (one of the three rounds; the third goes to the Desk).
  for (const task of await reviewTasks(ports.sb, reviewer, limit, (ports.now ?? (() => new Date()))())) {
    const taskId = task.id;
    try {
      const c = task.contract ?? {};
      const stored = c.stored_span ?? {};
      if (typeof stored.url !== "string" || typeof stored.text !== "string" || !stored.text.trim()) {
        log(`review task #${taskId}: the task carries no stored span`);
        out.push(mark({ task_id: taskId, action: "skipped", detail: "the task carries no stored span" })); continue;
      }

      // 0. Independence, asked before any work (the claim trigger and the record RPC enforce it again).
      if (!task.resumed && Number.isInteger(Number(c.target_delivery_id))) {
        const refusal = await ports.rpc("editorial_review_refusal", { p_reviewer_contributor_id: reviewer.contributor_id, p_target_delivery_id: Number(c.target_delivery_id) });
        if (typeof refusal === "string" && refusal) {
          log(`review task #${taskId}: refused: ${refusal.slice(0, 200)}`);
          out.push({ task_id: taskId, action: "claim_refused", detail: refusal.slice(0, 200) }); continue;
        }
      }

      let verdict: "supported" | "unverifiable" | "contradicted" = "unverifiable";
      let reasonCode = "", counter: string | undefined, modelCalled = false, receiptId: string | null = null;

      // 1. The producer's own fetch arguments (kind, lang), then the reviewer's OWN receipt.
      const cid = stored.consultation_id;
      const prod = typeof cid === "string" && CONSULTATION_ID.test(cid)
        ? await ports.sb("GET", `editorial_mcp_consultations?id=eq.${cid}&select=arguments`) : null;
      const pargs = Array.isArray(prod) ? prod[0]?.arguments : null;
      let own: OwnReceipt | null = null;
      if (!pargs || typeof pargs.kind !== "string" || !pargs.kind.trim()) reasonCode = "producer_consultation_missing";
      else {
        const lang = typeof pargs.lang === "string" && pargs.lang ? pargs.lang : null;
        // The producer read a region with find or offset: read the same region, so the span is in the reviewer's receipt too.
        const find = typeof pargs.find === "string" && pargs.find ? pargs.find : undefined;
        const offset = Number.isSafeInteger(pargs.offset) && pargs.offset >= 0 ? pargs.offset : undefined;
        try { own = await ports.fetchOwnReceipt({ url: stored.url, kind: pargs.kind, lang, ...(find !== undefined ? { find } : {}), ...(offset !== undefined && find === undefined ? { offset } : {}), dryRun: dry }); }
        catch (e: any) { log(`review task #${taskId}: source fetch failed: ${String(e?.message ?? e).slice(0, 120)}`); reasonCode = "source_fetch_failed"; }
        if (!own && !reasonCode) reasonCode = "source_not_found";
      }
      if (own && !dry && !own.consultation_id) {
        // The receipt could not be recorded: infrastructure. Nothing is claimed.
        log(`review task #${taskId}: the reviewer's receipt was not recorded`);
        out.push({ task_id: taskId, action: "left_open", resumed: task.resumed, detail: "the reviewer's receipt was not recorded" }); continue;
      }
      receiptId = own?.consultation_id ?? null;

      // 2. A redirect: the receipt would not be accepted as the stored span's source.
      if (own && !reasonCode && normUrl(own.url) !== normUrl(stored.url)) reasonCode = "source_url_mismatch";

      // 3. Locate the stored span. Not found: unverifiable, with no model call.
      const at = own && !reasonCode ? locateSpan(own.text, stored.text) : null;
      if (own && !reasonCode && !at) reasonCode = "span_not_in_own_receipt";

      // 4. One model call.
      if (own && at && !reasonCode) {
        modelCalled = true;
        const raw = await ports.judge({
          task_id: taskId, model: reviewer.model,
          contract: { voyage: c.voyage, place_historical: c.place_historical, place_modern: c.place_modern, arrival_date: c.arrival_date, language_hints: c.language_hints },
          span: stored.text, context: contextWindow(own.text, at, CONTEXT_CHARS, own.windows),
        });
        const node = parseCrewNodeOutput(raw);
        if (nodeInfraFailure(raw)) {
          log(`review task #${taskId}: the model call failed`);
          out.push(mark({ task_id: taskId, action: "left_open", model_called: true, resumed: task.resumed, detail: "the model call failed; nothing claimed or recorded" })); continue;
        }
        if (!node) reasonCode = "model_no_verdict";
        else {
          verdict = node.route; reasonCode = node.reason_code;
          // 5. A contradiction stands only if its quote is in the own receipt AND the counter span passes the span rule.
          if (node.route === "contradicted") {
            const quote = node.counter_quote ?? "";
            const found = locateSpan(own.text, quote);
            if (!found) { verdict = "unverifiable"; reasonCode = "counter_quote_not_found"; }
            else {
              const reg = await ports.registry(own.url);
              const entry: RegistryEntry | null = reg ? { ...reg, title: titleFromUrl(own.url) } as RegistryEntry : null;
              const check = checkDelivery(
                { type: "review_evidence", contract: { ...c, gap_id: taskId }, claimant_contributor_id: String(reviewer.contributor_id) },
                { verdict: "contradicted", counter: { consultation_id: receiptId ?? "dry", span: quote } },
                { receipts: [{ consultation_id: receiptId ?? "dry", tool: "fetch_source_text", url: own.url, response_text: own.text, truncated: false, ...(own.windows ? { windows: own.windows } : {}) }], registry: () => entry });
              if (check.ok) counter = quote; else { verdict = "unverifiable"; reasonCode = "counter_span_rejected"; }
            }
          }
        }
      }
      if (dry) { out.push({ task_id: taskId, action: "would_record", verdict, reason_code: reasonCode, model_called: modelCalled, resumed: task.resumed, dry_run: true }); continue; }

      // 6. Claim last, then record at once. The independence trigger is the database's.
      if (!task.resumed) {
        let claimed: any;
        try {
          claimed = await ports.rpc("mcp_claim_gap_oauth", {
            p_contributor_id: reviewer.contributor_id, p_gap_id: taskId,
            p_claim_limits: Object.fromEntries(Object.entries(RANK_QUOTA).map(([r, q]) => [r, q.active_claims])),
            p_ttl_days: CLAIM_TTL_DAYS, p_carta: ports.carta,
          });
        } catch (e: any) { claimed = { error: String(e?.message ?? e) }; }
        if (!claimed || claimed.error || !claimed.claimed) {
          const why = String(claimed?.error ?? "no claim returned").replace(/\s+/g, " ").slice(0, 200);
          log(`review task #${taskId}: claim refused: ${why}`);
          out.push({ task_id: taskId, action: "claim_refused", detail: why }); continue;
        }
      }
      const text = await reviewDelivery(deps, who, {
        task_id: taskId, request_id: reviewRequestId(taskId, receiptId ?? reasonCode), verdict,
        ...(verdict !== "unverifiable" ? { source_consultation_id: receiptId } : {}),
        scribe_model: reviewer.model,
        ...(counter ? { counter: { consultation_id: receiptId, span: counter } } : {}),
      });
      if (text.startsWith("ERROR:")) {
        log(`review task #${taskId}: ${text.slice(0, 200)}`);
        out.push({ task_id: taskId, action: "error", verdict, model_called: modelCalled, resumed: task.resumed, detail: text.slice(0, 200) }); continue;
      }
      let result: unknown; try { result = JSON.parse(text); } catch { result = undefined; }
      out.push({ task_id: taskId, action: "recorded", verdict, reason_code: reasonCode, model_called: modelCalled, resumed: task.resumed, result });
    } catch (e: any) {
      log(`review task #${taskId}: ${String(e?.message ?? e).slice(0, 160)}`);
      out.push(mark({ task_id: taskId, action: "error", detail: String(e?.message ?? e).slice(0, 160) }));
    }
  }
  return out;
}
