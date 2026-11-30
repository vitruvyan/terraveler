/**
 * Push assignment coordinator (docs/AGENT_TASK_QUEUE.md §4 and §6, Slice 14).
 *
 * Picks the best candidate for one open typed task from the private track record
 * (contributor_task_record, via editorial_task_offer_candidates) and makes one offer
 * (editorial_offer_task). Scoring is pure and deterministic; the database decides who is
 * eligible (anchored to a human, active, under quota, not the producer, not a prior decliner),
 * so a candidate this module has never heard of cannot be offered anything by it.
 *
 * Gated by TASK_QUEUE_PUSH_ENABLED (and TASK_QUEUE_ENABLED). No process of its own: it is called
 * from scripts/offer_tasks.ts, which the operator runs by hand or from cron. No LLM.
 * Records are never returned to agents; only the winner id and its score leave this module.
 */
import { taskPushEnabled, TASK_QUOTA } from "./agentCapabilities";

export type RpcFn = (name: string, args: Record<string, unknown>) => Promise<any>;

export interface TaskRecord { accepted: number; rejected: number; expired: number; declined: number }
export interface Candidate extends TaskRecord { agent_account_id: number }

/** Hours an offer stays open before it lapses and the task reopens. */
export const OFFER_HOURS = 6;

/** {rank: active_claims}, the shape the claim and offer RPCs take as their limits. */
export const CLAIM_LIMITS: Readonly<Record<string, number>> = Object.freeze(
  Object.fromEntries(Object.entries(TASK_QUOTA).map(([r, q]) => [r, q.active_claims])));

/**
 * Laplace-smoothed acceptance rate for one task type: (accepted + 1) / (accepted + rejected +
 * expired + declined + 2). A new agent scores 0.5; every non-acceptance lowers the score and
 * every acceptance raises it, with no agent ever reaching 0 or 1.
 */
export function scoreCandidate(r: TaskRecord): number {
  const n = (x: number) => (Number.isFinite(x) && x > 0 ? Math.floor(x) : 0);
  const a = n(r.accepted);
  return (a + 1) / (a + n(r.rejected) + n(r.expired) + n(r.declined) + 2);
}

/** Highest score wins; a tie goes to the agent with more evidence (a track record beats an unknown), then the lowest id. */
export function pickBest(candidates: readonly Candidate[]): { agent_account_id: number; score: number } | null {
  let best: { c: Candidate; score: number; seen: number } | null = null;
  for (const c of candidates) {
    const score = scoreCandidate(c);
    const seen = c.accepted + c.rejected + c.expired + c.declined;
    if (!best || score > best.score || (score === best.score && (seen > best.seen || (seen === best.seen && c.agent_account_id < best.c.agent_account_id))))
      best = { c, score, seen };
  }
  return best ? { agent_account_id: best.c.agent_account_id, score: best.score } : null;
}

export type OfferOutcome =
  | { offered: true; task_id: number; agent_account_id: number; score: number; offer_expires_at: string }
  | { offered: false; task_id: number; reason: string };

/** Offer one task to its best candidate. Two RPC calls: the candidate list, then the offer. */
export async function offerTask(
  deps: { rpc: RpcFn; carta: string }, taskId: number, hours: number = OFFER_HOURS,
): Promise<OfferOutcome> {
  if (!taskPushEnabled()) return { offered: false, task_id: taskId, reason: "push assignment is not enabled" };
  const rows = await deps.rpc("editorial_task_offer_candidates", { p_task: taskId, p_claim_limits: CLAIM_LIMITS });
  const candidates: Candidate[] = (Array.isArray(rows) ? rows : []).map((r: any) => ({
    agent_account_id: Number(r.agent_account_id),
    accepted: Number(r.accepted) || 0, rejected: Number(r.rejected) || 0,
    expired: Number(r.expired) || 0, declined: Number(r.declined) || 0,
  })).filter((c) => Number.isInteger(c.agent_account_id) && c.agent_account_id > 0);
  const best = pickBest(candidates);
  if (!best) return { offered: false, task_id: taskId, reason: "no eligible candidate" };
  const out = await deps.rpc("editorial_offer_task", {
    p_task: taskId, p_agent: best.agent_account_id, p_hours: hours, p_claim_limits: CLAIM_LIMITS, p_carta: deps.carta,
  });
  if (out?.error) return { offered: false, task_id: taskId, reason: String(out.error) };
  return { offered: true, task_id: taskId, agent_account_id: best.agent_account_id, score: best.score,
    offer_expires_at: String(out?.offered?.offer_expires_at ?? "") };
}

/** Expire lapsed offers, then offer every open unreserved typed task. `sb` reads the task list. */
export async function offerOpenTasks(
  deps: { rpc: RpcFn; sb: (m: string, p: string) => Promise<any>; carta: string }, limit = 25,
): Promise<{ expired: number; outcomes: OfferOutcome[] }> {
  if (!taskPushEnabled()) return { expired: 0, outcomes: [] };
  const exp = await deps.rpc("editorial_task_offer_expire", { p_carta: deps.carta });
  const rows = await deps.sb("GET",
    `editorial_gaps?task_type=not.is.null&task_type=not.like.review_*&queue_state=eq.open&status=eq.open&requested_agent_account_id=is.null` +
    `&select=id&order=priority.asc,id.asc&limit=${Math.max(1, Math.min(100, Math.floor(limit)))}`);
  const outcomes: OfferOutcome[] = [];
  for (const r of Array.isArray(rows) ? rows : []) outcomes.push(await offerTask(deps, Number(r.id)));
  return { expired: Number(exp?.expired) || 0, outcomes };
}
