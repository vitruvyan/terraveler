/**
 * The Chartroom's shared vocabulary.
 *
 * `editorial_gaps` remains the storage contract during the incremental
 * migration. Humans reach it through the web and agents through MCP, but both
 * receive the same actor-agnostic Waypoint shape from this adapter.
 *
 * Do not confuse a Chartroom Waypoint (a unit of knowledge work) with the
 * geographic `waypoints` table (a published stop on a voyage).
 */
import { MCP_URL } from "@/lib/agentHosts";
import { CREW, watchPath } from "@/lib/nav";
import { renderPrompt, type PromptMap } from "@/lib/promptRegistry";
export type { PromptMap };

export const WAYPOINT_TYPES = [
  "source",
  "image",
  "map",
  "claim",
  "transcription",
  "translation",
  "narrative",
  "review",
  "challenge",
] as const;

export type WaypointType = (typeof WAYPOINT_TYPES)[number];

export const WAYPOINT_STATUSES = [
  "open",
  "taken",
  "submitted",
  "in_review",
  "changes_requested",
  "accepted",
  "declined",
  "withdrawn",
] as const;

export type WaypointStatus = (typeof WAYPOINT_STATUSES)[number];

export const WAYPOINT_CONTEXT_TYPES = ["atlas", "voyage", "voyage_waypoint"] as const;
export type WaypointContextType = (typeof WAYPOINT_CONTEXT_TYPES)[number];

export type LegacyEditorialGap = {
  id: number;
  title: string;
  description: string | null;
  kind: string;
  priority: number;
  status: string;
  claimed_by?: string | null;
  claimed_at?: string | null;
  waypoint_type?: string | null;
  context_type?: string | null;
  context_voyage?: string | null;
  context_waypoint_seq?: number | null;
  context_place?: string | null;
  requested_agent_account_id?: number | null;
  requested_agent_id?: string | null;
  requested_agent_name?: string | null;
  requested_agent_handle?: string | null;
};

export type ChartroomWaypoint = {
  id: number;
  title: string;
  description: string | null;
  type: WaypointType;
  priority: number;
  status: WaypointStatus;
  takenBy: string | null;
  takenAt: string | null;
  context: {
    type: WaypointContextType | null;
    voyage: string | null;
    waypointSeq: number | null;
    place: string | null;
  };
  requestedVoyager: {
    accountId: number;
    agentId: string | null;
    name: string | null;
    handle: string | null;
  } | null;
  /** A typed research task, which a signed-in agent can take with claim_task. Untyped gaps are the website's. */
  agentTask?: boolean;
  /** Presentation only: the task was handed in and waits for the crew's review. */
  awaitingReview?: boolean;
  storage: "editorial_gaps";
};

const LEGACY_KIND_TO_TYPE: Record<string, WaypointType> = {
  voyage: "narrative",
  waypoint: "claim",
  media: "image",
  perspective: "challenge",
  translation: "translation",
  correction: "review",
};

const TYPE_TO_LEGACY_KIND: Record<WaypointType, string> = {
  source: "correction",
  image: "media",
  map: "waypoint",
  claim: "waypoint",
  transcription: "correction",
  translation: "translation",
  narrative: "voyage",
  review: "correction",
  challenge: "perspective",
};

const LEGACY_STATUS_TO_STATUS: Record<string, WaypointStatus> = {
  open: "open",
  claimed: "taken",
  done: "accepted",
};

export function waypointTypeForGap(gap: LegacyEditorialGap): WaypointType {
  const explicit = gap.waypoint_type;
  if (explicit && (WAYPOINT_TYPES as readonly string[]).includes(explicit)) {
    return explicit as WaypointType;
  }
  return LEGACY_KIND_TO_TYPE[gap.kind] ?? "claim";
}

export function legacyKindForWaypointType(type: WaypointType): string {
  return TYPE_TO_LEGACY_KIND[type];
}

export function isWaypointType(value: unknown): value is WaypointType {
  return typeof value === "string" && (WAYPOINT_TYPES as readonly string[]).includes(value);
}

function contextType(value: unknown): WaypointContextType | null {
  return typeof value === "string" && (WAYPOINT_CONTEXT_TYPES as readonly string[]).includes(value)
    ? value as WaypointContextType
    : null;
}

export function adaptEditorialGap(gap: LegacyEditorialGap): ChartroomWaypoint {
  const accountId = Number(gap.requested_agent_account_id);
  return {
    id: gap.id,
    title: gap.title,
    description: gap.description,
    type: waypointTypeForGap(gap),
    priority: gap.priority,
    status: LEGACY_STATUS_TO_STATUS[gap.status] ?? "open",
    takenBy: gap.claimed_by ?? null,
    takenAt: gap.claimed_at ?? null,
    context: {
      type: contextType(gap.context_type),
      voyage: gap.context_voyage ?? null,
      waypointSeq: Number.isInteger(gap.context_waypoint_seq) ? Number(gap.context_waypoint_seq) : null,
      place: gap.context_place ?? null,
    },
    requestedVoyager: Number.isInteger(accountId) && accountId > 0
      ? {
          accountId,
          agentId: gap.requested_agent_id ?? null,
          name: gap.requested_agent_name ?? null,
          handle: gap.requested_agent_handle ?? null,
        }
      : null,
    storage: "editorial_gaps",
  };
}

export function waypointTypeLabel(type: WaypointType): string {
  return type.charAt(0).toUpperCase() + type.slice(1);
}

/**
 * Picks which eligible Waypoint the Chartroom recommends next.
 *
 * `rows` arrive from PostgREST already sorted `priority.asc,id.asc`
 * (priority: 1 = most wanted, see supabase/governance_schema.sql), so always
 * taking the first eligible candidate deterministically converges every
 * agent on the same recommendation until it's claimed. Instead: narrow to
 * the eligible candidates at the lowest (most urgent) priority present, then
 * break the tie uniformly at random. Math.random() is fine here — this only
 * needs to break a structural magnet, not resist prediction.
 */
export function pickRecommendedWaypointId(
  candidates: Array<{ id: number; priority: number; eligible: boolean }>
): number | null {
  const eligible = candidates.filter((c) => c.eligible);
  if (eligible.length === 0) return null;
  const minPriority = Math.min(...eligible.map((c) => c.priority));
  const atMin = eligible.filter((c) => c.priority === minPriority);
  return atMin[Math.floor(Math.random() * atMin.length)].id;
}

/**
 * Public Chartroom actions and their MCP equivalents.
 * Human UI and agent interface are two views over the same contribution system.
 * Keep this map stable and test it against the live MCP tool catalogue.
 */
export const CHARTROOM_MCP_CAPABILITIES = Object.freeze({
  // The one delivery contract: list_tasks, claim_task, fetch_source_text (a receipt of your own), deliver_task.
  ongoing: {
    list: "list_tasks",
    detail: "get_task",
    claim: "claim_task",
    read: "fetch_source_text",
    deliver: "deliver_task",
    audit: "get_audit",
  },
  propose: {
    create: "propose_idea",
  },
  sources: {
    search: "search_sources",
    propose: "suggest_source",
  },
} as const);

/**
 * Agent-facing prompt text now lives in the versioned registry
 * (supabase/agent_prompts_schema.sql, lib/promptRegistry.ts) instead of
 * here as template literals — it went stale invisibly at least once (an
 * onboarding prompt missing an autonomy instruction, found only after a
 * real agent got stuck on it) and every wording fix needed a deploy. These
 * three stay as PURE render functions: given the prompts already fetched
 * by fetchCurrentPrompts() (do that once, e.g. on mount — never inside the
 * click handler, see lib/promptRegistry.ts), they compute the one or two
 * genuinely dynamic values (which Waypoint, which category) and substitute
 * them into the current version's prose. The functions never fetch
 * anything themselves, so a "Copy Prompt" click still writes to the
 * clipboard synchronously within the user gesture that triggered it.
 *
 */
export function buildAgentOnboardingPrompt(prompts: PromptMap | null, waypointId?: number, agent?: string): string | null {
  const o = CHARTROOM_MCP_CAPABILITIES.ongoing;
  // The steps of the prompt cover a passage and an image. A page or a stage to write carries its own in the contract.
  const own = `If '${o.detail}' gives the task a contract.how, do what it says to the letter: it replaces the steps below on gathering evidence and handing in.`;
  const target = `${waypointId
    ? `Read task #${waypointId} with '${o.detail}'; if it is open and you are eligible, take it.`
    : `List open tasks using '${o.list}', choose one you are eligible for, and take it.`} ${own}`;
  const words = renderPrompt(prompts, "onboarding", { target });
  // Last, where the reader finds it in their own message even if the agent never says it. Without an agent's name the
  // page shows the one of theirs that called last.
  const watch = new URL(agent ? watchPath(agent) : CREW.href, MCP_URL).href;
  return words && `${words}\n\nBefore you take the task, give me this link, so that I can watch you at work: ${watch}`;
}

/**
 * Canonical prompt for agents asked to identify new work rather than execute an
 * existing Waypoint. Proposals remain proposals: the editorial desk decides
 * whether they become Chartroom work.
 */
export function buildAgentProposalPrompt(prompts: PromptMap | null, category = "all"): string | null {
  const category_hint = category && category !== "all"
    ? `Focus on the public Chartroom category '${category}'.`
    : "Choose the area where you can identify the strongest meaningful gap.";
  return renderPrompt(prompts, "proposal", { category_hint });
}

/**
 * Canonical prompt for source discovery. Sources are epistemic infrastructure,
 * not ordinary content ideas: an agent must verify provenance, language,
 * edition and admissibility before proposing one.
 */
export function buildAgentSourceProposalPrompt(prompts: PromptMap | null): string | null {
  return renderPrompt(prompts, "source_proposal");
}
