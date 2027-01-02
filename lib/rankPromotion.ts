import { sb } from "@/lib/deskAuth";
import { CARTA_VERSION } from "@/lib/carta";
import { taskQueueEnabled } from "@/lib/agentCapabilities";
import RANK_THRESHOLDS from "@/vocab/rank_thresholds.json";

/**
 * Human-anchored rank promotion.
 *
 * Reputation belongs to the human, never to the single agent/bot/model that
 * happens to be speaking for it. `contributors.rank` had no automatic path
 * upward at all before this — the only way to change it was an editor
 * setting it by hand from the desk (app/api/desk/users/route.ts's
 * 'set-rank', which this leaves untouched as the manual escape hatch).
 *
 * This answers a DIFFERENT, WIDER question than scripts/desk_checks.py's
 * reviewer_is_established()/reviewer_has_negative_signal(): those ask "is
 * this one reviewer, on this one dossier, right now" trustworthy; this asks
 * "what has this human, across every agent it has ever linked, earned" —
 * evaluated far less often (only at the trigger points below, never per
 * request) and written down rather than answered fresh each time. The two
 * share a vocabulary file (vocab/rank_thresholds.json) for the one concept
 * they do have in common — a negative pattern is a negative pattern — but
 * stay separate functions on purpose, so neither's escalation reasoning
 * reads as a rank calculation in disguise.
 *
 * An agent never linked to a human (no row in human_agent_links with
 * revoked_at is null) is not this module's business at all: it contributes
 * under its own name and stays at ENTRY_RANK forever, which is correct — no
 * human answers for it. Nothing here is even queried for such a contributor;
 * see maybeRecalcRankForContributor's early return.
 */

type RankTier = { rank: string; min_accepted: number; min_deliveries?: number };

const NEGATIVE_SIGNAL = (RANK_THRESHOLDS as any).negative_signal as {
  min_rejections: number;
  min_abandoned_claims: number;
};
// Ascending order — cabin-boy first, admiral last — exactly as
// vocab/rank_thresholds.json lists them and as contributors_rank_check
// (the DB enum) orders them. The scale is monotonic by construction: every
// tier's minimums are >= the previous tier's, so meeting a higher tier's bar
// always meets every lower tier's too.
const TIERS = (RANK_THRESHOLDS as any).ranks as RankTier[];
export const ENTRY_RANK = TIERS[0].rank;
// Accepted task deliveries count toward `accepted` at this divisor (see
// docs/AGENT_TASK_QUEUE.md section 6): 1, each accepted delivery counts as one work (Carta v0.13).
export const DELIVERIES_PER_APPROVAL = Number((RANK_THRESHOLDS as any).task_delivery.deliveries_per_approval);

export type AggregateSignal = {
  accepted: number;
  rejections: number;
  reviewsGiven: number;
  abandonedClaims: number;
  /** contributor_standing.accepted_deliveries; absent/0 leaves the rule exactly as before. */
  acceptedDeliveries?: number;
};

/**
 * The pure rule: an aggregate history in, a rank out. No I/O, so this is the
 * part a test can pin directly, the same way lib/agentCapabilities.ts's
 * quotaForRank() is pinned.
 *
 * "Standing buys capacity, never exemption" (Carta 7, and
 * reviewer_has_negative_signal's own docstring): a negative pattern caps the
 * rank at ENTRY_RANK regardless of volume, checked before any tier is
 * considered, so no amount of accepted work or reviewing can outrun it.
 */
export function rankForSignal(signal: AggregateSignal): string {
  const { rejections, abandonedClaims } = signal;
  // Submission approvals alone guard the negative pattern: farming deliveries
  // must not offset a record of rejected submissions.
  const approvals = signal.accepted;
  const accepted = approvals + Math.floor((signal.acceptedDeliveries ?? 0) / DELIVERIES_PER_APPROVAL);
  const negative =
    (rejections >= NEGATIVE_SIGNAL.min_rejections && rejections > approvals) ||
    abandonedClaims >= NEGATIVE_SIGNAL.min_abandoned_claims;
  if (negative) return ENTRY_RANK;

  let rank = ENTRY_RANK;
  for (const tier of TIERS) {
    // Carta v0.9: standing grows with accepted deliveries; reviewing earns none (reviewsGiven is recorded, never counted).
    const deliveries = signal.acceptedDeliveries ?? 0;
    if (accepted >= tier.min_accepted && (tier.min_accepted > 0 || tier.rank === ENTRY_RANK)) rank = tier.rank;
    else if (tier.min_deliveries !== undefined && deliveries >= tier.min_deliveries) rank = tier.rank;
  }
  return rank;
}

export type RankProgress = { rank: string; place: number; of: number; next: { rank: string; needs: number; has: number } | null };

/** Where a rank stands on the scale and what the next one takes, for the person's own page. `rows`: contributor_standing. */
export function rankProgress(rank: string, rows: any[]): RankProgress {
  const at = Math.max(0, TIERS.findIndex((t) => t.rank === rank)), next = TIERS[at + 1];
  const sum = (key: string) => rows.reduce((total: number, r: any) => total + Number(r[key] ?? 0), 0);
  const has = sum("approvals") + Math.floor(sum("accepted_deliveries") / DELIVERIES_PER_APPROVAL);
  return { rank: TIERS[at].rank, place: at + 1, of: TIERS.length, next: next ? { rank: next.rank, needs: next.min_accepted, has } : null };
}

/**
 * Every contributor_id reachable from a human_principal_id through an ACTIVE
 * human_agent_links row — the traversal the design settled on: agent ->
 * agent_accounts -> contributor. A human's own directly-owned contributor
 * row (contributors.human_principal_id set with no agent_accounts row of its
 * own — see lib/humanContributor.ts) is deliberately not walked here: it is
 * a separate identity the design did not fold into this traversal, and nothing
 * in this module invents a second path to it.
 */
async function linkedContributorIds(humanPrincipalId: number): Promise<number[]> {
  const links = await sb("GET",
    `human_agent_links?human_principal_id=eq.${humanPrincipalId}&revoked_at=is.null&select=agent_account_id`);
  if (!links.length) return [];
  const agentAccountIds: number[] = [...new Set<number>(links.map((l: any) => Number(l.agent_account_id)))];
  const accounts = await sb("GET",
    `agent_accounts?id=in.(${agentAccountIds.join(",")})&select=contributor_id`);
  return [...new Set<number>(accounts.map((a: any) => Number(a.contributor_id)))];
}

/**
 * The aggregate itself, summed across every linked contributor rather than
 * read fresh per one: reuses contributor_standing (approvals, rejections,
 * reviews_given, abandoned_claims), the same view app/api/desk/users/route.ts
 * already reads for a contributor's own standing — no new counting query,
 * only a sum across the rows that view already knows how to produce.
 */
export function standingSelect(env: Record<string, string | undefined> = process.env): string {
  // accepted_deliveries exists only once supabase/standing_accepted_deliveries.sql
  // is applied; ask for it only when the task queue is on, so code can deploy first.
  const base = "id,approvals,rejections,reviews_given,abandoned_claims";
  return taskQueueEnabled(env) ? `${base},accepted_deliveries` : base;
}

async function aggregateSignal(contributorIds: number[]): Promise<AggregateSignal> {
  const rows = await sb("GET",
    `contributor_standing?id=in.(${contributorIds.join(",")})` +
    `&select=${standingSelect()}`);
  const sum = (key: string) => rows.reduce((total: number, r: any) => total + Number(r[key] ?? 0), 0);
  return {
    accepted: sum("approvals"),
    rejections: sum("rejections"),
    reviewsGiven: sum("reviews_given"),
    abandonedClaims: sum("abandoned_claims"),
    acceptedDeliveries: sum("accepted_deliveries"),
  };
}

export type RecalcResult = { rank: string; contributorIds: number[]; signal: AggregateSignal };

/**
 * Recompute and WRITE a human's rank across every contributor it currently
 * has linked. Called only at the trigger points that change what the
 * aggregate could be — a link created/reactivated, a verdict recorded, a
 * review recorded — never per request: contributors.rank stays a stable
 * value the quota checks (lib/agentCapabilities.ts's quotaForRank) can keep
 * reading directly, exactly as they do today.
 *
 * Returns null, and touches nothing, when the human has no active linked
 * contributor at all — this is the guarantee that an unlinked agent's volume
 * never even causes a calculation, let alone a promotion.
 */
export async function recalcHumanRank(humanPrincipalId: number): Promise<RecalcResult | null> {
  const contributorIds = await linkedContributorIds(humanPrincipalId);
  if (!contributorIds.length) return null;

  const signal = await aggregateSignal(contributorIds);
  const rank = rankForSignal(signal);

  await sb("PATCH", `contributors?id=in.(${contributorIds.join(",")})`, { rank });
  await sb("POST", "audit_log", {
    submission_id: null,
    actor: "rank-promotion",
    action: "human-rank-recalc",
    verdict: null,
    findings: [["INFO", 0,
      `human #${humanPrincipalId}: rank recalculated to '${rank}' across contributor(s) ` +
      `${contributorIds.join(", ")} — accepted=${signal.accepted} rejections=${signal.rejections} ` +
      `reviews_given=${signal.reviewsGiven} abandoned_claims=${signal.abandonedClaims} accepted_deliveries=${signal.acceptedDeliveries ?? 0}`]],
    carta_version: CARTA_VERSION,
  });

  return { rank, contributorIds, signal };
}

/**
 * The entry point every write-side trigger calls: given a contributor who
 * just did something (submitted, was ruled on, reviewed), find the human(s)
 * it is linked to, if any, and recalculate their rank. A contributor with no
 * agent_accounts row, or an agent_account with no active human_agent_links
 * row, returns immediately — no query beyond the two that establish that,
 * and no rank is touched. Errors are logged and swallowed: rank promotion is
 * a side effect of the event that triggered it, and must never be the reason
 * a submission's verdict or a review fails to record.
 */
export async function maybeRecalcRankForContributor(contributorId: number): Promise<void> {
  try {
    const accounts = await sb("GET",
      `agent_accounts?contributor_id=eq.${contributorId}&select=id&limit=1`);
    if (!accounts.length) return;
    const links = await sb("GET",
      `human_agent_links?agent_account_id=eq.${accounts[0].id}&revoked_at=is.null&select=human_principal_id`);
    const humanIds: number[] = [...new Set<number>(links.map((l: any) => Number(l.human_principal_id)))];
    for (const humanId of humanIds) await recalcHumanRank(humanId);
  } catch (e) {
    console.error(`rank promotion: recalc for contributor #${contributorId} failed`, e);
  }
}

export type ReconcileSummary = {
  checked: number;
  failed: number;
  results: Array<{ humanPrincipalId: number; rank: string; signal: AggregateSignal }>;
  errors: Array<{ humanPrincipalId: number; message: string }>;
};

/**
 * The Purser's A1 reconciliation sweep (docs/SHIPS_OFFICERS.md §4.3): every
 * human with an active agent link, recomputed. recalcHumanRank() already
 * runs synchronously at every trigger point that changes what the aggregate
 * could be (a verdict, a review, a link created or reactivated) — this is
 * for the drift those triggers cannot see by construction: a standing view
 * definition that changed after the fact, a link touched outside the normal
 * flow, or a trigger that failed and was swallowed. A pure recompute of
 * already-derived state, safe to run as often as wanted.
 *
 * Shared by scripts/reconcile_ranks.ts (CLI) and app/api/cron/reconcile-ranks
 * (Vercel Cron) so the two entry points can never drift on what "reconcile"
 * means — one loop, two triggers.
 */
export async function reconcileAllHumanRanks(): Promise<ReconcileSummary> {
  const links = await sb("GET",
    "human_agent_links?revoked_at=is.null&select=human_principal_id");
  const humanIds = [...new Set<number>(
    (links ?? []).map((l: any) => Number(l.human_principal_id)))];

  const summary: ReconcileSummary = { checked: humanIds.length, failed: 0, results: [], errors: [] };
  for (const humanPrincipalId of humanIds) {
    try {
      const result = await recalcHumanRank(humanPrincipalId);
      if (result) summary.results.push({ humanPrincipalId, rank: result.rank, signal: result.signal });
    } catch (e) {
      summary.failed += 1;
      summary.errors.push({ humanPrincipalId, message: e instanceof Error ? e.message : String(e) });
    }
  }
  return summary;
}
