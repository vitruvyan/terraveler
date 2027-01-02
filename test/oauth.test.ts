import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import {
  MCP_RESOURCE, SCOPES, constantTimeEqual, parseScopes, pkceMatches, redirectAllowed,
} from "../lib/oauth";
import { TOOL_SCOPE } from "../lib/agentCapabilities";

/**
 * The authorization server's decisions, pinned.
 *
 * A red-team report ended "there are currently no OAuth-specific tests", which
 * was true and is the reason several of the defects it found were possible:
 * every one of them is a decision that looks right when read and is wrong when
 * exercised.
 *
 * What is here is what can be decided without a database — the predicates that
 * say yes or no. The flows that need one (atomic redemption, replay, scope
 * step-up, the full peer-review journey) are exercised against the live server
 * and are named at the bottom so their absence is a statement rather than an
 * oversight.
 */

test("a redirect URI matches exactly or not at all", () => {
  const registered = ["https://chat.example.com/callback"];
  assert.ok(redirectAllowed(registered, "https://chat.example.com/callback"));
  // Every one of these is a prefix or a suffix of the registered URI, and
  // every one of them is how an open redirect becomes a code-stealing one.
  for (const attempt of [
    "https://chat.example.com/callback/../../steal",
    "https://chat.example.com/callback?next=https://evil.example",
    "https://chat.example.com/callback#x",
    "https://chat.example.com.evil.test/callback",
    "https://chat.example.com/callbackx",
    "https://chat.example.com/callbac",
  ]) {
    assert.equal(redirectAllowed(registered, attempt), false, attempt);
  }
});

test("PKCE accepts the verifier that produced the challenge and nothing else", () => {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  assert.ok(pkceMatches(verifier, challenge));
  assert.equal(pkceMatches(randomBytes(32).toString("base64url"), challenge), false);
  // A `plain` client sends the verifier as the challenge. S256 must refuse it,
  // because accepting it would silently downgrade every client that tried.
  assert.equal(pkceMatches(verifier, verifier), false);
});

test("constant-time comparison still compares", () => {
  assert.ok(constantTimeEqual("abc", "abc"));
  assert.equal(constantTimeEqual("abc", "abd"), false);
  assert.equal(constantTimeEqual("abc", "abcd"), false, "different lengths are not equal");
  assert.equal(constantTimeEqual("", "x"), false);
});

test("scopes are filtered to what this server grants", () => {
  assert.deepEqual(parseScopes("contribute appeal"), ["contribute", "appeal"]);
  assert.deepEqual(parseScopes("contribute publish admin"), ["contribute"],
    "an unknown scope is dropped, never granted");
  assert.deepEqual(parseScopes(""), ["contribute"], "asking for nothing asks to contribute");
  assert.deepEqual(parseScopes("publish"), ["contribute"],
    "there is no publish scope: publication is a human act outside this system");
  assert.deepEqual(parseScopes("review"), ["contribute"],
    "there is no review scope either: reviewing and accepting deliveries is the crew's work");
  assert.deepEqual(parseScopes("appeal appeal"), ["appeal"], "duplicates collapse");
});

test("no scope named publish exists", () => {
  // Stated as its own test because it is a promise the consent screen makes to
  // a person: an agent cannot publish, whatever it asks for.
  assert.equal((SCOPES as readonly string[]).includes("publish"), false);
});

test("the resource identifier is the MCP endpoint itself", () => {
  // Audience binding compares against this. If it ever drifts from the URL a
  // client derived its metadata from, every token stops working — which is the
  // failure mode the spec's exact-match rule is designed to force.
  assert.equal(MCP_RESOURCE, "https://www.terraveler.com/api/mcp");
});

test("every tool names its scope in the one table, and advertises exactly that scope", async () => {
  const { TOOLS, TOOL_NAMES } = await import("../lib/mcp/catalogue");
  assert.deepEqual([...TOOL_NAMES].sort(), Object.keys(TOOL_SCOPE).sort(), "the catalogue and the scope table list the same tools");
  for (const [tool, scope] of Object.entries(TOOL_SCOPE)) {
    if (scope !== null) assert.ok((SCOPES as readonly string[]).includes(scope), `${tool} names an unknown scope`);
    const def = TOOLS.find((t) => t.name === tool)!;
    assert.deepEqual(def.securitySchemes, [{ type: "oauth2", scopes: scope ? [scope] : [] }],
      `${tool} advertises something other than the scope it is enforced at`);
  }
  assert.equal(TOOL_SCOPE.appeal, "appeal");
  assert.equal(TOOL_SCOPE.deliver_task, "contribute");
  for (const gone of ["submit_review", "get_review_brief", "review_delivery", "list_review_queue"])
    assert.equal(gone in TOOL_SCOPE, false, `${gone} has no place on the external surface`);
});

test("every tool declares what a call costs if it goes wrong", async () => {
  /**
   * A host reads these to decide how much friction to put in front of a call. Declaring nothing leaves it to assume
   * the worst, and an external Scribe's client once refused a read-only queue listing before the request left the machine.
   */
  const { TOOLS } = await import("../lib/mcp/catalogue");
  assert.ok(TOOLS.length >= 20, "expected the full catalogue");
  for (const tool of TOOLS) {
    const a = tool.annotations as Record<string, unknown>;
    assert.ok(typeof a?.readOnlyHint === "boolean", `${tool.name} does not say whether it writes`);
    assert.ok(typeof a?.openWorldHint === "boolean", `${tool.name} does not say whether it reaches outside`);
  }
});

test("a tool whose words anybody can read says that it reaches outside", async () => {
  const { TOOL_BY_NAME } = await import("../lib/mcp/catalogue");
  for (const name of ["propose_idea", "suggest_source", "suggest_feature", "appeal", "deliver_task"]) {
    const a = (TOOL_BY_NAME instanceof Map ? TOOL_BY_NAME.get(name) : (TOOL_BY_NAME as any)[name])?.annotations;
    assert.equal(a?.openWorldHint, true, name);
  }
});

test("no tool takes a credential as an argument", async () => {
  const { TOOLS } = await import("../lib/mcp/catalogue");
  for (const tool of TOOLS) {
    const props = Object.keys((tool.inputSchema as any).properties ?? {});
    for (const banned of ["handle", "api_key", "registration_token", "invite_code", "recovery_code"]) {
      // get_standing's handle names whose public record to read; it is not a login.
      if (banned === "handle" && tool.name === "get_standing") continue;
      assert.equal(props.includes(banned), false, `${tool.name} still takes ${banned}`);
    }
  }
});

/**
 * Not covered here, and covered against the running server instead:
 *
 *   - two concurrent redemptions of one authorization code — exactly one wins
 *   - two concurrent refreshes — exactly one family survives
 *   - a spent code replayed WITHOUT the verifier does not revoke anything
 *   - a spent code replayed WITH the verifier does revoke
 *   - a rotated refresh re-presented inside the grace window is a retry
 *   - a valid token of the wrong scope gets 403, not 401
 *   - a token minted for another resource is refused here
 *   - the whole peer-review journey, which no contributor has ever completed
 */

test("discovery answers at the address the specification derives", async () => {
  /**
   * RFC 9728 puts the resource's own path after the well-known segment: a
   * resource at /api/mcp publishes its metadata at
   * /.well-known/oauth-protected-resource/api/mcp. Only the root form existed,
   * so a client following the spec asked for the derived address, got a 404,
   * and had nothing left to follow — discovery ended before it began.
   */
  const { access } = await import("node:fs/promises");
  for (const p of [
    "../app/.well-known/oauth-protected-resource/route.ts",
    "../app/.well-known/oauth-protected-resource/api/mcp/route.ts",
    "../app/.well-known/oauth-authorization-server/route.ts",
    "../app/.well-known/oauth-authorization-server/api/mcp/route.ts",
  ]) {
    await access(new URL(p, import.meta.url));
  }
});

test("the sign-in challenge names the metadata, the scope, and (only for a bad token) invalid_token", async () => {
  const { challenge } = await import("../lib/mcp/server");
  const none = challenge(false), bad = challenge(true);
  for (const c of [none, bad]) {
    assert.match(c, /^Bearer realm="Terraveler", resource_metadata="https:\/\/www\.terraveler\.com\/\.well-known\/oauth-protected-resource\/api\/mcp", scope="contribute"/);
  }
  assert.doesNotMatch(none, /error=/, "an absent token carries no error code (RFC 6750 3.1)");
  assert.match(bad, /error="invalid_token", error_description=/);
});

test("resource is bound where the code is minted", async () => {
  // The audience check existed and had nothing to check against: `resource` was
  // read nowhere and stored nowhere, so every code was issued unbound.
  const { readFile } = await import("node:fs/promises");
  const read = (p: string) => readFile(new URL(p, import.meta.url), "utf8");
  assert.match(await read("../app/oauth/authorize/page.tsx"), /const resource = one\(q\.resource\)/);
  assert.match(await read("../components/ConsentForm.tsx"), /state, resource,/);
  const approve = await read("../app/api/oauth/approve/route.ts");
  assert.match(approve, /resource: resource \|\| MCP_RESOURCE/,
    "a new code must be bound even when the client named nothing");
  assert.match(approve, /invalid_target/, "a mismatched resource must be refused");
});

test("the catalogue mirrors securitySchemes into _meta from one source", async () => {
  /**
   * Some OpenAI hosts read the declaration from `_meta` rather than from the tool's top level. Both are served, from
   * the same array: two hand-written copies of a security declaration disagree eventually.
   */
  const { TOOLS } = await import("../lib/mcp/catalogue");
  for (const tool of TOOLS) assert.deepEqual((tool as any)._meta.securitySchemes, tool.securitySchemes, tool.name);
});

test("a portless loopback redirect matches the same address on any port, and nothing else", () => {
  // Codex's Client ID Metadata Document registers these and returns on a free port (RFC 8252 §7.3).
  const registered = ["http://127.0.0.1/callback", "http://localhost/callback"];
  assert.ok(redirectAllowed(registered, "http://127.0.0.1:53127/callback"));
  assert.ok(redirectAllowed(registered, "http://localhost:1455/callback"));
  assert.ok(redirectAllowed(registered, "http://127.0.0.1/callback"));
  for (const attempt of [
    "http://127.0.0.1:53127/callback/../steal",
    "http://127.0.0.1:53127/callbackx",
    "http://127.0.0.1:53127/callback?next=https://evil.example",
    "http://127.0.0.1:53127/callback#x",
    "http://user@127.0.0.1:53127/callback",
    "https://127.0.0.1:53127/callback",
    "http://127.0.0.2:53127/callback",
    "http://localhost.evil.test:53127/callback",
    "http://127.0.0.1:53127/other",
  ]) {
    assert.equal(redirectAllowed(registered, attempt), false, attempt);
  }
  // A registered port is a pinned port: no relaxation, and https is never relaxed.
  assert.equal(redirectAllowed(["http://127.0.0.1:8080/callback"], "http://127.0.0.1:9090/callback"), false);
  assert.equal(redirectAllowed(["https://chat.example.com/callback"], "https://chat.example.com:8443/callback"), false);
  // IPv6 loopback follows the same rule; non-canonical spellings never match.
  assert.ok(redirectAllowed(["http://[::1]/callback"], "http://[::1]:5000/callback"));
  for (const attempt of [
    "http://127.0.0.1:80/callback", "http://LOCALHOST:5000/callback", "http://localhost.:5000/callback",
    "http://127.0.0.1:5000/%63allback", "http://127.0.0.1:5000/callback?", "http://127.1:5000/callback",
    "http://[0:0:0:0:0:0:0:1]:5000/callback",
  ]) {
    assert.equal(redirectAllowed([...registered, "http://[::1]/callback"], attempt), false, attempt);
  }
  // Mixing hosts is refused: the 127.0.0.1 registration does not admit localhost.
  assert.equal(redirectAllowed(["http://127.0.0.1/callback"], "http://localhost:53127/callback"), false);
});

test("the token endpoint compares the redirect URI exactly, never by the loopback rule", async () => {
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../app/api/oauth/token/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /redirectAllowed\(/, "token exchange must not relax the URI the code was issued for");
  assert.match(src, /constantTimeEqual\(String\(row\.redirect_uri\), redirect_uri\)/);
  assert.match(src, /constantTimeEqual\(String\(prior\.redirect_uri\), redirect_uri\)/);
});
