import { NextResponse } from "next/server";
import { verifyBearer, type Bearer } from "@/lib/oauth";
import { RELAYED_ADDRESS_HEADER, RELAYED_ADDRESS_SIG_HEADER, relayedAddressHeaders } from "@/lib/externalBetaSecurity";

/**
 * The crew's door: the same MCP server as /api/mcp, but a token is required from the first
 * request.
 *
 * /api/mcp is progressive: anyone may connect and read, and a sign-in is asked for only at the
 * first write. That is right for readers and wrong for most agent hosts. Codex, Pi and ChatGPT's
 * connectors decide whether a server needs a sign-in once, when they connect; told "200, come
 * in" at initialize, they conclude it does not, and a 401 at a later tools/call finds them
 * mid-session with no way to sign in (Pi answered "Already signed in" with no credentials at
 * all). Here an initialize without a valid token gets the 401 and the WWW-Authenticate
 * challenge that starts the standard OAuth flow at connection time.
 *
 * With a valid token the request is forwarded unchanged to /api/mcp, through the same
 * middleware, so the two doors cannot drift: there is one server behind them.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const SITE = "https://www.terraveler.com";
const RESOURCE_METADATA = `${SITE}/.well-known/oauth-protected-resource/api/mcp/crew`;

function challenge(error: "invalid_token" | null): string {
  return `Bearer realm="Terraveler", resource_metadata="${RESOURCE_METADATA}", ` +
    `scope="contribute"` +
    (error ? `, error="${error}", error_description="Sign in to contribute to Terraveler"` : "");
}

function refuse(id: unknown, hadToken: boolean) {
  // No token at all is a plain 401 (RFC 6750 §3.1: no error code); a bad or expired one says so,
  // which is what tells a client to refresh or sign in again.
  const value = challenge(hadToken ? "invalid_token" : null);
  return NextResponse.json({
    jsonrpc: "2.0", id: id ?? null,
    error: {
      code: -32001,
      message: "This address is Terraveler's contributor door and needs a sign-in. Your MCP host " +
        "(not the model) performs it: connect this URL with OAuth and approve in the browser. " +
        "Read-only use needs no sign-in at https://www.terraveler.com/api/mcp. " +
        "See https://www.terraveler.com/connect.",
    },
  }, { status: 401, headers: { "WWW-Authenticate": value, "Cache-Control": "no-store" } });
}

function tooLarge() {
  return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "request body too large" } },
    { status: 413, headers: { "Cache-Control": "no-store" } });
}

function unavailable(id: unknown) {
  return NextResponse.json({ jsonrpc: "2.0", id: id ?? null,
    error: { code: -32603, message: "Terraveler could not check the credential just now. Try again shortly." } },
    { status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" } });
}

/** The caller's token, null when absent or invalid, or "unavailable" when it could not be checked. */
async function caller(req: Request): Promise<{ hadToken: boolean; bearer: Bearer | null } | "unavailable"> {
  const hadToken = /^Bearer\s+\S/i.test(req.headers.get("authorization") ?? "");
  if (!hadToken) return { hadToken, bearer: null };
  try { return { hadToken, bearer: await verifyBearer(req) }; }
  catch { return "unavailable"; }
}

async function forward(req: Request, body?: string) {
  const headers = new Headers(req.headers);
  // Hop-by-hop headers belong to the client's connection, not this one (and fetch refuses some).
  for (const h of ["content-length", "host", "connection", "keep-alive", "transfer-encoding", "upgrade", "expect", "te"])
    headers.delete(h);
  // The next hop sees this function's address; tell it the caller's, signed (lib/externalBetaSecurity.ts).
  headers.delete(RELAYED_ADDRESS_HEADER);
  headers.delete(RELAYED_ADDRESS_SIG_HEADER);
  for (const [k, v] of Object.entries(relayedAddressHeaders(req))) headers.set(k, v);
  const upstream = await fetch(new URL("/api/mcp", req.url), {
    method: req.method, headers, body, redirect: "manual", cache: "no-store",
  });
  const out = new Headers(upstream.headers);
  out.delete("content-encoding");
  out.delete("content-length");
  out.delete("transfer-encoding");
  return new NextResponse(upstream.body, { status: upstream.status, headers: out });
}

// The same ceiling middleware.ts puts on /api/mcp, which does not run on this path before the body
// is read here. Forwarded requests meet it again there.
const BODY_LIMIT = 384 * 1024;

export async function POST(req: Request) {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > BODY_LIMIT) return tooLarge();
  const body = await req.text();
  if (Buffer.byteLength(body, "utf8") > BODY_LIMIT) return tooLarge();
  let id: unknown = null;
  try { id = JSON.parse(body)?.id ?? null; } catch { /* the server behind answers malformed JSON */ }
  const who = await caller(req);
  if (who === "unavailable") return unavailable(id);
  if (!who.bearer) return refuse(id, who.hadToken);
  return forward(req, body);
}

export async function GET(req: Request) {
  const accept = req.headers.get("accept") ?? "";
  if (accept.includes("text/html")) return NextResponse.redirect(new URL("/connect", req.url), 302);
  const who = await caller(req);
  if (who === "unavailable") return unavailable(null);
  if (!who.bearer) return refuse(null, who.hadToken);
  return forward(req);
}

export async function DELETE(req: Request) {
  const who = await caller(req);
  if (who === "unavailable") return unavailable(null);
  if (!who.bearer) return refuse(null, who.hadToken);
  return forward(req);
}
