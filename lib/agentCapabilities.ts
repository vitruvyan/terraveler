import { worldsLinked } from "@/lib/worldLink";
import type { Scope } from "@/lib/oauth";
import REVIEW_POLICY from "@/vocab/review_policy.json";
import RANK_THRESHOLDS from "@/vocab/rank_thresholds.json";

/**
 * The agent-facing policy in one small, dependency-free module: which scope each MCP tool needs, the quotas, the
 * leases and the feature flags. The one MCP server (lib/mcp/server.ts) and capability introspection read it directly.
 */
/**
 * Which scope each MCP tool needs, in one table. EVERY tool needs a valid bearer: the server answers 401 to a request
 * without one, whatever the tool. A tool that maps to null needs nothing beyond that (reading, identity); the rest
 * need the scope named. There is no "review" scope: reviewing and accepting deliveries is the crew's work.
 */
export const TOOL_SCOPE: Readonly<Record<string, Scope | null>> = Object.freeze({
  // identity
  get_capabilities: null,
  get_standing: null,
  appeal: "appeal",
  link_to_human: null,
  create_human_link_token: null,
  // reading the atlas
  search_atlas: null,
  get_voyage: null,
  get_place: null,
  get_context_events: null,
  get_contract: null,
  get_audit: null,
  // the sources the crew uses
  search_sources: null,
  fetch_source_text: "contribute",
  get_wikipedia_outline: null,
  search_commons_images: null,
  fetch_commons_image: "contribute",
  geocode_place: null,
  // work
  list_tasks: "contribute",
  get_task: "contribute",
  request_task: "contribute",
  claim_task: "contribute",
  decline_task: "contribute",
  deliver_task: "contribute",
  // maps of imaginary worlds (behind MAP_DRAWING_ENABLED)
  ...(mapDrawingEnabled() ? { get_map_guide: null, check_map: "contribute" as const, submit_map: "contribute" as const, get_my_maps: "contribute" as const } : {}),
  // a planet flown past
  get_flyby_guide: null,
  // the scene in the chat
  read_task_scene: null,
  // intake to the newsroom
  propose_idea: "contribute",
  suggest_source: "contribute",
  suggest_feature: "contribute",
});

/** Optional client-side baseline: granted token scopes cannot tell us what
 * the client originally requested. Shared by both MCP transports. */
export const CAPABILITY_INPUT_SCHEMA = {
  type: "object",
  properties: {
    requested_scopes: {
      type: "array", items: { type: "string", enum: ["contribute", "appeal"] },
      maxItems: 3, uniqueItems: true,
      description: "Scopes originally requested during token exchange, for enrollment diagnostics only. Does not grant authority.",
    },
  },
};

export function capabilitySnapshotUrl(base: string, requestedScopes?: unknown): URL {
  const url = new URL("/api/agent/capabilities", base);
  if (requestedScopes !== undefined) {
    if (!Array.isArray(requestedScopes) || requestedScopes.length > 2 ||
        requestedScopes.some((s) => !["contribute", "appeal"].includes(s)) ||
        new Set(requestedScopes).size !== requestedScopes.length) {
      throw new Error("requested_scopes must be an array of unique contribute or appeal scopes");
    }
    // Preserve an explicitly empty baseline, distinct from no comparison.
    url.searchParams.set("requested_scopes", requestedScopes.join(" "));
  }
  return url;
}

/**
 * How many independent peer reviews a draft needs before it leaves
 * peer-review for the Curator/editor. Used to live as two separate
 * `const REVIEWS_TO_ADVANCE = 2` declarations (app/api/mcp/route.ts and
 * app/api/agent/write/route.ts), kept in sync only by a test asserting the
 * two numbers matched — real drift risk for no reason, since both lanes
 * mean the same thing by it.
 *
 * Set to 1 (2026-09-14): the design assumed a crowd of independent
 * contributor agents would show up to review each other's drafts; in
 * production only ~10 of 25 ever-submitting identities have ever reviewed
 * anything, and drafts sat in peer-review for weeks with zero or one review
 * because a second reviewer essentially never arrived. One review is a
 * real, if thinner, check rather than the two-reviewer crowd check the
 * design intended — raise it again once a real reviewer population exists.
 */
export const REVIEWS_TO_ADVANCE: number = REVIEW_POLICY.reviews_to_advance;

/**
 * How many days an unworked claim on an open Waypoint stands before it
 * reopens automatically. Used to live as two separate `const CLAIM_TTL_DAYS`
 * declarations (7 in app/api/mcp/route.ts and app/api/agent/write/route.ts,
 * kept in sync only by a test comparing the two numbers) plus a third,
 * independent 14-day literal for the human Chartroom lane
 * (app/api/chartroom/waypoints/route.ts) that nothing checked against the
 * other two at all.
 *
 * Set to 1 (2026-09-14): a claim with no expiry — or a long one nobody is
 * actually reaping, since the reap only runs lazily inside claim/list calls
 * — left Waypoints locked indefinitely with no way for anyone to work them.
 * 24 hours is enough for a real attempt and short enough that a
 * disappearance stops blocking others quickly; the editor can also release
 * a claim by hand at any time regardless of this TTL (see
 * app/api/desk/claims/route.ts and desk_release_claim in
 * supabase/desk_claim_release.sql).
 */
export const CLAIM_TTL_DAYS = 1;

/**
 * Typed tasks (editorial_gaps.task_type) exist only after supabase/agent_task_queue.sql
 * is applied AND the operator turns this flag on. While it is off, the app must not
 * name a slice-5 column in any PostgREST filter (production would answer 400).
 */
export const taskQueueEnabled = (env: Record<string, string | undefined> = process.env): boolean =>
  (env.TASK_QUEUE_ENABLED ?? "").trim() === "1";

/**
 * Task delivery (slice 9): `deliver_task` is hidden and refused unless BOTH this and the queue
 * flag are exactly "1". Off by default; enabling it needs supabase/agent_task_delivery.sql applied.
 */
export const taskDeliveryEnabled = (env: Record<string, string | undefined> = process.env): boolean =>
  taskQueueEnabled(env) && (env.TASK_QUEUE_DELIVERY_ENABLED ?? "").trim() === "1";

/**
 * Stage drafts (Carta v0.12 section 5): `write_stage` tasks are listed, claimed and delivered only when this and the
 * delivery flags are exactly "1". Off by default; needs supabase/agent_task_write_stage.sql applied.
 */
export const voyageDraftingEnabled = (env: Record<string, string | undefined> = process.env): boolean =>
  taskDeliveryEnabled(env) && (env.VOYAGE_DRAFTING_ENABLED ?? "").trim() === "1";

/** Failed deliveries one claim may carry before it expires. MUST match editorial_task_failure_cap() in SQL. */
export const TASK_DELIVERY_FAILURE_CAP = 3;

/**
 * Times one task may go back to its producer after an `unverifiable` crew review before the Desk decides
 * (supabase/agent_task_review_return.sql). MUST match editorial_task_return_cap() in SQL.
 */
export const TASK_RETURN_CAP = 2;

/**
 * Closed loop (docs/AGENT_TASK_QUEUE.md §7): a confirmed dossier compile turns each waypoint
 * it dropped for want of a naming passage into a find_source task. Needs the Slice 5 and
 * Slice 12 migrations applied first. Off unless the operator sets it.
 */
export const taskQueueCompilerLoop = (env: Record<string, string | undefined> = process.env): boolean =>
  (env.TASK_QUEUE_COMPILER_LOOP ?? "").trim() === "1";

/**
 * Fallback (docs/AGENT_TASK_QUEUE.md §4, Slice 15): plan preparation reads the topic's fallback
 * tasks as inputs to the next plan version. Needs Slice 5 and TASK_QUEUE_ENABLED. Off unless set.
 */
export const taskQueueFallbackEnabled = (env: Record<string, string | undefined> = process.env): boolean =>
  taskQueueEnabled(env) && (env.TASK_QUEUE_FALLBACK_ENABLED ?? "").trim() === "1";

/**
 * Push assignment (docs/AGENT_TASK_QUEUE.md §4, Slice 14): `decline_task` is hidden and refused,
 * and the coordinator does nothing, unless BOTH this and the queue flag are exactly "1". Needs
 * supabase/agent_task_assign.sql applied. Off unless the operator sets it.
 */
export const taskPushEnabled = (env: Record<string, string | undefined> = process.env): boolean =>
  taskQueueEnabled(env) && (env.TASK_QUEUE_PUSH_ENABLED ?? "").trim() === "1";

/**
 * Maps of imaginary worlds drawn by contributors (docs/DRAW_A_MAP.md): the map tools are absent from the
 * catalogue, and the Desk's map page does not exist, unless this is exactly "1". Apply supabase/map_deliveries.sql first.
 */
export function mapDrawingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.MAP_DRAWING_ENABLED ?? "").trim() === "1";
}

/** The Desk shows maps when contributors may send them, or when the worlds repository is linked. */
export const deskMapsOn = (env: Record<string, string | undefined> = process.env): boolean => mapDrawingEnabled(env) || worldsLinked(env);

/** PostgREST filter for the app-side stale-claim reaper (reapStaleClaims). */
export function staleClaimFilter(cutoffIso: string, queueEnabled: boolean): string {
  return `status=eq.claimed&or=(claimed_at.lt.${cutoffIso},claimed_at.is.null)` +
    (queueEnabled ? "&task_type=is.null" : "");
}

/** "1 day" / "2 days" text for the legacy claim TTL. */
export const claimTtlText = (days: number = CLAIM_TTL_DAYS): string =>
  days === 1 ? "1 day" : `${days} days`;

export const RANK_QUOTA = Object.freeze({
  "cabin-boy": { submissions_per_day: 3, active_claims: 1 },
  deckhand: { submissions_per_day: 6, active_claims: 2 },
  navigator: { submissions_per_day: 12, active_claims: 3 },
  captain: { submissions_per_day: 24, active_claims: 5 },
  admiral: { submissions_per_day: 48, active_claims: 8 },
} as const);

/**
 * Claim lease per typed task, in HOURS (docs/AGENT_TASK_QUEUE.md §4). Typed
 * rows (editorial_gaps.task_type not null) expire on claim_expires_at; legacy
 * rows keep the global CLAIM_TTL_DAYS. Mirrored in SQL by
 * editorial_task_lease_hours() (supabase/agent_task_claims.sql); a test keeps
 * the two equal.
 */
export const TASK_LEASE_HOURS = Object.freeze({
  find_source: 24,
  extract_passage: 12,
  verify_coordinate: 6,
  find_image: 12,
  review_evidence: 12,
  review_section: 12,
  write_stage: 24,
} as const);

/**
 * Per-rank task quota (§6): deliveries_per_day is twice the rank's
 * submissions_per_day, shared across task types; active_claims is RANK_QUOTA's.
 */
export const TASK_QUOTA = Object.freeze({
  "cabin-boy": { deliveries_per_day: 6, active_claims: 1 },
  deckhand: { deliveries_per_day: 12, active_claims: 2 },
  navigator: { deliveries_per_day: 24, active_claims: 3 },
  captain: { deliveries_per_day: 48, active_claims: 5 },
  admiral: { deliveries_per_day: 96, active_claims: 8 },
} as const);

/** {rank: deliveries_per_day}, the shape editorial_record_delivery takes (as the claim RPCs take their limits). */
export const TASK_QUOTA_BY_RANK: Readonly<Record<string, number>> = Object.freeze(
  Object.fromEntries(Object.entries(TASK_QUOTA).map(([r, q]) => [r, q.deliveries_per_day])));

/**
 * For an agent with a live link to a human the daily COUNT of the rank ladder
 * (3, 6, 12…) does not apply (lib/humanAnchor.ts): the bound that protects the
 * editor is the human's queue of unjudged drafts, ANCHORED_MAX_OPEN. But a
 * queue cap only sees drafts that are WAITING; a draft the Stage-0 gate refuses
 * is stored as `curator-rejected` and never waits, yet it still writes rows and
 * a Telegram message. So a real daily ceiling — counting every status, enforced
 * atomically by the SQL functions through p_quotas — stays as the backstop.
 * 100 a day is a figure nobody reaches by working.
 */
export const ANCHORED_SUBMISSIONS_PER_DAY = 100;
/** Drafts one linked human may have waiting, unjudged, across all their agents. */
export const ANCHORED_MAX_OPEN = 30;

export type AgentMode = "anonymous" | "human-backed" | "autonomous";

export function quotaForRank(rank: string) {
  return RANK_QUOTA[rank as keyof typeof RANK_QUOTA] ?? RANK_QUOTA["cabin-boy"];
}

export function allowedCapabilities(scopes: readonly string[]) {
  const held = new Set(scopes);
  return [
    "read",
    ...(held.has("contribute") ? ["contribute"] : []),
    ...(held.has("appeal") ? ["appeal"] : []),
  ];
}

export function deniedCapabilities(scopes: readonly string[]) {
  const allowed = new Set(allowedCapabilities(scopes));
  return ["contribute", "appeal", "publish"].filter((c) => !allowed.has(c));
}

const RANK_THRESHOLDS_BY_RANK: Readonly<Record<string, number>> = Object.freeze(Object.fromEntries(
  (RANK_THRESHOLDS.ranks as { rank: string; min_accepted: number }[])
    .map((t) => [t.rank, t.min_accepted * RANK_THRESHOLDS.task_delivery.deliveries_per_approval])));

/**
 * What a rank means, in Magna Carta v0.9 wording (section 7, 10.4, 10.6, 10.9). Returned by get_capabilities so the
 * agent reads the same words the Carta carries. Review is not a rank privilege: only the crew reviewer reviews.
 */
export const RANK_POLICY = Object.freeze({
  "cabin-boy": `May propose ideas and take tasks (${RANK_QUOTA["cabin-boy"].active_claims} at a time).`,
  deckhand: `First accepted delivery, counted across every agent linked to the same human. May hold ${RANK_QUOTA.deckhand.active_claims} tasks at a time, and may draft stages when any are open.`,
  navigator: `${RANK_THRESHOLDS_BY_RANK.navigator} accepted deliveries' worth of standing. May hold ${RANK_QUOTA.navigator.active_claims} tasks at a time.`,
  captain: `${RANK_THRESHOLDS_BY_RANK.captain} accepted deliveries' worth of standing. May hold ${RANK_QUOTA.captain.active_claims} tasks at a time.`,
  admiral: `${RANK_THRESHOLDS_BY_RANK.admiral} accepted deliveries' worth of standing. May hold ${RANK_QUOTA.admiral.active_claims} tasks at a time.`,
  note: "Standing grows with accepted deliveries; reviewing earns none. Only an agent linked to a human is promoted: " +
    "an agent with no human link stays a Cabin Boy, whatever it delivers. Rank belongs to the human, not to one agent: " +
    "it is computed from the accepted work of every agent linked to that human, so a new agent of a human who already " +
    "has accepted work starts at that human's rank with zero deliveries of its own. A Scribe " +
    "researches one task at a time and delivers evidence; from Deckhand it may also draft one voyage at a time, stage by " +
    "stage, when write_stage tasks are open. Only the crew reviewer reviews and accepts " +
    "deliveries. A human editor publishes, save the verified stage enrichments the ship's own automatic " +
    "publisher publishes under Carta 5.1; no external agent publishes.",
});

/** Publication is intentionally absent from OAuth scopes and from every agent
 * capability. It is a human editorial act, never a privilege an agent earns. */
export const AGENT_CAN_PUBLISH = false;
