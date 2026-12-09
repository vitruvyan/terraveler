import { NextResponse } from "next/server";
import { NO_STORE_HEADERS } from "@/lib/externalBetaSecurity";
import { askingLine, describeGrant, findPendingGrant, notEnabled, readHumanRequest, refuse } from "@/lib/oauthDeviceHuman";
import { formatUserCode } from "@/lib/oauthDevice";

/**
 * What the human is about to approve: which agent is asking, and for which scopes.
 * Read-only, signed-in only, and rate-limited per human and per IP like the decision.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const request = await readHumanRequest(req);
    if (request instanceof NextResponse) return request;

    const grant = await findPendingGrant(request.userCode);
    if (!grant)
      return refuse(404, "unknown_code", "That code is not valid, or it has expired. Ask the agent for a new one.");
    const { client, agent } = await describeGrant(grant);
    const clientName = client?.client_name ?? null;
    return NextResponse.json({
      kind: grant.kind ?? "device",
      asking: askingLine(agent, clientName),
      client_name: clientName,
      agent: agent ? { voyager_name: agent.voyager_name, display_name: agent.display_name, handle: agent.handle, rank: agent.rank } : null,
      scopes: grant.kind === "agent-link" ? [] : grant.scopes,
      code: formatUserCode(request.userCode),
      expires_at: grant.expires_at,
    }, { headers: NO_STORE_HEADERS });
  } catch (e) {
    console.error("device lookup failed", e);
    return notEnabled();
  }
}
