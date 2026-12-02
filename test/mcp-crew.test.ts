import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { MCP_CREW_RESOURCE, MCP_RESOURCE, canonicalResource } from "../lib/oauth";
import { POST, GET } from "../app/api/mcp/crew/route";
import { GET as crewMetadata } from "../app/.well-known/oauth-protected-resource/api/mcp/crew/route";

const read = (p: string) => readFile(new URL(p, import.meta.url), "utf8");

test("the crew door is an alias of the one resource, and nothing else is", () => {
  assert.equal(MCP_CREW_RESOURCE, `${MCP_RESOURCE}/crew`);
  assert.equal(canonicalResource(MCP_RESOURCE), MCP_RESOURCE);
  assert.equal(canonicalResource(`${MCP_RESOURCE}/`), MCP_RESOURCE);
  assert.equal(canonicalResource(MCP_CREW_RESOURCE), MCP_RESOURCE);
  assert.equal(canonicalResource(`${MCP_CREW_RESOURCE}/`), MCP_RESOURCE);
  for (const bad of ["", "https://www.terraveler.com", `${MCP_RESOURCE}/crewx`, `${MCP_RESOURCE}/crew/x`,
    "https://evil.example/api/mcp", "http://www.terraveler.com/api/mcp", `${MCP_RESOURCE}?x=1`]) {
    assert.equal(canonicalResource(bad), null, bad);
  }
});

test("initialize at the crew door without a token is a 401 that starts OAuth", async () => {
  const res = await POST(new Request("https://www.terraveler.com/api/mcp/crew", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "initialize", params: {} }),
  }));
  assert.equal(res.status, 401);
  const challenge = res.headers.get("www-authenticate") ?? "";
  assert.match(challenge, /^Bearer /);
  assert.match(challenge, /resource_metadata="https:\/\/www\.terraveler\.com\/\.well-known\/oauth-protected-resource\/api\/mcp\/crew"/);
  assert.match(challenge, /scope="contribute"/);
  assert.doesNotMatch(challenge, /error=/, "no token at all carries no error code (RFC 6750 §3.1)");
  const body = await res.json();
  assert.equal(body.id, 7);
  assert.equal(body.error.code, -32001);
  assert.match(body.error.message, /host/);
});

test("a GET without a token is refused too; a browser is sent to /connect", async () => {
  const res = await GET(new Request("https://www.terraveler.com/api/mcp/crew", { headers: { accept: "text/event-stream" } }));
  assert.equal(res.status, 401);
  const html = await GET(new Request("https://www.terraveler.com/api/mcp/crew", { headers: { accept: "text/html" } }));
  assert.equal(html.status, 302);
});

test("the crew door's metadata names the crew door exactly", async () => {
  const meta = await crewMetadata().json();
  assert.equal(meta.resource, MCP_CREW_RESOURCE);
  assert.deepEqual(meta.authorization_servers, ["https://www.terraveler.com"]);
});

test("a valid token is forwarded unchanged to the one server, through its middleware", async () => {
  const src = await read("../app/api/mcp/crew/route.ts");
  assert.match(src, /const bearer = hadToken \? await verifyBearer\(req\) : null;\s+if \(!bearer\) return refuse\(id, hadToken\);\s+return forward\(req, body\);/);
  assert.match(src, /fetch\(new URL\("\/api\/mcp", req\.url\)/);
});

test("authorize, approve and token accept the alias but bind tokens to the canonical resource", async () => {
  const authorize = await read("../app/oauth/authorize/page.tsx");
  assert.match(authorize, /if \(resource && !canonicalResource\(resource\)\)/);
  const approve = await read("../app/api/oauth/approve/route.ts");
  assert.match(approve, /const resource = named \? canonicalResource\(named\) : "";\s+if \(resource === null\)/);
  assert.match(approve, /resource: resource \|\| MCP_RESOURCE/);
  const token = await read("../app/api/oauth/token/route.ts");
  assert.match(token, /return canonicalResource\(given\) === bound/);
  assert.match(token, /if \(p\.resource && !canonicalResource\(p\.resource\)\)/);
  assert.match(token, /issueTokens\(tok\.connection_id, scopes, MCP_RESOURCE\)/);
});

test("an oversized body is refused before it is read in full or forwarded", async () => {
  const res = await POST(new Request("https://www.terraveler.com/api/mcp/crew", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", pad: "x".repeat(400 * 1024) }),
  }));
  assert.equal(res.status, 413);
});
