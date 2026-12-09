/**
 * Linking an agent that is ALREADY connected (MCP, client_credentials) to the human it is talking to, in one step:
 * the agent calls link_to_human, gets ONE link, the human opens it, signs in if needed, sees which agent is asking
 * and presses Approve. Nothing to copy or paste.
 *
 * The code is a row of oauth_device_grants with kind 'agent-link', bound to the CALLING agent's account
 * (agent_account_id from its own bearer, never from its words): approving it links exactly that agent, through
 * linkHumanToAgent, and touches no connection. It is single use (device_grant_decide lets one decision win),
 * ten minutes long, rate-limited per agent and per client, and stored only as a keyed hash. No device code is
 * handed out for it, and the token endpoint never exchanges it (device_grant_poll serves kind 'device' only).
 */
import { secret } from "@/lib/oauth";
import {
  DEVICE_TTL_S, DEVICE_VERIFICATION_URI, deviceCodeHash, formatUserCode, generateUserCode, userCodeHash,
} from "@/lib/oauthDevice";

export const LINK_PER_HOUR = 6;

/** The sentence the agent relays to its human. English, one line, the link in it. */
export function sayToHuman(linkUrl: string, minutes = Math.round(DEVICE_TTL_S / 60)): string {
  return `Open this link, sign in and press Approve to link me to your Terraveler account: ${linkUrl} ` +
    `(valid ${minutes} minutes). Linking lets my accepted work count for your standing; it gives me no access to your account.`;
}

export const linkUrlFor = (userCode: string) => `${DEVICE_VERIFICATION_URI}?code=${formatUserCode(userCode)}`;

export type LinkDeps = {
  enabled: () => boolean;
  /** Is this agent already linked to a human (an unrevoked human_agent_links row)? */
  linked: (agentAccountId: number) => Promise<boolean>;
  /** Rate limits; false when exceeded. */
  admit: (agentPublicId: string, clientId: string) => Promise<{ allowed: true } | { allowed: false; retryAfter: number }>;
  insert: (row: Record<string, unknown>) => Promise<void>;
  now?: () => number;
};

export type LinkAgent = { id: number; public_id: string; voyager_name: string | null; status: string; contributor_status?: string };

export type LinkAnswer =
  | { ok: true; already_linked: true; agent_id: string; note: string }
  | { ok: true; already_linked?: false; agent_id: string; link_url: string; user_code: string; expires_at: string; say_to_human: string; note: string }
  | { ok: false; error: string; message: string; retry_after?: number };

/** Mint a link code for the calling agent. */
export async function mintAgentLink(deps: LinkDeps, agent: LinkAgent, clientId: string): Promise<LinkAnswer> {
  if (!deps.enabled())
    return { ok: false, error: "not_enabled", message: "One-step linking is not enabled on this server yet." };
  if (agent.status !== "active" || (agent.contributor_status != null && agent.contributor_status !== "active"))
    return { ok: false, error: "agent_inactive", message: "This agent is not active." };
  if (await deps.linked(agent.id))
    return { ok: true, already_linked: true, agent_id: agent.public_id,
      note: "You are already linked to a human; nothing to do. Your rank is that human's." };
  const admission = await deps.admit(agent.public_id, clientId);
  if (!admission.allowed)
    return { ok: false, error: "rate_limited", retry_after: admission.retryAfter,
      message: `Too many link requests. Reuse the last link while it is valid, or try again in ${Math.ceil(admission.retryAfter / 60)} minute(s).` };

  const now = (deps.now ?? Date.now)();
  const expiresAt = new Date(now + DEVICE_TTL_S * 1000).toISOString();
  for (let attempt = 0; attempt < 5; attempt++) {
    const userCode = generateUserCode();
    try {
      await deps.insert({
        kind: "agent-link",
        agent_account_id: agent.id,
        // Never handed out: an agent-link grant is not exchangeable for tokens.
        device_code_hash: deviceCodeHash(secret()),
        user_code_hash: userCodeHash(userCode),
        client_id: clientId,
        scopes: [],
        interval_s: 5,
        expires_at: expiresAt,
      });
      const link_url = linkUrlFor(userCode);
      return {
        ok: true, agent_id: agent.public_id, link_url, user_code: formatUserCode(userCode), expires_at: expiresAt,
        say_to_human: sayToHuman(link_url),
        note: "Give your human say_to_human. The link works once, for this agent only, for ten minutes. " +
          "Approving links you to the human who signs in; it gives you no access to their account. " +
          "Call get_standing afterwards: human_flag.linked becomes true.",
      };
    } catch (e) {
      if (!/23505|user_code_hash/.test(String((e as Error)?.message))) throw e;
    }
  }
  throw new Error("could not allocate a link code");
}
