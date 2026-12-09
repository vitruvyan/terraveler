import { NextResponse } from "next/server";
import {
  DEVICE_INTERVAL_S, DEVICE_TTL_S, authenticateDeviceClient, createDeviceGrant, deviceFlowUnavailable,
  deviceVerificationUris, formatUserCode, loadDeviceClient,
} from "@/lib/oauthDevice";
import { parseScopes } from "@/lib/oauth";
import { deviceFlowEnabled } from "@/lib/deviceFlowFlag";
import {
  ENROLLMENT_BODY_LIMIT, NO_STORE_HEADERS, enforceLimits, readLimitedJson, readLimitedText, requestSource,
  securityPepperReady,
} from "@/lib/externalBetaSecurity";

/**
 * RFC 8628 section 3.1: a headless agent asks to be linked to a human.
 * The agent gets a device_code (kept secret, polled at /api/oauth/token) and a
 * short user_code the human types at /link. Only hashes of both are stored.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (error: string, description: string, status = 400, headers: Record<string, string> = {}) =>
  NextResponse.json({ error, error_description: description }, { status, headers: { ...NO_STORE_HEADERS, ...headers } });

const notEnabled = () =>
  NextResponse.json(deviceFlowUnavailable().body, { status: 503, headers: { ...NO_STORE_HEADERS, "Retry-After": "300" } });

async function readParams(req: Request): Promise<Record<string, string>> {
  const json = (req.headers.get("content-type") ?? "").includes("application/json");
  if (json) {
    const parsed = await readLimitedJson(req, ENROLLMENT_BODY_LIMIT);
    if (!parsed.ok) throw Object.assign(new Error(parsed.error), { status: parsed.status });
    return Object.fromEntries(Object.entries(parsed.value).map(([k, v]) => [k, String(v ?? "")]));
  }
  const parsed = await readLimitedText(req, ENROLLMENT_BODY_LIMIT);
  if (!parsed.ok) throw Object.assign(new Error(parsed.error), { status: parsed.status });
  return Object.fromEntries(new URLSearchParams(parsed.value));
}

export async function POST(req: Request) {
  let p: Record<string, string>;
  try { p = await readParams(req); }
  catch (e: any) { return fail("invalid_request", String(e?.message ?? "invalid body"), e?.status ?? 400); }

  // The rate limits are the brute-force protection of the whole flow: without the pepper they cannot be keyed, so it is off.
  if (!deviceFlowEnabled() || !securityPepperReady()) return notEnabled();

  try {
    const source = requestSource(req);
    const admission = await enforceLimits("oauth-device-authorization", 600, [
      { dimension: "ip", subject: source.sourceHash, limit: 20 },
      { dimension: "network", subject: source.networkHash, limit: 80 },
    ]);
    if (!admission.allowed)
      return fail("temporarily_unavailable", "Device authorization rate limit exceeded.", 429,
        { "Retry-After": String(admission.retryAfter) });

    const auth = await authenticateDeviceClient(loadDeviceClient, p.client_id, p.client_secret);
    if (!auth.ok) return fail(auth.error, auth.description, auth.status);

    // Per client, and only once the client has authenticated: the unauthenticated client_id must not be a lever
    // for exhausting somebody else's allowance.
    const perClient = await enforceLimits("oauth-device-authorization", 600,
      [{ dimension: "client", subject: auth.client.client_id, limit: 10 }]);
    if (!perClient.allowed)
      return fail("temporarily_unavailable", "Device authorization rate limit exceeded.", 429,
        { "Retry-After": String(perClient.retryAfter) });

    const { deviceCode, userCode } = await createDeviceGrant(auth.client.client_id, parseScopes(p.scope));
    return NextResponse.json({
      device_code: deviceCode,
      user_code: formatUserCode(userCode),
      ...deviceVerificationUris(userCode),
      expires_in: DEVICE_TTL_S,
      interval: DEVICE_INTERVAL_S,
    }, { headers: NO_STORE_HEADERS });
  } catch (e) {
    console.error("device_authorization failed", e);
    return notEnabled();
  }
}
