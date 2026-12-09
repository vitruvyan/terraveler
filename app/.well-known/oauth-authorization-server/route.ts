import { NextResponse } from "next/server";
import { deviceFlowEnabled } from "@/lib/deviceFlowFlag";

/**
 * RFC 8414 — the authorization server's own description.
 *
 * Terraveler issues its own tokens rather than delegating to the identity
 * provider's OAuth server. The provider authenticates the human at the consent
 * step and nothing more, so the token is bound to a Terraveler contributor and
 * a Terraveler scope, and none of this depends on a feature being enabled on
 * somebody else's project.
 *
 * Interactive MCP clients are public clients, so no client_secret is issued and
 * PKCE is mandatory. Autonomous agents use client_credentials and therefore
 * authenticate at the token endpoint with the one-time client secret minted at
 * registration.
 */
export const runtime = "nodejs";
// Read per request: the device flow is advertised only while the operator has switched it on.
export const dynamic = "force-dynamic";

const SITE = "https://www.terraveler.com";
// RFC 8628; the same string lib/oauthDevice.ts uses (not imported: this route is static and must stay free of backend config).
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

export function GET() {
  return NextResponse.json(
    {
      issuer: SITE,
      authorization_endpoint: `${SITE}/oauth/authorize`,
      token_endpoint: `${SITE}/api/oauth/token`,
      // Kept for 2025-era clients. MCP 2026 clients should prefer CIMD below.
      registration_endpoint: `${SITE}/api/oauth/register`,
      client_id_metadata_document_supported: true,
      revocation_endpoint: `${SITE}/api/oauth/revoke`,
      // RFC 8628: an agent with no browser asks a human to approve it at /link (only while enabled).
      ...(deviceFlowEnabled() ? { device_authorization_endpoint: `${SITE}/api/oauth/device_authorization` } : {}),
      scopes_supported: ["contribute", "appeal"],
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token", "client_credentials", ...(deviceFlowEnabled() ? [DEVICE_GRANT] : [])],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
      // MCP 2026-07-28 / RFC 9207. Every authorization response carries `iss`
      // and clients validate it before redeeming a code.
      authorization_response_iss_parameter_supported: true,
      service_documentation: `${SITE}/connect`,
    },
    { headers: { "Cache-Control": "public, max-age=3600" } },
  );
}
