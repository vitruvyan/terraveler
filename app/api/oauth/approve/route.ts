import { NextResponse } from "next/server";
import { getUser, readCookie, sb } from "@/lib/deskAuth";
import {
  OTHER_HUMAN_MESSAGE, ensureAgentForConnection, getAgentAccount, linkHumanToAgent, linkedToOtherHuman,
} from "@/lib/agentIdentity";
import { CODE_TTL_S, MCP_RESOURCE, canonicalResource, parseScopes, redirectAllowed, secret, sha256 } from "@/lib/oauth";
import { resolveOAuthClient } from "@/lib/cimd";
import { chosenAgentName, readAgentName } from "@/lib/agentName";

/**
 * What the human click actually does.
 *
 * The person authenticates as a HUMAN account and authorises an MCP runtime for
 * an AGENT account: one they have already associated (agent_account_id), or a NEW one
 * (new_agent) under the name they typed beside the sentence that readers will see it (agent_name).
 * With neither, a live connection keeps the agent it has. Human and agent identities remain
 * independent either way.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ISSUER = "https://www.terraveler.com";

/** `agentId` stays with the person who approved: the page opens that agent's scene, and the client is not told. */
function back(uri: string, params: Record<string, string>, agentId?: string) {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  return NextResponse.json({ location: u.toString(), ...(agentId ? { agent_id: agentId } : {}) });
}

export async function POST(req: Request) {
  const token = readCookie(req);
  const user = token ? await getUser(token) : null;
  if (!user)
    return NextResponse.json(
      { error: "not_signed_in", error_description: "Sign in again — nothing was granted." },
      { status: 401 },
    );

  const body = await req.json().catch(() => ({}));
  const { decision, client_id, redirect_uri, code_challenge, state } = body ?? {};
  const requestedAgentAccountId = body?.agent_account_id == null
    ? null
    : Number(body.agent_account_id);
  if (requestedAgentAccountId !== null &&
      (!Number.isInteger(requestedAgentAccountId) || requestedAgentAccountId <= 0))
    return NextResponse.json(
      { error: "invalid_request", error_description: "invalid agent_account_id" },
      { status: 400 },
    );

  // Somebody who asks for a new agent gets one, also where this client already works as another.
  const wantsNew = body?.new_agent === true;
  if (wantsNew && requestedAgentAccountId !== null)
    return NextResponse.json(
      { error: "invalid_request", error_description: "choose an agent or a new one, not both" },
      { status: 400 },
    );
  const typed = wantsNew && decision === "approve" ? readAgentName(body?.agent_name) : null;
  if (typed && "error" in typed)
    return NextResponse.json({ error: "invalid_name", error_description: typed.error }, { status: 400 });

  const named = String(body?.resource ?? "").replace(/\/+$/, "");
  const resource = named ? canonicalResource(named) : "";
  if (resource === null)
    return NextResponse.json(
      { error: "invalid_target", error_description: `tokens here are issued for ${MCP_RESOURCE} only` },
      { status: 400 },
    );
  const scopes = parseScopes(body?.scope);
  if (!client_id || !redirect_uri || !code_challenge)
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });

  let client;
  try {
    client = await resolveOAuthClient(String(client_id));
  } catch {
    client = null;
  }
  if (!client || !redirectAllowed(client.redirect_uris ?? [], String(redirect_uri)))
    return NextResponse.json(
      { error: "invalid_request", error_description: "unverified client, or callback not present in verified client metadata" },
      { status: 400 },
    );

  if (decision !== "approve")
    return back(String(redirect_uri), {
      error: "access_denied",
      error_description: "the person declined",
      state: String(state ?? ""),
      iss: ISSUER,
    });

  const found = await sb("GET",
    `human_principals?auth_sub=eq.${encodeURIComponent(user.sub)}&select=id`);
  const principal = found?.[0]
    ?? (await sb("POST", "human_principals", { auth_sub: user.sub, email: user.email }))?.[0];
  if (!principal?.id)
    return NextResponse.json({ error: "server_error", error_description: "could not resolve human account" }, { status: 500 });

  // A browser must not be able to name an arbitrary agent_account_id. Existing
  // identities are selectable only after the agent itself authorised the human
  // association through a one-time link token.
  let selectedAgent: Awaited<ReturnType<typeof getAgentAccount>> = null;
  if (requestedAgentAccountId !== null) {
    const links = await sb("GET",
      `human_agent_links?human_principal_id=eq.${principal.id}` +
      `&agent_account_id=eq.${requestedAgentAccountId}` +
      `&relation=eq.associated&revoked_at=is.null&select=agent_account_id&limit=1`);
    if (!links?.[0])
      return NextResponse.json(
        { error: "invalid_agent_association",
          error_description: "That agent is not currently associated with your human account." },
        { status: 403 },
      );
    selectedAgent = await getAgentAccount(requestedAgentAccountId);
    if (!selectedAgent || selectedAgent.status !== "active" || selectedAgent.contributor_status !== "active")
      return NextResponse.json(
        { error: "invalid_agent_association", error_description: "That agent is not active." },
        { status: 403 },
      );
  }

  const existing = await sb("GET",
    `agent_connections?human_principal_id=eq.${principal.id}` +
    `&client_id=eq.${encodeURIComponent(String(client_id))}` +
    `&select=id,scopes,revoked_at,agent_account_id,contributor_id,last_used_at&limit=1`);
  const before = existing?.[0] ?? null;
  let connection = before;

  // One human per agent, before any write: the agent this approval would link is the one chosen, or the one a live
  // connection is already bound to (a revoked connection loses its binding below and gets a fresh agent).
  const boundAgentId = selectedAgent?.id
    ?? (!wantsNew && connection && !connection.revoked_at && connection.agent_account_id != null ? Number(connection.agent_account_id) : null);
  if (boundAgentId != null && await linkedToOtherHuman(boundAgentId, principal.id)) {
    await sb("POST", "audit_log", {
      submission_id: null, actor: `human:${user.email ?? user.sub}`, action: "associate-agent",
      verdict: "link-refused-other-human",
      findings: [["INFO", 0, `agent account ${boundAgentId}; client ${String(client_id)}; browser approval`]], carta_version: null,
    }).catch(() => {});
    return NextResponse.json({ error: "access_denied", error_description: OTHER_HUMAN_MESSAGE }, { status: 409 });
  }

  if (connection) {
    // A re-approval is a fresh grant: the scopes are exactly what the human
    // approves now, never a union with scopes the server no longer offers.
    // A revoked connection keeps its row (one per human and client) but not
    // its past: it was revoked to sever that identity, so it loses its agent
    // binding and the human's choice on this page decides the agent again.
    const fresh: Record<string, unknown> = { scopes, revoked_at: null };
    if (connection.revoked_at) {
      fresh.agent_account_id = null;
      fresh.contributor_id = null;
      connection = { ...connection, agent_account_id: null, contributor_id: null };
    }
    await sb("PATCH", `agent_connections?id=eq.${connection.id}`, fresh);
  } else {
    connection = (await sb("POST", "agent_connections", {
      human_principal_id: principal.id,
      client_id: String(client_id),
      scopes,
    }))?.[0];
  }
  if (!connection?.id)
    return NextResponse.json({ error: "server_error", error_description: "could not create agent connection" }, { status: 500 });

  /** An approval that fails must leave this client as it was: with the agent it had, or with no connection. */
  const undo = async (id: number) => {
    if (!before) return void await sb("DELETE", `agent_connections?id=eq.${id}`).catch(() => {});
    const { scopes, revoked_at, agent_account_id, contributor_id, last_used_at } = before;
    await sb("PATCH", `agent_connections?id=eq.${id}`, { scopes, revoked_at, agent_account_id, contributor_id, last_used_at }).catch(() => {});
  };

  let agent;
  const code = secret();
  try {
    if (selectedAgent) {
      await sb("PATCH", `agent_connections?id=eq.${connection.id}`, {
        agent_account_id: selectedAgent.id,
        contributor_id: selectedAgent.contributor_id,
      });
      await linkHumanToAgent(principal.id, selectedAgent.id, { reactivate: true });
      agent = selectedAgent;
    } else {
      agent = await ensureAgentForConnection({
        connectionId: connection.id,
        agentAccountId: wantsNew ? null : connection.agent_account_id ?? null,
        contributorId: wantsNew ? null : connection.contributor_id ?? null,
        humanPrincipalId: principal.id,
        reactivateLink: true,   // the human is approving this client right now
        displayName: typed ? typed.name : chosenAgentName(body?.agent_name, client.client_name),
      });
      // The page said that readers would see this name. Before supabase/agent_name_public.sql it stays private.
      if (typed) await sb("PATCH", `agent_accounts?id=eq.${agent.id}`, { name_public: true })
        .catch((e) => console.warn("[consent] the agent's name stays private:", e instanceof Error ? e.message : e));
    }
    // One human per agent: this connection's agent may since have been linked to someone else.
    if (await linkedToOtherHuman(agent.id, principal.id)) {
      await undo(connection.id);
      await sb("POST", "audit_log", {
        submission_id: null, actor: `human:${user.email ?? user.sub}`, action: "associate-agent",
        verdict: "link-refused-other-human",
        findings: [["INFO", 0, `agent ${agent.public_id}; client ${String(client_id)}; browser approval`]], carta_version: null,
      }).catch(() => {});
      return NextResponse.json({ error: "access_denied", error_description: OTHER_HUMAN_MESSAGE }, { status: 409 });
    }
    // The last call was the other agent's.
    if (before?.last_used_at && Number(before.agent_account_id) !== agent.id)
      await sb("PATCH", `agent_connections?id=eq.${connection.id}`, { last_used_at: null });
    await sb("POST", "oauth_codes", {
      code_hash: sha256(code),
      client_id: String(client_id),
      connection_id: connection.id,
      redirect_uri: String(redirect_uri),
      code_challenge: String(code_challenge),
      code_challenge_method: "S256",
      scopes,
      resource: resource || MCP_RESOURCE,
      expires_at: new Date(Date.now() + CODE_TTL_S * 1000).toISOString(),
    });
  } catch (error) {
    await undo(connection.id);
    throw error;
  }

  const replaced = before && !before.revoked_at && before.agent_account_id != null && Number(before.agent_account_id) !== agent.id
    ? `; it worked as agent account ${before.agent_account_id}` : "";

  await sb("POST", "audit_log", {
    submission_id: null,
    actor: `human:${user.email ?? user.sub}`,
    action: "associate-agent",
    verdict: selectedAgent ? "existing-agent-granted" : "new-agent-granted",
    findings: [["INFO", 0,
      `agent ${agent.public_id}; client ${String(client_id)}; scopes ${scopes.join(", ")}; connection ${connection.id}${replaced}`]],
    carta_version: null,
  }).catch(() => {});

  return back(String(redirect_uri), {
    code,
    state: String(state ?? ""),
    iss: ISSUER,
  }, agent.public_id);
}
