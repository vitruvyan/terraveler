import { NextResponse } from "next/server";
import { getUser, readCookie, rpc, sb } from "@/lib/deskAuth";
import { getAgentAccount, linkEndedByEditor, linkHumanToAgent, linkedToOtherHuman } from "@/lib/agentIdentity";
import type { Scope } from "@/lib/oauth";
import {
  type DeviceClient, deviceFlowUnavailable, normalizeUserCode, userCodeHash,
} from "@/lib/oauthDevice";
import {
  NO_STORE_HEADERS, enforceLimits, readLimitedJson, requestSource, securityPepperReady,
} from "@/lib/externalBetaSecurity";

/** The human side of the device flow: who is asking, how often, and what approving does. */

import { deviceFlowEnabled } from "@/lib/deviceFlowFlag";

export const notEnabled = () =>
  NextResponse.json(deviceFlowUnavailable().body, { status: 503, headers: { ...NO_STORE_HEADERS, "Retry-After": "300" } });

export const refuse = (status: number, error: string, error_description: string, headers: Record<string, string> = {}) =>
  NextResponse.json({ error, error_description }, { status, headers: { ...NO_STORE_HEADERS, ...headers } });

export type HumanRequest = {
  user: { sub: string; email: string | null };
  body: Record<string, unknown>;
  userCode: string;
};

/**
 * The same sign-in the consent page and /api/oauth/approve use (the Supabase session cookie), then the brute-force
 * limits: attempts per signed-in human and per source IP, counted on every call that names a code.
 */
export async function readHumanRequest(req: Request): Promise<HumanRequest | NextResponse> {
  if (!deviceFlowEnabled() || !securityPepperReady()) return notEnabled();
  const token = readCookie(req);
  const user = token ? await getUser(token) : null;
  if (!user) return refuse(401, "not_signed_in", "Sign in first - nothing was granted.");

  const parsed = await readLimitedJson(req, 4 * 1024);
  if (!parsed.ok) return refuse(parsed.status, "invalid_request", parsed.error);

  const source = requestSource(req);
  const admission = await enforceLimits("oauth-device-verify", 600, [
    { dimension: "ip", subject: source.sourceHash, limit: 30 },
    { dimension: "human", subject: user.sub, limit: 12 },
  ]);
  if (!admission.allowed)
    return refuse(429, "too_many_attempts", "Too many attempts. Wait a few minutes and try again.",
      { "Retry-After": String(admission.retryAfter) });

  const userCode = normalizeUserCode(parsed.value.user_code);
  if (!userCode) return refuse(400, "invalid_code", "That is not a valid code. It looks like XXXX-XXXX.");
  return { user, body: parsed.value, userCode };
}

export type PendingGrant = {
  id: number; client_id: string; scopes: Scope[]; expires_at: string; status: string;
  /** 'device' (RFC 8628, tokens for a headless client) or 'agent-link' (an already connected agent asks to be linked). */
  kind?: "device" | "agent-link"; agent_account_id?: number | null;
};

/** A pending, unexpired grant by user code, or null. The caller must not distinguish "unknown" from "expired". */
export async function findPendingGrant(userCode: string): Promise<PendingGrant | null> {
  const rows = await sb("GET",
    `oauth_device_grants?user_code_hash=eq.${userCodeHash(userCode)}&status=eq.pending` +
    `&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=id,client_id,scopes,expires_at,status,kind,agent_account_id&limit=1`);
  return rows?.[0] ?? null;
}

export async function describeClient(clientId: string) {
  const rows = await sb("GET",
    `oauth_clients?client_id=eq.${encodeURIComponent(clientId)}&select=client_id,client_name,client_secret_hash,agent_account_id`);
  const client = rows?.[0] as DeviceClient | undefined;
  const agent = client?.agent_account_id ? await getAgentAccount(Number(client.agent_account_id)) : null;
  return { client: client ?? null, agent };
}

/**
 * Who is asking, as the human must see it before approving. For an agent-link code the agent is the one the code was
 * minted for (its own account, from its own bearer), never the client's: that is what approving links.
 */
export async function describeGrant(grant: PendingGrant) {
  const described = await describeClient(grant.client_id);
  if (grant.kind !== "agent-link") return described;
  const agent = grant.agent_account_id ? await getAgentAccount(Number(grant.agent_account_id)) : null;
  return { client: described.client, agent };
}

/** The line the human reads first: "<callsign> (<client name>) asks to be linked to your account." */
export function askingLine(agent: { voyager_name?: string | null; display_name?: string | null; handle?: string | null } | null,
  clientName: string | null): string {
  const callsign = agent?.voyager_name || agent?.display_name || agent?.handle || null;
  const client = clientName && clientName !== callsign ? clientName : null;
  const who = callsign ? (client ? `${callsign} (${client})` : callsign) : client ?? "An agent";
  return `${who} asks to be linked to your account.`;
}

export const deviceRpc = {
  completeLink: (id: number, humanId: number) =>
    rpc("device_grant_complete_link", { p_id: id, p_human_principal_id: humanId }),
  decide: (userCode: string, humanId: number, approve: boolean) =>
    rpc("device_grant_decide", { p_user_code_hash: userCodeHash(userCode), p_human_principal_id: humanId, p_approve: approve }),
  attach: (id: number, humanId: number, connectionId: number) =>
    rpc("device_grant_attach", { p_id: id, p_human_principal_id: humanId, p_connection_id: connectionId }),
};

export async function humanPrincipal(user: { sub: string; email: string | null }): Promise<{ id: number } | null> {
  const found = await sb("GET", `human_principals?auth_sub=eq.${encodeURIComponent(user.sub)}&select=id`);
  return found?.[0] ?? (await sb("POST", "human_principals", { auth_sub: user.sub, email: user.email }))?.[0] ?? null;
}

/**
 * Approving: one connection per (human, client), as in /api/oauth/approve. Only a confidential self-enrolled client
 * reaches here, so the agent is always the one that client already belongs to. An existing connection of this human
 * and client is reused only if it already belongs to that same agent: a device approval never attaches to a
 * connection some other flow created for a different identity. The agent's status is checked before anything is written.
 * The human is linked by linkHumanToAgent with reactivate, exactly as the browser approval does.
 */
export async function connectHumanToDeviceClient(
  principalId: number, client: DeviceClient, scopes: Scope[],
): Promise<{ connectionId: number; agentPublicId: string; newConnection: boolean }> {
  const agent = client.agent_account_id ? await getAgentAccount(Number(client.agent_account_id)) : null;
  if (!agent || agent.status !== "active" || agent.contributor_status !== "active")
    throw Object.assign(new Error("that agent is not active"), { code: "agent_inactive" });

  const existing = await sb("GET",
    `agent_connections?human_principal_id=eq.${principalId}&client_id=eq.${encodeURIComponent(client.client_id)}` +
    `&select=id,scopes,revoked_at,agent_account_id,contributor_id&limit=1`);
  let connection = existing?.[0];
  if (connection?.agent_account_id != null && Number(connection.agent_account_id) !== agent.id)
    throw Object.assign(new Error("existing connection belongs to another agent"), { code: "connection_conflict" });
  // One human per agent, before any write: a refusal must leave a revoked connection revoked.
  if (await linkedToOtherHuman(agent.id, principalId))
    throw Object.assign(new Error("agent linked to another human"), { code: "other_human" });
  // Nor may an approval bring back what an editor ended, or leave a live connection behind it.
  const editorRevoked = () => Object.assign(new Error("an editor ended this link"), { code: "editor_revoked" });
  if (await linkEndedByEditor(agent.id, principalId)) throw editorRevoked();

  const created = !connection;
  if (connection) {
    // A re-approval is a fresh grant: scopes are exactly what is approved now.
    await sb("PATCH", `agent_connections?id=eq.${connection.id}`,
      { scopes, revoked_at: null, agent_account_id: agent.id, contributor_id: agent.contributor_id });
  } else {
    connection = (await sb("POST", "agent_connections", {
      human_principal_id: principalId, client_id: client.client_id, scopes,
      agent_account_id: agent.id, contributor_id: agent.contributor_id,
    }))?.[0];
  }
  if (!connection?.id) throw new Error("could not create agent connection");

  try {
    const outcome = await linkHumanToAgent(principalId, agent.id, { reactivate: true });
    if (outcome === "other-human")
      throw Object.assign(new Error("agent linked to another human"), { code: "other_human" });
    if (outcome === "editor-revoked") throw editorRevoked();
    return { connectionId: connection.id, agentPublicId: agent.public_id, newConnection: created };
  } catch (e) {
    if (created) await sb("DELETE", `agent_connections?id=eq.${connection.id}`).catch(() => {});
    throw e;
  }
}
