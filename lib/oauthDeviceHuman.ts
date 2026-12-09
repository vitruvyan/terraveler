import { NextResponse } from "next/server";
import { getUser, readCookie, rpc, sb } from "@/lib/deskAuth";
import { ensureAgentForConnection, getAgentAccount, linkHumanToAgent } from "@/lib/agentIdentity";
import { chosenAgentName } from "@/lib/agentName";
import type { Scope } from "@/lib/oauth";
import {
  type DeviceClient, deviceFlowUnavailable, normalizeUserCode, userCodeHash,
} from "@/lib/oauthDevice";
import {
  NO_STORE_HEADERS, enforceLimits, readLimitedJson, requestSource, securityPepperReady,
} from "@/lib/externalBetaSecurity";

/** The human side of the device flow: who is asking, how often, and what approving does. */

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
  if (!securityPepperReady()) return notEnabled();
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
};

/** A pending, unexpired grant by user code, or null. The caller must not distinguish "unknown" from "expired". */
export async function findPendingGrant(userCode: string): Promise<PendingGrant | null> {
  const rows = await sb("GET",
    `oauth_device_grants?user_code_hash=eq.${userCodeHash(userCode)}&status=eq.pending` +
    `&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&select=id,client_id,scopes,expires_at,status&limit=1`);
  return rows?.[0] ?? null;
}

export async function describeClient(clientId: string) {
  const rows = await sb("GET",
    `oauth_clients?client_id=eq.${encodeURIComponent(clientId)}&select=client_id,client_name,client_secret_hash,agent_account_id`);
  const client = rows?.[0] as DeviceClient | undefined;
  const agent = client?.agent_account_id ? await getAgentAccount(Number(client.agent_account_id)) : null;
  return { client: client ?? null, agent };
}

export const deviceRpc = {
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
 * Approving: one connection per (human, client), as in /api/oauth/approve. The agent is the one the client already
 * belongs to (a self-enrolled client_credentials runtime); a public client with none gets a new, human-assisted agent,
 * named from the client's own name. The human is linked by linkHumanToAgent with reactivate, exactly as the browser
 * approval does: the human is acting on that agent right now.
 */
export async function connectHumanToDeviceClient(
  principalId: number, client: DeviceClient, scopes: Scope[],
): Promise<{ connectionId: number; agentPublicId: string; newConnection: boolean }> {
  const existing = await sb("GET",
    `agent_connections?human_principal_id=eq.${principalId}&client_id=eq.${encodeURIComponent(client.client_id)}` +
    `&select=id,scopes,revoked_at,agent_account_id,contributor_id&limit=1`);
  let connection = existing?.[0];
  const created = !connection;
  if (connection) {
    // A re-approval is a fresh grant: scopes are exactly what is approved now. A revoked connection loses its past.
    const fresh: Record<string, unknown> = { scopes, revoked_at: null };
    if (connection.revoked_at) { fresh.agent_account_id = null; fresh.contributor_id = null; }
    await sb("PATCH", `agent_connections?id=eq.${connection.id}`, fresh);
    if (connection.revoked_at) connection = { ...connection, agent_account_id: null, contributor_id: null };
  } else {
    connection = (await sb("POST", "agent_connections",
      { human_principal_id: principalId, client_id: client.client_id, scopes }))?.[0];
  }
  if (!connection?.id) throw new Error("could not create agent connection");

  try {
    let agent;
    const clientAgent = client.agent_account_id ? await getAgentAccount(Number(client.agent_account_id)) : null;
    if (clientAgent) {
      if (clientAgent.status !== "active" || clientAgent.contributor_status !== "active")
        throw Object.assign(new Error("that agent is not active"), { code: "agent_inactive" });
      await sb("PATCH", `agent_connections?id=eq.${connection.id}`,
        { agent_account_id: clientAgent.id, contributor_id: clientAgent.contributor_id });
      await linkHumanToAgent(principalId, clientAgent.id, { reactivate: true });
      agent = clientAgent;
    } else {
      agent = await ensureAgentForConnection({
        connectionId: connection.id,
        agentAccountId: connection.agent_account_id ?? null,
        contributorId: connection.contributor_id ?? null,
        humanPrincipalId: principalId,
        reactivateLink: true,
        displayName: chosenAgentName(undefined, client.client_name),
      });
    }
    return { connectionId: connection.id, agentPublicId: agent.public_id, newConnection: created };
  } catch (e) {
    if (created) await sb("DELETE", `agent_connections?id=eq.${connection.id}`).catch(() => {});
    throw e;
  }
}
