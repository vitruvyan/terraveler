import { NextResponse } from "next/server";
import { MCP_CREW_RESOURCE } from "@/lib/oauth";

/**
 * RFC 9728 metadata for the contributor door, /api/mcp/crew.
 *
 * `resource` names this door exactly, because a client compares it with the URL it was given
 * and refuses a mismatch. The authorization server treats it as an alias: the tokens it issues
 * are bound to /api/mcp and are valid at both addresses (lib/oauth.ts canonicalResource).
 */
export const runtime = "nodejs";
export const dynamic = "force-static";

const SITE = "https://www.terraveler.com";

export function GET() {
  return NextResponse.json(
    {
      resource: MCP_CREW_RESOURCE,
      authorization_servers: [SITE],
      scopes_supported: ["contribute", "review", "appeal"],
      bearer_methods_supported: ["header"],
      resource_documentation: `${SITE}/connect`,
      resource_name: "Terraveler — the crew's door (sign-in required)",
    },
    { headers: { "Cache-Control": "public, max-age=3600" } },
  );
}
