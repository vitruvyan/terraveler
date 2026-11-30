/**
 * Desk read side of the agent task queue (docs/AGENT_TASK_QUEUE.md section 10, slice 19).
 *
 * Everything here is gated by `taskQueueEnabled()`. The columns and tables it
 * reads come from supabase/agent_task_queue.sql, which may not be applied yet,
 * so with the flag off NOTHING in this module queries the backend and the Desk
 * renders exactly as before. `read` is injected so the gate is testable.
 *
 * Only machine facts leave here: states, ids, check-finding codes, decision
 * kinds and expiry times. Delivery `evidence` and any agent-typed text are never
 * selected, so the Desk cannot show what an agent typed as if it were evidence.
 */
import { dataApi } from "./deskAuth";
import { taskQueueEnabled } from "./agentCapabilities";
import { effectiveState, publicContract, TASK_LEASE_HOURS, type TaskType } from "./taskQueue";
import { PIPELINE_HANDLE } from "./dossierSubmission";

type Read = (method: string, path: string) => Promise<any>;

const DESK_TASK_COLUMNS =
  "id,title,task_type,contract,queue_state,origin,parent_gap_id,claimed_by,requested_agent_account_id," +
  "claim_expires_at,offer_expires_at,fallback_after,created_at,accepted_delivery_id";

/** The spec's state labels (section 10). `Offered to {agent}` is built per row. */
export const TASK_STATE_LABEL: Readonly<Record<string, string>> = Object.freeze({
  open: "Open",
  assigned: "Offered",
  claimed: "In hand",
  delivered: "Delivered — checking",
  awaiting_source_approval: "Waiting for a source decision",
  in_review: "Under review",
  accepted: "Accepted",
  rejected: "Rejected",
  fallback: "Returned to the newsroom",
});

export const TASK_TYPE_LABEL: Readonly<Record<string, string>> = Object.freeze({
  find_source: "Find a source",
  extract_passage: "Extract a passage",
  verify_coordinate: "Verify a coordinate",
  find_image: "Find an image",
  review_evidence: "Review evidence",
  review_section: "Review a section",
});

export type DeskDelivery = {
  id: number; created_at: string | null; check_passed: boolean; codes: string[];
  /** The mechanical check saw an injection-shaped span: a human looks before anything moves. */
  injection_flag: boolean;
};
export type DeskTask = {
  id: number; task_type: string; type_label: string; title: string;
  place: string | null; waypoint_seq: number | null; voyage: string | null;
  state: string; state_label: string;
  held_by: string | null; lease_ends: string | null;
  parent_task_id: number | null;
  deliveries: DeskDelivery[];
  /** Set only for an awaiting-source row: the proposal the editor must decide on. */
  awaiting_source: { proposal_id: number; label: string } | null;
  /** Set only for a fallback row. */
  fallback: { hours: number | null; needs_corpus_source: boolean } | null;
  /** A delivery is held for a human: injection flag, or 'delivered' without a mechanical pass. */
  needs_human: boolean;
};
export type TopicTaskQueue = {
  tasks: DeskTask[];
  /** Accepted deliveries whose acceptance is newer than the last compile for their voyage. */
  new_evidence: number;
  error?: undefined;
} | { error: string; tasks?: undefined };

const CODE = /^[A-Za-z0-9_.:-]{1,60}$/;
/** Finding codes only (the delivery check writes {code, severity, message}); the message is never read. */
function findingCodes(result: any): string[] {
  const list = Array.isArray(result) ? result : Array.isArray(result?.findings) ? result.findings : [];
  const out: string[] = [];
  for (const f of list.slice(0, 50)) {
    const code = Array.isArray(f) ? f[1] : f?.code;
    if (typeof code === "string" && CODE.test(code) && !out.includes(code)) out.push(code);
  }
  return out;
}
const INJECTION_CODE = "span_injection_pattern";
const label = (v: unknown, max = 160) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const ids = (rows: any[], key: string) =>
  [...new Set(rows.map((r) => Number(r?.[key])).filter((n) => Number.isSafeInteger(n) && n > 0))];

function hostOf(url: unknown): string {
  try { return new URL(String(url)).host.replace(/^www\./, ""); } catch { return label(url, 80); }
}

/** The lease or offer end that applies to the row now, or null. */
function leaseEnds(row: any, state: string): string | null {
  if (state === "claimed" || state === "fallback") return typeof row.claim_expires_at === "string" ? row.claim_expires_at : null;
  if (state === "assigned") return typeof row.offer_expires_at === "string" ? row.offer_expires_at : null;
  return null;
}

/** Pure shaping, so the labels and the human-attention rule are testable without a backend. */
export function shapeDeskTasks(
  rows: any[], deliveries: any[], decisions: any[], proposals: Map<number, { target_url: string }>,
  accounts: Map<number, string>, now: number = Date.now(),
): DeskTask[] {
  const byGap = new Map<number, any[]>();
  for (const d of deliveries) (byGap.get(Number(d.gap_id)) ?? byGap.set(Number(d.gap_id), []).get(Number(d.gap_id))!).push(d);
  const decided = new Set(decisions.map((d) => Number(d.delivery_id)));
  return rows.map((r) => {
    const state = effectiveState(r, now);
    const type = String(r.task_type);
    const contract = publicContract(r.contract);
    const mine = (byGap.get(Number(r.id)) ?? []).map((d) => {
      const codes = findingCodes(d.check_result);
      return { raw: d, out: { id: Number(d.id), created_at: typeof d.created_at === "string" ? d.created_at : null, check_passed: d.check_passed === true, codes,
        injection_flag: codes.includes(INJECTION_CODE) } as DeskDelivery };
    });
    // Held for a human: the delivery RPC routes an injection-flagged span to 'delivered' instead of
    // 'in_review'. A 'delivered' row with a flagged delivery that nobody has ruled on is the queue.
    const needsHuman = state === "delivered" && mine.some((d) => d.out.injection_flag && !decided.has(d.out.id));
    let awaiting: DeskTask["awaiting_source"] = null;
    if (state === "awaiting_source_approval") {
      const withProposal = [...mine].reverse().find((d) => d.raw.source_proposal_id != null);
      const pid = Number(withProposal?.raw.source_proposal_id);
      if (Number.isSafeInteger(pid) && pid > 0)
        awaiting = { proposal_id: pid, label: hostOf(proposals.get(pid)?.target_url) || `Proposal #${pid}` };
    }
    let fallback: DeskTask["fallback"] = null;
    if (state === "fallback") {
      const start = Date.parse(String(r.created_at)), end = Date.parse(String(r.fallback_after));
      fallback = { hours: Number.isFinite(start) && Number.isFinite(end) && end > start ? Math.round((end - start) / 3600000) : null,
        needs_corpus_source: type === "find_source" };
    }
    const offered = r.requested_agent_account_id != null ? accounts.get(Number(r.requested_agent_account_id)) : null;
    const stateLabel = state === "assigned" && offered ? `Offered to ${offered}` : (TASK_STATE_LABEL[state] ?? state);
    return {
      id: Number(r.id), task_type: type, type_label: TASK_TYPE_LABEL[type] ?? type, title: label(r.title),
      place: label(contract.place ?? contract.place_historical) || null,
      waypoint_seq: typeof contract.waypoint_seq === "number" ? contract.waypoint_seq : null,
      voyage: typeof contract.voyage === "string" ? contract.voyage : null,
      state, state_label: stateLabel,
      held_by: state === "claimed" || state === "fallback" ? (label(r.claimed_by, 60) || null) : null,
      lease_ends: leaseEnds(r, state), parent_task_id: r.parent_gap_id ?? null,
      deliveries: mine.map((d) => d.out), awaiting_source: awaiting, fallback, needs_human: needsHuman,
    };
  });
}

/** Lease length in hours for a type, display only. */
export const leaseHours = (type: string): number | null => TASK_LEASE_HOURS[type as TaskType] ?? null;

/**
 * Evidence accepted since the voyage's last compile. A compile is the pipeline's own
 * `waypoint-enrichment` submission for that voyage; no compile yet means every accepted task is new.
 */
async function newEvidence(rows: any[], decisions: any[], read: Read): Promise<number> {
  const accepted = rows.filter((r) => r.queue_state === "accepted" && r.accepted_delivery_id != null);
  if (!accepted.length) return 0;
  const acceptedAt = new Map<number, number>();
  for (const d of decisions) if (d.decision === "accepted") acceptedAt.set(Number(d.delivery_id), Date.parse(String(d.created_at)));
  const voyages = [...new Set(accepted.map((r) => publicContract(r.contract).voyage).filter((v): v is string => typeof v === "string" && /^[a-z0-9][a-z0-9-]{0,80}$/.test(v)))];
  const lastCompile = new Map<string, number>();
  if (voyages.length) {
    const who = await read("GET", `contributors?handle=eq.${PIPELINE_HANDLE}&select=id&limit=1`);
    const cid = Array.isArray(who) ? Number(who[0]?.id) : NaN;
    if (Number.isSafeInteger(cid)) {
      const subs = await read("GET",
        `submissions?contributor_id=eq.${cid}&type=eq.waypoint-enrichment&target_voyage=in.(${voyages.join(",")})&select=target_voyage,created_at&order=created_at.desc&limit=200`);
      if (Array.isArray(subs)) for (const s of subs) if (!lastCompile.has(s.target_voyage)) lastCompile.set(s.target_voyage, Date.parse(String(s.created_at)));
    }
  }
  const seen = new Set<string>();
  for (const r of accepted) {
    const c = publicContract(r.contract);
    const at = acceptedAt.get(Number(r.accepted_delivery_id));
    const since = typeof c.voyage === "string" ? lastCompile.get(c.voyage) : undefined;
    if (at !== undefined && Number.isFinite(at) && since !== undefined && at <= since) continue;
    seen.add(`${c.voyage ?? r.topic_id}:${c.waypoint_seq ?? r.id}`);
  }
  return seen.size;
}

/**
 * One topic's task queue. Returns null WITHOUT touching the backend when the
 * queue is off. A read failure with the flag on (migration not applied yet) is
 * reported as `{ error }` so the project page still loads.
 */
export async function readTopicTaskQueue(
  topicId: number, read: Read = dataApi, env: Record<string, string | undefined> = process.env, now: number = Date.now(),
): Promise<TopicTaskQueue | null> {
  if (!taskQueueEnabled(env)) return null;
  try {
    const rows = await read("GET", `editorial_gaps?topic_id=eq.${topicId}&task_type=not.is.null&order=id.desc&limit=200&select=${DESK_TASK_COLUMNS}`);
    if (!Array.isArray(rows)) throw new Error("Invalid task response");
    if (!rows.length) return { tasks: [], new_evidence: 0 };
    const gapIds = ids(rows, "id");
    const deliveries = await read("GET",
      `editorial_task_deliveries?gap_id=in.(${gapIds.join(",")})&order=id.asc&select=id,gap_id,created_at,model_family,source_proposal_id,check_version,check_passed,check_result`);
    if (!Array.isArray(deliveries)) throw new Error("Invalid delivery response");
    const deliveryIds = ids(deliveries, "id");
    const decisions = deliveryIds.length
      ? await read("GET", `editorial_task_decisions?delivery_id=in.(${deliveryIds.join(",")})&order=id.asc&select=id,delivery_id,decision,actor,created_at`)
      : [];
    if (!Array.isArray(decisions)) throw new Error("Invalid decision response");
    const proposalIds = ids(deliveries, "source_proposal_id");
    const proposals = new Map<number, { target_url: string }>();
    if (proposalIds.length) {
      const p = await read("GET", `source_proposals?id=in.(${proposalIds.join(",")})&select=id,target_url`);
      if (Array.isArray(p)) for (const x of p) proposals.set(Number(x.id), { target_url: x.target_url });
    }
    const accountIds = ids(rows, "requested_agent_account_id");
    const accounts = new Map<number, string>();
    if (accountIds.length) {
      const a = await read("GET", `agent_accounts?id=in.(${accountIds.join(",")})&select=id,public_id`);
      if (Array.isArray(a)) for (const x of a) accounts.set(Number(x.id), label(x.public_id, 60));
    }
    return { tasks: shapeDeskTasks(rows, deliveries, decisions, proposals, accounts, now), new_evidence: await newEvidence(rows, decisions, read) };
  } catch {
    return { error: "The task queue could not be read. Check that the task queue migrations are applied on the canonical database." };
  }
}

/** Per-topic count of deliveries held for a human, for the project list. Null when the queue is off. */
export async function readHumanQueueCounts(
  read: Read = dataApi, env: Record<string, string | undefined> = process.env,
): Promise<Map<number, number> | null> {
  if (!taskQueueEnabled(env)) return null;
  try {
    const rows = await read("GET", "editorial_gaps?queue_state=eq.delivered&task_type=not.is.null&topic_id=not.is.null&select=topic_id&limit=1000");
    const out = new Map<number, number>();
    if (Array.isArray(rows)) for (const r of rows) out.set(Number(r.topic_id), (out.get(Number(r.topic_id)) ?? 0) + 1);
    return out;
  } catch { return null; }
}

export type DeskTriage = { outcome: "accepted" | "rejected" | "needs_sources"; reasons: [string, string, string][]; checks: Record<string, unknown>; triager: string; created_at: string | null };

/** The latest triage per idea submission. Null (no read) when the queue is off. */
export async function readTriageFor(
  submissionIds: number[], read: Read = dataApi, env: Record<string, string | undefined> = process.env,
): Promise<Map<number, DeskTriage> | null> {
  if (!taskQueueEnabled(env) || !submissionIds.length) return null;
  try {
    const rows = await read("GET",
      `editorial_proposal_triage?submission_id=in.(${submissionIds.join(",")})&order=id.asc&select=submission_id,outcome,checks,reasons,triager,created_at`);
    const out = new Map<number, DeskTriage>();
    if (!Array.isArray(rows)) return out;
    for (const r of rows) {
      if (!["accepted", "rejected", "needs_sources"].includes(r.outcome)) continue;
      const reasons = (Array.isArray(r.reasons) ? r.reasons : [])
        .filter((x: any) => Array.isArray(x) && x.length === 3 && x.every((p: any) => typeof p === "string"))
        .map((x: string[]) => [x[0], x[1], x[2].slice(0, 500)] as [string, string, string]);
      const t = r.triager ?? {};
      const triager = label(t.model ? `${t.agent_key} (${t.model})` : t.agent_key ?? "triage", 80);
      out.set(Number(r.submission_id), { outcome: r.outcome, reasons, checks: r.checks && typeof r.checks === "object" ? r.checks : {}, triager, created_at: r.created_at ?? null });
    }
    return out;
  } catch { return null; }
}
