import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { cimdRefusal, isPublicIp, pinnedLookup, validateCimdClientId, validateDocument } from "../lib/cimd";
import http from "node:http";

const read = (p: string) => readFile(new URL(p, import.meta.url), "utf8");

test("CIMD client ids are stable HTTPS document URLs", () => {
  assert.ok(validateCimdClientId("https://agent.example/oauth/client.json"));
  for (const bad of [
    "http://agent.example/oauth/client.json",
    "https://agent.example/",
    "https://user:pass@agent.example/oauth/client.json",
    "https://agent.example/oauth/client.json#fragment",
    "https://agent.example/oauth/client.json?version=1",
    "https://agent.example/oauth/../admin",
    "https://agent.example/oauth/%2e%2e/admin",
  ]) assert.equal(validateCimdClientId(bad), null, bad);
});

test("CIMD SSRF policy rejects local, private, metadata and documentation ranges", () => {
  for (const ip of [
    "127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254",
    "100.64.0.1", "192.0.2.1", "198.51.100.1", "203.0.113.1",
    "::1", "fc00::1", "fe80::1", "2001:db8::1",
  ]) assert.equal(isPublicIp(ip), false, ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"])
    assert.equal(isPublicIp(ip), true, ip);
});

test("CIMD fetch is pinned and bounded rather than a generic server-side fetch", async () => {
  const cimd = await read("../lib/cimd.ts");
  assert.match(cimd, /lookup\(url\.hostname, \{ all: true, verbatim: true \}\)/);
  assert.match(cimd, /records\.some\(\(r\) => !isPublicIp\(r\.address\)\)/);
  assert.match(cimd, /lookup: pinnedLookup\(pinned\)/);
  assert.match(cimd, /CIMD redirects are not followed/);
  assert.match(cimd, /MAX_BYTES = 64 \* 1024/);
  assert.match(cimd, /TIMEOUT_MS = 3000/);
});

test("authorization metadata prefers CIMD while DCR remains as fallback", async () => {
  const metadata = await read("../app/.well-known/oauth-authorization-server/route.ts");
  assert.match(metadata, /client_id_metadata_document_supported:\s*true/);
  assert.match(metadata, /registration_endpoint:/,
    "DCR remains during the deprecation window for older MCP hosts");

  const page = await read("../app/oauth/authorize/page.tsx");
  const approve = await read("../app/api/oauth/approve/route.ts");
  assert.match(page, /resolveOAuthClient\(client_id\)/);
  assert.match(approve, /resolveOAuthClient\(String\(client_id\)\)/);
});

test("the pinned lookup answers both the single and the all:true (happy-eyeballs) form", () => {
  const lk = pinnedLookup({ address: "160.79.104.10", family: 4 });
  lk("x", { all: true }, (err: unknown, addrs: unknown) => {
    assert.equal(err, null);
    assert.deepEqual(addrs, [{ address: "160.79.104.10", family: 4 }]);
  });
  lk("x", {}, (err: unknown, addr: unknown, fam: unknown) => {
    assert.equal(err, null); assert.equal(addr, "160.79.104.10"); assert.equal(fam, 4);
  });
});

test("a real Node socket connects through the pinned lookup (no 'Invalid IP address')", async () => {
  const server = http.createServer((_q, r) => { r.setHeader("content-type", "application/json"); r.end("{}"); });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  const port = (server.address() as { port: number }).port;
  try {
    const status = await new Promise<number>((ok, ko) => {
      const req = http.request({ host: "pinned.invalid", port, path: "/", lookup: pinnedLookup({ address: "127.0.0.1", family: 4 }) as never },
        (res) => { res.resume(); ok(res.statusCode ?? 0); });
      req.on("error", ko); req.end();
    });
    assert.equal(status, 200);
  } finally { server.close(); }
});

test("a client that can be public is accepted even when it prefers a signed assertion", () => {
  const id = "https://chatgpt.com/oauth/abc/client.json";
  const doc = { client_id: id, client_name: "ChatGPT", redirect_uris: ["https://chatgpt.com/connector/oauth/abc"],
    grant_types: ["authorization_code", "refresh_token"], token_endpoint_auth_method: "private_key_jwt" };
  assert.deepEqual(validateDocument(id, { ...doc, token_endpoint_auth_methods_supported: ["private_key_jwt", "none"] }).redirect_uris,
    doc.redirect_uris);

  assert.throws(() => validateDocument(id, doc), /public PKCE clients only/, "the preference alone still decides without a list");
  for (const list of [["private_key_jwt"], [], "none", null])
    assert.throws(() => validateDocument(id, { ...doc, token_endpoint_auth_method: "none", token_endpoint_auth_methods_supported: list }),
      /public PKCE clients only/, JSON.stringify(list));
  assert.throws(() => validateDocument("https://evil.example/client.json", { ...doc, token_endpoint_auth_methods_supported: ["none"] }),
    /does not exactly match/);
});

test("the log says why a client was refused and never repeats a backend's answer", () => {
  assert.equal(cimdRefusal(new Error("CIMD returned HTTP 403")), "CIMD returned HTTP 403");
  assert.doesNotMatch(cimdRefusal(new Error("PostgREST 401: secret-ish body")), /secret/);
});
