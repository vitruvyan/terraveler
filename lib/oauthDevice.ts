import { randomInt } from "node:crypto";
import { rpc, sb } from "@/lib/deskAuth";
import { protectedHash } from "@/lib/externalBetaSecurity";
import { deviceFlowEnabled } from "@/lib/deviceFlowFlag";
import {
  type Scope, type TokenPair, ACCESS_TTL_S, MCP_RESOURCE, constantTimeEqual, issueTokens, parseScopes, secret, sha256,
} from "@/lib/oauth";

/**
 * RFC 8628 device authorization grant.
 *
 * A headless agent asks for a code, a signed-in human approves it at /link, and
 * the agent's poll is answered with tokens on a connection already linked to
 * that human. The state machine itself (interval, single use, expiry) lives in
 * supabase/oauth_device.sql, one transaction per poll; this module holds the
 * pieces around it, with its backends injectable so they can be tested without
 * a database.
 */

export const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
export const DEVICE_VERIFICATION_URI = "https://www.terraveler.com/link";
export const DEVICE_TTL_S = 600;
export const DEVICE_INTERVAL_S = 5;

/** Consonants only: no accidental words, and no digits or vowels to confuse with one another. */
export const USER_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ";
export const USER_CODE_LENGTH = 8;

export function generateUserCode(): string {
  let raw = "";
  for (let i = 0; i < USER_CODE_LENGTH; i++) raw += USER_CODE_ALPHABET[randomInt(USER_CODE_ALPHABET.length)];
  return raw;
}

/** The code as people read and type it: XXXX-XXXX. */
export function formatUserCode(raw: string): string {
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

/** Case-, hyphen- and whitespace-insensitive. Null unless the input is exactly one well-formed code. */
export function normalizeUserCode(input: unknown): string | null {
  const raw = String(input ?? "").toUpperCase().replace(/[\s-]+/g, "");
  if (raw.length !== USER_CODE_LENGTH) return null;
  for (const ch of raw) if (!USER_CODE_ALPHABET.includes(ch)) return null;
  return raw;
}

/** HMAC with the server pepper: a user code is only ~34 bits, so a stolen table must not be brute-forceable offline. */
export const userCodeHash = (normalized: string) => protectedHash(`user_code:${normalized}`);
export const deviceCodeHash = (deviceCode: string) => sha256(`device_code:${deviceCode}`);

export function deviceVerificationUris(userCode: string) {
  return {
    verification_uri: DEVICE_VERIFICATION_URI,
    verification_uri_complete: `${DEVICE_VERIFICATION_URI}?code=${formatUserCode(userCode)}`,
  };
}

export type DeviceClient = {
  client_id: string;
  client_name: string | null;
  client_secret_hash: string | null;
  agent_account_id: number | null;
};

export type DeviceClientCheck =
  | { ok: true; client: DeviceClient }
  | { ok: false; status: number; error: string; description: string };

/**
 * Only a confidential, self-enrolled client (a secret AND its own agent identity) may use the device grant. A public or
 * CIMD client is identified by a guessable client_id; letting it in would let an attacker phish an approval onto
 * somebody else's existing connection.
 */
export async function authenticateDeviceClient(
  loadClient: (clientId: string) => Promise<DeviceClient | null>,
  clientId: string | undefined, clientSecret: string | undefined,
): Promise<DeviceClientCheck> {
  if (!clientId) return { ok: false, status: 400, error: "invalid_request", description: "client_id is required" };
  const client = await loadClient(clientId);
  if (!client) return { ok: false, status: 401, error: "invalid_client", description: "unknown client" };
  if (!client.client_secret_hash || !client.agent_account_id)
    return { ok: false, status: 400, error: "unauthorized_client",
      description: "the device grant is only available to confidential clients registered with grant_types [\"client_credentials\"]" };
  if (!clientSecret || !constantTimeEqual(sha256(clientSecret), client.client_secret_hash))
    return { ok: false, status: 401, error: "invalid_client", description: "client authentication failed" };
  return { ok: true, client };
}

export const loadDeviceClient = async (clientId: string): Promise<DeviceClient | null> =>
  (await sb("GET",
    `oauth_clients?client_id=eq.${encodeURIComponent(clientId)}` +
    `&select=client_id,client_name,client_secret_hash,agent_account_id`))?.[0] ?? null;

export type PollOutcome = "invalid" | "expired" | "slow_down" | "pending" | "denied" | "granted";
export type PollRow = { outcome: PollOutcome; connection_id: number | null; scopes: Scope[] | null; interval_s: number | null };

export type ExchangeDeps = {
  loadClient: (clientId: string) => Promise<DeviceClient | null>;
  poll: (deviceCodeHash: string, clientId: string) => Promise<PollRow | null>;
  issue: (connectionId: number, scopes: Scope[]) => Promise<TokenPair>;
  enabled: () => boolean;
};

export const defaultExchangeDeps: ExchangeDeps = {
  loadClient: loadDeviceClient,
  poll: async (hash, clientId) =>
    (await rpc("device_grant_poll", { p_device_code_hash: hash, p_client_id: clientId }))?.[0] ?? null,
  issue: (connectionId, scopes) => issueTokens(connectionId, scopes, MCP_RESOURCE),
  enabled: deviceFlowEnabled,
};

export type ExchangeResult = { status: number; body: Record<string, unknown> };

const oauthError = (status: number, error: string, error_description: string, extra: Record<string, unknown> = {}) =>
  ({ status, body: { error, error_description, ...extra } });

/** The token endpoint's device_code step, answered per RFC 8628 section 3.5. */
export async function exchangeDeviceCode(deps: ExchangeDeps, p: Record<string, string>): Promise<ExchangeResult> {
  const { device_code, client_id } = p;
  if (!deps.enabled()) return oauthError(400, "unsupported_grant_type", "the device_code grant is not enabled on this server");
  if (!device_code) return oauthError(400, "invalid_request", "device_code is required");
  const auth = await authenticateDeviceClient(deps.loadClient, client_id, p.client_secret);
  if (!auth.ok) return oauthError(auth.status, auth.error, auth.description);

  const row = await deps.poll(deviceCodeHash(device_code), auth.client.client_id);
  switch (row?.outcome) {
    case "pending":
      return oauthError(400, "authorization_pending", "the human has not approved this code yet; keep polling at the interval");
    case "slow_down":
      return oauthError(400, "slow_down", "you polled faster than the interval; the interval is now longer", { interval: row.interval_s });
    case "denied":
      return oauthError(400, "access_denied", "the person declined, or the connection was revoked");
    case "expired":
      return oauthError(400, "expired_token", "the device code has expired; start again");
    case "granted": {
      if (row.connection_id == null) break;
      const scopes = row.scopes?.length ? row.scopes : parseScopes(undefined);
      const tokens = await deps.issue(row.connection_id, scopes);
      return { status: 200, body: { ...tokens, token_type: "Bearer", scope: scopes.join(" "), expires_in: ACCESS_TTL_S } };
    }
  }
  return oauthError(400, "invalid_grant", "unknown device code, or it has already been exchanged");
}

/** A device_code and a user_code, and the row that holds only their hashes. */
export async function createDeviceGrant(clientId: string, scopes: Scope[]) {
  const deviceCode = secret();
  for (let attempt = 0; attempt < 5; attempt++) {
    const userCode = generateUserCode();
    try {
      await sb("POST", "oauth_device_grants", {
        device_code_hash: deviceCodeHash(deviceCode),
        user_code_hash: userCodeHash(userCode),
        client_id: clientId,
        scopes,
        interval_s: DEVICE_INTERVAL_S,
        expires_at: new Date(Date.now() + DEVICE_TTL_S * 1000).toISOString(),
      });
      return { deviceCode, userCode };
    } catch (e) {
      // A user_code collision (unique violation) is the one retryable failure.
      if (!/23505|user_code_hash/.test(String((e as Error)?.message))) throw e;
    }
  }
  throw new Error("could not allocate a user code");
}

export const deviceFlowUnavailable = () =>
  ({ status: 503, body: { error: "temporarily_unavailable",
    error_description: "The device authorization flow is not enabled on this server yet (or its database is unavailable). Use the interactive sign-in or client_credentials instead." } });
