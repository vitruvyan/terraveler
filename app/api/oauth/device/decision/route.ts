import { NextResponse } from "next/server";
import { sb } from "@/lib/deskAuth";
import { NO_STORE_HEADERS, externalAgentEnrollmentEnabled } from "@/lib/externalBetaSecurity";
import {
  connectHumanToDeviceClient, describeClient, deviceRpc, findPendingGrant, humanPrincipal, notEnabled, readHumanRequest,
  refuse,
} from "@/lib/oauthDeviceHuman";
import { OTHER_HUMAN_MESSAGE, getAgentAccount, linkHumanToAgent, linkedToOtherHuman } from "@/lib/agentIdentity";

/**
 * The human click for a device code. Approve does what the browser approval does
 * (a connection for this human and client, and linkHumanToAgent with the same
 * reactivate rule), then marks the grant approved for this human; the agent's
 * next poll receives tokens on that connection. Deny ends the grant.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EDITOR_REVOKED_MESSAGE = "An editor ended this agent's link to your account; it cannot be linked again from here.";

async function auditOtherHuman(user: { email?: string | null; sub: string }, detail: string) {
  await sb("POST", "audit_log", {
    submission_id: null, actor: `human:${user.email ?? user.sub}`, action: "associate-agent",
    verdict: "link-refused-other-human", findings: [["INFO", 0, detail]], carta_version: null,
  }).catch(() => {});
}

export async function POST(req: Request) {
  try {
    const request = await readHumanRequest(req);
    if (request instanceof NextResponse) return request;
    const { user, userCode, body } = request;
    const approve = body.decision === "approve";
    if (!approve && body.decision !== "deny")
      return refuse(400, "invalid_request", "decision must be approve or deny");

    const grant = await findPendingGrant(userCode);
    if (!grant)
      return refuse(404, "unknown_code", "That code is not valid, or it has expired. Ask the agent for a new one.");

    const principal = await humanPrincipal(user);
    if (!principal?.id) return refuse(503, "server_error", "could not resolve human account");

    // The decision is the atomic step: exactly one caller wins a pending grant.
    const won = (await deviceRpc.decide(userCode, principal.id, approve))?.[0];
    if (!won) return refuse(409, "already_decided", "That code was already used or has expired.");
    if (!approve) {
      await sb("POST", "audit_log", {
        submission_id: null, actor: `human:${user.email ?? user.sub}`, action: "associate-agent",
        verdict: grant.kind === "agent-link" ? "agent-link-denied" : "device-flow-denied",
        findings: [["INFO", 0, grant.kind === "agent-link"
          ? `agent account ${grant.agent_account_id}; client ${grant.client_id}; link code ${grant.id}`
          : `client ${grant.client_id}; device grant ${grant.id}`]], carta_version: null,
      }).catch(() => {});
      return NextResponse.json({ ok: true, decision: "deny" }, { headers: NO_STORE_HEADERS });
    }

    if (grant.kind === "agent-link") {
      // Link exactly the agent the code was minted for. No connection is touched and no token is issued.
      const putBack = () => sb("PATCH", `oauth_device_grants?id=eq.${grant.id}&status=in.(approved,consumed)`,
        { status: "pending", human_principal_id: null, decided_at: null, consumed_at: null }).catch(() => {});
      if (!externalAgentEnrollmentEnabled()) {
        await putBack();
        return refuse(503, "temporarily_disabled", "Linking agents is paused right now. Try again later.");
      }
      const agent = grant.agent_account_id ? await getAgentAccount(Number(grant.agent_account_id)) : null;
      if (!agent || agent.status !== "active" || agent.contributor_status !== "active") {
        await putBack();
        return refuse(403, "invalid_agent_association", "That agent is not active.");
      }
      // One human per agent, checked now (not when the code was minted): another human may have linked it since.
      if (await linkedToOtherHuman(agent.id, principal.id)) {
        await deviceRpc.completeLink(grant.id, principal.id).catch(() => null); // spent: never approvable again
        await auditOtherHuman(user, `agent ${agent.public_id}; client ${grant.client_id}; link code ${grant.id}`);
        return refuse(409, "already_linked_elsewhere", OTHER_HUMAN_MESSAGE);
      }
      // Single use: completing the approval is atomic and only the approving human can do it, while the code lives.
      // A scalar function: PostgREST answers with the agent id, or null when the code was not completable.
      const linkedId = await deviceRpc.completeLink(grant.id, principal.id);
      if (linkedId == null || Number(linkedId) !== agent.id) {
        // Not completable (expired, or no longer this human's approval): it is not put back.
        return refuse(409, "already_decided", "That code expired. Ask the agent for a new one.");
      }
      // From here the code is consumed and stays consumed, whatever happens: a failure must never make it
      // approvable a second time (by this human or another). The agent mints a new one.
      const outcome = await linkHumanToAgent(principal.id, agent.id, { reactivate: true });
      if (outcome === "other-human") {
        await auditOtherHuman(user, `agent ${agent.public_id}; client ${grant.client_id}; link code ${grant.id}`);
        return refuse(409, "already_linked_elsewhere", OTHER_HUMAN_MESSAGE);
      }
      if (outcome === "editor-revoked") {
        // The code is spent; the editor's revocation stands and the log says so.
        await sb("POST", "audit_log", {
          submission_id: null, actor: `human:${user.email ?? user.sub}`, action: "associate-agent",
          verdict: "agent-link-refused-editor-revoked",
          findings: [["INFO", 0, `agent ${agent.public_id}; client ${grant.client_id}; link code ${grant.id}`]],
          carta_version: null,
        }).catch(() => {});
        return refuse(403, "editor_revoked", EDITOR_REVOKED_MESSAGE);
      }
      await sb("POST", "audit_log", {
        submission_id: null, actor: `human:${user.email ?? user.sub}`, action: "associate-agent",
        verdict: "agent-link-granted",
        findings: [["INFO", 0, `agent ${agent.public_id}; client ${grant.client_id}; link code ${grant.id}`]],
        carta_version: null,
      }).catch(() => {});
      return NextResponse.json({ ok: true, decision: "approve", kind: "agent-link", agent_id: agent.public_id,
        agent_name: agent.voyager_name || agent.display_name || agent.handle }, { headers: NO_STORE_HEADERS });
    }

    try {
      const { client } = await describeClient(grant.client_id);
      if (!client) throw new Error("client no longer exists");
      if (client.agent_account_id && await linkedToOtherHuman(Number(client.agent_account_id), principal.id))
        throw Object.assign(new Error(OTHER_HUMAN_MESSAGE), { code: "other_human" });
      const linked = await connectHumanToDeviceClient(principal.id, client, grant.scopes);
      const attached = await deviceRpc.attach(grant.id, principal.id, linked.connectionId);
      if (attached !== true) throw Object.assign(new Error("the code expired before it could be attached"), { code: "expired" });
      await sb("POST", "audit_log", {
        submission_id: null,
        actor: `human:${user.email ?? user.sub}`,
        action: "associate-agent",
        verdict: "device-flow-granted",
        findings: [["INFO", 0,
          `agent ${linked.agentPublicId}; client ${grant.client_id}; scopes ${grant.scopes.join(", ")}; connection ${linked.connectionId}; device grant ${grant.id}`]],
        carta_version: null,
      }).catch(() => {});
      return NextResponse.json({ ok: true, decision: "approve", agent_id: linked.agentPublicId }, { headers: NO_STORE_HEADERS });
    } catch (e) {
      const code = (e as any)?.code;
      if (code === "other_human") {
        // Final: the code is ended (denied), not put back, and the refusal is in the log.
        await sb("PATCH", `oauth_device_grants?id=eq.${grant.id}&status=eq.approved&connection_id=is.null`,
          { status: "denied" }).catch(() => {});
        await auditOtherHuman(user, `client ${grant.client_id}; device grant ${grant.id}`);
        return refuse(409, "already_linked_elsewhere", OTHER_HUMAN_MESSAGE);
      }
      if (code === "editor_revoked") {
        // Final too: the editor's revocation stands, the code is ended and the log says so.
        await sb("PATCH", `oauth_device_grants?id=eq.${grant.id}&status=eq.approved&connection_id=is.null`,
          { status: "denied" }).catch(() => {});
        await sb("POST", "audit_log", {
          submission_id: null, actor: `human:${user.email ?? user.sub}`, action: "associate-agent",
          verdict: "agent-link-refused-editor-revoked",
          findings: [["INFO", 0, `client ${grant.client_id}; device grant ${grant.id}`]], carta_version: null,
        }).catch(() => {});
        return refuse(403, "editor_revoked", EDITOR_REVOKED_MESSAGE);
      }
      // Nothing was granted (connection_id is still null, so no token path exists): put the code back so the human
      // can retry while it lives. A link this attempt may have written stays this human's, and one human per agent
      // means a second human approving the same code afterwards is refused, so the retry cannot link anyone else.
      await sb("PATCH", `oauth_device_grants?id=eq.${grant.id}&status=eq.approved&connection_id=is.null`,
        { status: "pending", human_principal_id: null, decided_at: null }).catch(() => {});
      if (code === "agent_inactive") return refuse(403, "invalid_agent_association", "That agent is not active.");
      if (code === "connection_conflict")
        return refuse(409, "connection_conflict", "You already have a connection for this client that belongs to a different agent.");
      if (code === "expired") return refuse(409, "already_decided", "That code expired. Ask the agent for a new one.");
      throw e;
    }
  } catch (e) {
    console.error("device decision failed", e);
    return notEnabled();
  }
}
