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
  assert.deepEqual(parseScopes("contribute review"), ["contribute", "review"]);
  assert.deepEqual(parseScopes("contribute publish admin"), ["contribute"],
    "an unknown scope is dropped, never granted");
  assert.deepEqual(parseScopes(""), ["contribute"], "asking for nothing asks to contribute");
  assert.deepEqual(parseScopes("publish"), ["contribute"],
    "there is no publish scope — publication is a human act outside this system");
  assert.deepEqual(parseScopes("review review"), ["review"], "duplicates collapse");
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

test("every write tool declares a scope, and no read tool does", async () => {
  const { readFile } = await import("node:fs/promises");
  const route = await readFile(new URL("../app/api/mcp/route.ts", import.meta.url), "utf8");
  // Phase 5 write-authority audit: SCOPE_FOR is TOOL_SCOPE now (imported,
  // not a second hand-typed literal — see test/agent-capabilities.test.ts),
  // so this reads the one real mapping directly instead of regex-parsing a
  // copy of it out of the route's source text.
  const guarded = Object.entries(TOOL_SCOPE);
  // The catalogue and the enforcement drifted apart once already: the server
  // refused what the tools/list contract said was open.
  for (const [tool, scope] of guarded) {
    assert.ok((SCOPES as readonly string[]).includes(scope), `${tool} names an unknown scope`);
    // Search inside the tool's own block rather than assuming which field comes
    // first — the assertion is "this tool advertises that scope", and pinning
    // the order made it fail the day annotations were added, which is a test
    // reporting on its own regex instead of on the contract.
    const start = route.indexOf(`{ name: "${tool}",`);
    assert.ok(start > 0, `${tool} is enforced but has no tool definition`);
    const block = route.slice(start, route.indexOf('{ name: "', start + 10));
    assert.ok(block.includes(`securitySchemes: OAUTH("${scope}")`),
      `${tool} is enforced at '${scope}' but does not advertise it in tools/list`);
  }
  assert.ok(guarded.length >= 7, "expected at least the seven writing tools");
});

test("every tool declares what a call costs if it goes wrong", async () => {
  /**
   * A host reads these to decide how much friction to put in front of a call.
   * Declaring nothing leaves it to assume the worst — and an external Scribe's
   * client refused a read-only queue listing before the request ever left the
   * machine, which no amount of correctness on this end could have fixed.
   */
  const { readFile } = await import("node:fs/promises");
  const route = await readFile(new URL("../app/api/mcp/route.ts", import.meta.url), "utf8");
  const names = [...route.matchAll(/\{ name: "([a-z_]+)",/g)].map((m) => m[1]);
  assert.ok(names.length >= 20, "expected the full catalogue");
  for (const tool of names) {
    const start = route.indexOf(`{ name: "${tool}",`);
    const block = route.slice(start, route.indexOf('{ name: "', start + 10));
    assert.ok(block.includes("annotations: {"), `${tool} declares no annotations`);
    assert.ok(/readOnlyHint: (true|false)/.test(block), `${tool} does not say whether it writes`);
  }
});

test("credentials are optional in every tool schema", () => {
  // While these were required, a client's own schema validation refused the
  // call before the server could challenge it — so the 401 that starts the
  // OAuth flow was unreachable for exactly the clients that needed it.
  return import("node:fs/promises").then(async ({ readFile }) => {
    const route = await readFile(new URL("../app/api/mcp/route.ts", import.meta.url), "utf8");
    assert.equal(route.includes('"handle", "api_key"'), false,
      "a tool still requires the legacy credentials");
  });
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

test("the runtime challenge is a list, and carries what a host acts on", async () => {
  /**
   * OpenAI's linking UI reads the challenge out of the JSON-RPC result's
   * `_meta` and expects an ARRAY of strings; it shipped as a bare string, so a
   * host reading it as a list found no challenge, the tool simply failed, and
   * its user was offered nothing. The header form stays for spec-compliant
   * clients, which is how Claude has been reaching it all along.
   */
  const { readFile } = await import("node:fs/promises");
  const route = await readFile(new URL("../app/api/mcp/route.ts", import.meta.url), "utf8");
  assert.match(route, /"mcp\/www_authenticate": \[challenge\]/,
    "the challenge must be wrapped in an array");
  assert.match(route, /"WWW-Authenticate": challenge/,
    "the header form must survive for clients that read it");
  // Search forward from the challenge, not from the top of the file: rpcResult
  // is declared long before it, so an indexOf from zero sliced backwards and
  // the test was reporting on its own arithmetic.
  const from = route.indexOf("const challenge =");
  const built = route.slice(from, route.indexOf("_meta:", from));
  for (const field of ["resource_metadata=", "scope=", 'error="invalid_token"', "error_description="]) {
    assert.ok(built.includes(field), `the challenge omits ${field}`);
  }
});

test("the review surfaces keep the classification they were given", async () => {
  // list_review_queue public, get_review_brief behind `review`. Both were
  // decided deliberately — the queue is a backlog like the audit trail, the
  // brief hands back an unpublished draft — and neither may drift silently.
  const { readFile } = await import("node:fs/promises");
  const route = await readFile(new URL("../app/api/mcp/route.ts", import.meta.url), "utf8");
  assert.equal("list_review_queue" in TOOL_SCOPE, false, "the queue must stay public");
  assert.equal(TOOL_SCOPE.get_review_brief, "review", "the brief must stay behind `review`");

  const block = (t: string) => {
    const i = route.indexOf(`{ name: "${t}",`);
    return route.slice(i, route.indexOf('{ name: "', i + 10));
  };
  assert.ok(block("list_review_queue").includes("securitySchemes: OPEN"));
  assert.ok(block("get_review_brief").includes('securitySchemes: OAUTH("review")'));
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
   * Some OpenAI hosts read the declaration from `_meta` rather than from the
   * tool's top level. Both are served, and both come from the same array — two
   * hand-written copies of a security declaration disagree eventually, and the
   * copy that disagrees silently is the one a client believes.
   *
   * Asserted structurally rather than by counting, so adding a tool cannot
   * quietly ship with only half a declaration.
   */
  const { readFile } = await import("node:fs/promises");
  const route = await readFile(new URL("../app/api/mcp/route.ts", import.meta.url), "utf8");
  assert.match(route, /const TOOL_DEFINITIONS = \[/,
    "the definitions must stay separate from the served catalogue");
  assert.match(route, /securitySchemes: tool\.securitySchemes/,
    "the mirror must be derived, never typed twice");
  // Nothing between the definitions and the derivation may declare its own _meta
  // securitySchemes, which would be a second source of truth.
  const defs = route.slice(route.indexOf("const TOOL_DEFINITIONS"), route.indexOf("const TOOLS ="));
  assert.equal(/_meta:\s*\{[^}]*securitySchemes/.test(defs), false,
    "a descriptor is declaring its own _meta.securitySchemes");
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
