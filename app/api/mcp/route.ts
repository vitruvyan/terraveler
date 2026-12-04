import { handleMcpGet, handleMcpPost } from "@/lib/mcp/server";

/**
 * Terraveler's one MCP server, https://www.terraveler.com/api/mcp. Everything lives in lib/mcp/: this file only binds
 * the handlers to Next.js. Sign-in is required from the very first request (see lib/mcp/server.ts).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export function POST(req: Request) { return handleMcpPost(req); }
export function GET(req: Request) { return handleMcpGet(req); }
// No sessions and no GET stream: DELETE has nothing to end.
export function DELETE(req: Request) { return handleMcpGet(req); }
