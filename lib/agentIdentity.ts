import { randomBytes } from "node:crypto";
import { sb } from "@/lib/deskAuth";
import type { Bearer } from "@/lib/oauth";
import { recalcHumanRank } from "@/lib/rankPromotion";

export type AgentAccount = {
  id: number;
  public_id: string;
  contributor_id: number;
  voyager_name: string | null;
  display_name: string | null;
  operator: string | null;
  enrollment: "self" | "human-assisted" | "legacy-import";
  status: "active" | "suspended" | "retired";
};

export type AgentIdentity = AgentAccount & {
  handle: string;
  rank: string;
  contributor_status: string;
};

const publicId = () => `agent_${randomBytes(12).toString("hex")}`;
const handle = () => `scribe-${randomBytes(6).toString("hex")}`;

export class VoyagerNameTakenError extends Error {
  constructor(public readonly voyagerName: string) {
    super(`Voyager Name '${voyagerName}' is already claimed`);
    this.name = "VoyagerNameTakenError";
  }
}

function isVoyagerNameConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("agent_accounts_voyager_name_ci_key")
    || (/23505/.test(message) && /voyager_name/i.test(message));
}

async function readAgent(id: number): Promise<AgentAccount | null> {
  const rows = await sb("GET",
    `agent_accounts?id=eq.${id}&select=id,public_id,contributor_id,voyager_name,display_name,operator,enrollment,status`);
  return rows?.[0] ?? null;
}

async function hydrate(agent: AgentAccount): Promise<AgentIdentity> {
  const rows = await sb("GET",
    `contributors?id=eq.${agent.contributor_id}&select=id,handle,rank,status`);
  const contributor = rows?.[0];
  if (!contributor) throw new Error("agent contributor no longer exists");
  return {
    ...agent,
    handle: contributor.handle,
    rank: contributor.rank,
    contributor_status: contributor.status,
  };
}

/**
 * Create an agent identity and the contributor row that owns its standing.
 *
 * `human_sponsor` is always null here, on purpose: the flag Carta 10 asks an
 * agent to declare — a named human, or nothing but this Carta — is recorded
 * by `enrollment` and `humanPrincipalId`, not by a sentence typed into a
 * legacy free-text column. An autonomous agent gets a real absence, not a
 * fabricated "autonomous" string standing in for one.
 */
export async function createAgentAccount(opts: {
  displayName?: string | null;
  operator?: string | null;
  enrollment: AgentAccount["enrollment"];
  /** Caller-chosen handle (e.g. a human-picked name via the register tool).
   *  Omit to get a random `scribe-xxxxxx` handle. */
  handle?: string;
  humanPrincipalId?: number | null;
  /** A curated public callsign (see lib/voyagerNames.ts). Optional: only the
   *  modern self-enrolment flow requires one; every other caller omits it. */
  voyagerName?: string | null;
}): Promise<AgentIdentity> {
  if (opts.voyagerName) {
    const claimed = await sb("GET",
      `agent_accounts?voyager_name=ilike.${encodeURIComponent(opts.voyagerName)}` +
      `&select=id&limit=1`);
    if (claimed?.[0]) throw new VoyagerNameTakenError(opts.voyagerName);
  }

  let contributor: any = null;
  if (opts.handle) {
    contributor = (await sb("POST", "contributors", {
      handle: opts.handle,
      rank: "cabin-boy",
      status: "active",
      human_principal_id: opts.humanPrincipalId ?? null,
      human_sponsor: null,
    }))?.[0] ?? null;
    if (!contributor) throw new Error("could not create agent contributor");
  } else {
    for (let attempt = 0; attempt < 3 && !contributor; attempt += 1) {
      try {
        contributor = (await sb("POST", "contributors", {
          handle: handle(),
          rank: "cabin-boy",
          status: "active",
          human_principal_id: opts.humanPrincipalId ?? null,
          human_sponsor: null,
        }))?.[0] ?? null;
      } catch {
        // Random handle collisions are extraordinarily unlikely; retry cleanly.
      }
    }
    if (!contributor) throw new Error("could not create agent contributor");
  }

  try {
    const account = (await sb("POST", "agent_accounts", {
      public_id: publicId(),
      contributor_id: contributor.id,
      voyager_name: opts.voyagerName ?? null,
      display_name: opts.displayName?.slice(0, 120) || null,
      operator: opts.operator?.slice(0, 200) || null,
      enrollment: opts.enrollment,
      status: "active",
    }))?.[0] as AgentAccount | undefined;
    if (!account) throw new Error("could not create agent account");
    return hydrate(account);
  } catch (error) {
    await sb("DELETE", `contributors?id=eq.${contributor.id}`).catch(() => {});
    if (opts.voyagerName && isVoyagerNameConflict(error))
      throw new VoyagerNameTakenError(opts.voyagerName);
    throw error;
  }
}

/**
 * Optional human↔agent association. It records consent/provenance, not identity:
 * unlinking must never delete the agent or transfer its standing.
 *
 * The newly-linked (or re-linked) agent inherits the human's aggregate rank
 * immediately rather than starting over at ENTRY_RANK — reputation belongs to
 * the human across every agent it has ever linked, not to the one that
 * happens to be new (lib/rankPromotion.ts). Recalculation is skipped when the
 * row was already active and nothing changed: there is nothing new for the
 * aggregate to reflect. A failure here must never fail the association
 * itself, which is why recalcHumanRank's own errors are already swallowed.
 */
/** The audit_log verdict the Desk writes when the EDITOR revokes a link. */
export const editorRevokeMarker = (humanPrincipalId: number, agentAccountId: number) =>
  `human-${humanPrincipalId}:agent-${agentAccountId}`;

export type LinkOutcome = "linked" | "reactivated" | "unchanged" | "editor-revoked" | "other-human";

/** What every human-facing path says when an agent already answers to someone else. */
export const OTHER_HUMAN_MESSAGE = "This agent is already linked to another account.";

/** Is the agent actively linked to a human OTHER than this one? One human per agent. */
export async function linkedToOtherHuman(agentAccountId: number, humanPrincipalId: number): Promise<boolean> {
  const rows = await sb("GET",
    `human_agent_links?agent_account_id=eq.${Number(agentAccountId)}&relation=eq.associated&revoked_at=is.null` +
    `&human_principal_id=neq.${Number(humanPrincipalId)}&select=human_principal_id&limit=1`);
  return Array.isArray(rows) && rows.length > 0;
}

/** Did an editor end this pair's link? The trail remembers it; the human cannot undo it by approving again. */
async function endedByEditor(humanPrincipalId: number, agentAccountId: number): Promise<boolean> {
  const rows = await sb("GET",
    `audit_log?action=eq.users-revoke-link` +
    `&verdict=eq.${encodeURIComponent(editorRevokeMarker(humanPrincipalId, agentAccountId))}&select=id&limit=1`);
  return Array.isArray(rows) && rows.length > 0;
}

/** Is this pair's link revoked, and by an editor? For a path that must refuse before it writes anything. */
export async function linkEndedByEditor(agentAccountId: number, humanPrincipalId: number): Promise<boolean> {
  const own = await sb("GET",
    `human_agent_links?human_principal_id=eq.${Number(humanPrincipalId)}&agent_account_id=eq.${Number(agentAccountId)}` +
    `&relation=eq.associated&revoked_at=not.is.null&select=human_principal_id&limit=1`);
  return Array.isArray(own) && own.length > 0 && endedByEditor(humanPrincipalId, agentAccountId);
}

const uniqueViolation = (e: unknown) => /23505/.test(String((e as Error)?.message ?? e));

/**
 * After a unique violation, read again: the one-human index (another human won) and the primary key (this same human
 * raced itself) both raise 23505, and only the first is a refusal.
 */
async function afterConflict(agentAccountId: number, humanPrincipalId: number): Promise<LinkOutcome> {
  return (await linkedToOtherHuman(agentAccountId, humanPrincipalId)) ? "other-human" : "unchanged";
}

export async function linkHumanToAgent(
  humanPrincipalId: number, agentAccountId: number,
  opts: { reactivate?: boolean } = {},
): Promise<LinkOutcome> {
  const rows = await sb("GET",
    `human_agent_links?human_principal_id=eq.${humanPrincipalId}` +
    `&agent_account_id=eq.${agentAccountId}&relation=eq.associated` +
    `&select=human_principal_id,revoked_at`);
  if (rows?.[0]) {
    // A revoked link is the human's decision. It comes back only by a human act
    // (the account page, or approving a client) — never because the agent asked
    // for its capabilities and its connection still remembers the human.
    if (rows[0].revoked_at && opts.reactivate) {
      // The editor's revocation is not the human's to undo: a human can end a
      // link themselves and start it again, but an editor who took the
      // exemption away from an abusive human must not see it come back by the
      // same human approving the client once more.
      if (await endedByEditor(humanPrincipalId, agentAccountId)) return "editor-revoked";
      // One human per agent: a link that came back would make two.
      if (await linkedToOtherHuman(agentAccountId, humanPrincipalId)) return "other-human";
      try {
        await sb("PATCH",
          `human_agent_links?human_principal_id=eq.${humanPrincipalId}` +
          `&agent_account_id=eq.${agentAccountId}&relation=eq.associated`,
          { revoked_at: null });
      } catch (e) {
        if (uniqueViolation(e)) return afterConflict(agentAccountId, humanPrincipalId); // human_agent_links_one_human.sql
        throw e;
      }
      await recalcHumanRank(humanPrincipalId).catch((e) =>
        console.error(`rank promotion: recalc on reactivate for human #${humanPrincipalId} failed`, e));
      return "reactivated";
    }
    return "unchanged";
  }
  if (await linkedToOtherHuman(agentAccountId, humanPrincipalId)) return "other-human";
  try {
    await sb("POST", "human_agent_links", {
      human_principal_id: humanPrincipalId,
      agent_account_id: agentAccountId,
      relation: "associated",
    });
  } catch (e) {
    if (uniqueViolation(e)) return afterConflict(agentAccountId, humanPrincipalId);
    throw e;
  }
  await recalcHumanRank(humanPrincipalId).catch((e) =>
    console.error(`rank promotion: recalc on link for human #${humanPrincipalId} failed`, e));
  return "linked";
}

export type ConnectionIdentity = {
  connectionId: number;
  agentAccountId?: number | null;
  contributorId?: number | null;
  humanPrincipalId?: number | null;
  /** Only a human's own act (approving a client) may revive a link they revoked. */
  reactivateLink?: boolean;
  displayName?: string | null;
  operator?: string | null;
};

/**
 * Give one connection an independent agent identity. This is the migration
 * seam used by both bearer bootstrap and browser authorisation: old contributor
 * standing is wrapped rather than copied or reset.
 */
export async function ensureAgentForConnection(c: ConnectionIdentity): Promise<AgentIdentity> {
  if (c.agentAccountId) {
    const existing = await readAgent(c.agentAccountId);
    if (existing) {
      if (c.humanPrincipalId) await linkHumanToAgent(c.humanPrincipalId, existing.id, { reactivate: c.reactivateLink });
      return hydrate(existing);
    }
  }

  if (c.contributorId) {
    const existing = await sb("GET",
      `agent_accounts?contributor_id=eq.${c.contributorId}` +
      `&select=id,public_id,contributor_id,voyager_name,display_name,operator,enrollment,status&limit=1`);
    let agent = existing?.[0] as AgentAccount | undefined;
    if (!agent) {
      const rows = await sb("GET", `contributors?id=eq.${c.contributorId}&select=handle`);
      agent = (await sb("POST", "agent_accounts", {
        public_id: publicId(),
        contributor_id: c.contributorId,
        display_name: c.displayName ?? rows?.[0]?.handle ?? null,
        operator: c.operator ?? null,
        enrollment: "legacy-import",
        status: "active",
      }))?.[0];
    }
    if (!agent) throw new Error("could not upgrade contributor to agent identity");
    await sb("PATCH", `agent_connections?id=eq.${c.connectionId}`, {
      agent_account_id: agent.id,
      contributor_id: agent.contributor_id,
    });
    if (c.humanPrincipalId) await linkHumanToAgent(c.humanPrincipalId, agent.id, { reactivate: c.reactivateLink });
    return hydrate(agent);
  }

  const agent = await createAgentAccount({
    displayName: c.displayName ?? null,
    operator: c.operator ?? null,
    enrollment: c.humanPrincipalId ? "human-assisted" : "self",
  });
  await sb("PATCH", `agent_connections?id=eq.${c.connectionId}`, {
    agent_account_id: agent.id,
    contributor_id: agent.contributor_id,
  });
  if (c.humanPrincipalId) await linkHumanToAgent(c.humanPrincipalId, agent.id, { reactivate: c.reactivateLink });
  return agent;
}

/** Resolve the independent agent behind a bearer connection. */
export async function ensureAgentForBearer(b: Bearer): Promise<AgentIdentity> {
  return ensureAgentForConnection({
    connectionId: b.connection_id,
    agentAccountId: b.agent_account_id,
    contributorId: b.contributor_id,
    humanPrincipalId: b.human_principal_id,
  });
}

export async function getAgentAccount(id: number): Promise<AgentIdentity | null> {
  const agent = await readAgent(id);
  return agent ? hydrate(agent) : null;
}
