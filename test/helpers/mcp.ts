import type { Bearer } from "../../lib/oauth";

/** A signed-in agent, as verifyBearer would resolve it. Override any field per test. */
export const BEARER: Bearer = {
  connection_id: 11, client_id: "https://client.example.test/metadata.json", agent_account_id: 5, agent_id: "agent_test_5",
  contributor_id: 7, handle: "test-scribe", scopes: ["contribute", "appeal"], human_principal_id: null,
};

/**
 * POST one JSON-RPC message to the one MCP server as a signed-in agent (lib/mcp/server.ts), with the bearer check
 * replaced by a fixture so a test needs no OAuth tables. Pass bearer: null for "a token the server cannot verify".
 */
export async function mcp(body: unknown, opts: { bearer?: Bearer | null; headers?: Record<string, string>; url?: string } = {}) {
  const { handleMcpPost } = await import("../../lib/mcp/server");
  const bearer = opts.bearer === undefined ? BEARER : opts.bearer;
  const req = new Request(opts.url ?? "https://www.terraveler.com/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer fixture-token", ...(opts.headers ?? {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return handleMcpPost(req, { verifyBearer: async () => bearer });
}

/** tools/call as a 2025-era client sends it (no envelope headers). */
export const callTool = (name: string, args: unknown = {}, opts: Parameters<typeof mcp>[1] = {}) =>
  mcp({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, opts);
