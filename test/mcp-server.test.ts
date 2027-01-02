import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
process.env.POSTGREST_URL = "https://data.invalid";
process.env.POSTGREST_SERVICE_KEY = "fixture";
import { BEARER, callTool, mcp } from "./helpers/mcp";
import { TOOLS } from "../lib/mcp/catalogue";
import { MCP_RESOURCE, canonicalResource } from "../lib/oauth";

const root = join(__dirname, "..");
const SITE_META = "https://www.terraveler.com/.well-known/oauth-protected-resource/api/mcp";
const initialize = { jsonrpc: "2.0", id: 7, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } };

const CATALOGUE = [
  "get_capabilities", "get_standing", "appeal", "link_to_human", "create_human_link_token",
  "search_atlas", "get_voyage", "get_place", "get_context_events", "get_contract", "get_audit",
  "search_sources", "fetch_source_text", "get_wikipedia_outline", "search_commons_images", "fetch_commons_image", "geocode_place",
  "list_tasks", "get_task", "request_task", "claim_task", "decline_task", "deliver_task",
  "get_flyby_guide", "propose_idea", "suggest_source", "suggest_feature", "read_task_scene",
];
const REMOVED = [
  "list_gaps", "claim_gap", "submit_draft", "validate_draft", "suggest_content", "list_review_queue", "get_review_brief",
  "submit_review", "get_submission_status", "review_delivery", "register", "rotate_key", "how_it_works", "list_event_gaps",
  "list_sources", "get_source", "list_source_proposals", "get_source_proposal",
];

// ------------------------------------------------------------------------------------------------ sign-in from the first request
test("initialize without a token is a 401 with the exact challenge, and a body the agent can relay", async () => {
  const res = await mcp(initialize, { headers: { authorization: "" } });
  assert.equal(res.status, 401);
  assert.equal(res.headers.get("www-authenticate"),
    `Bearer realm="Terraveler", resource_metadata="${SITE_META}", scope="contribute"`);
  const body = await res.json();
  assert.equal(body.id, 7);
  assert.equal(body.error.code, -32001);
  assert.match(body.error.message, /host/);
  assert.match(body.error.message, /connect https:\/\/www\.terraveler\.com\/api\/mcp/);
  assert.match(body.error.message, /new session/);
  assert.match(body.error.message, /voyager-names/, "the unattended path is named too");
  assert.match(body.error.message, /client_credentials/);
});

test("every method is protected, not only initialize", async () => {
  for (const method of ["tools/list", "ping", "server/discover", "notifications/initialized"]) {
    const res = await mcp({ jsonrpc: "2.0", id: 1, method }, { headers: { authorization: "" } });
    assert.equal(res.status, 401, method);
  }
  for (const name of CATALOGUE) assert.equal((await callTool(name, {}, { headers: { authorization: "" } })).status, 401, name);
});

test("an invalid or expired token adds error=invalid_token to the challenge", async () => {
  const res = await mcp(initialize, { bearer: null });
  assert.equal(res.status, 401);
  const challenge = res.headers.get("www-authenticate") ?? "";
  assert.match(challenge, /^Bearer realm="Terraveler", resource_metadata="[^"]+", scope="contribute", error="invalid_token", error_description="[^"]+"$/);
  assert.match((await res.json()).error.message, /not valid/);
});

test("a database error while checking the token is a 503 with Retry-After, never a 500", async () => {
  const { handleMcpPost } = await import("../lib/mcp/server");
  const res = await handleMcpPost(new Request("https://www.terraveler.com/api/mcp", {
    method: "POST", headers: { authorization: "Bearer x", "content-type": "application/json" }, body: JSON.stringify(initialize),
  }), { verifyBearer: async () => { throw new Error("backend 500: PRIVATE DATABASE DETAIL"); } });
  assert.equal(res.status, 503);
  assert.ok(Number(res.headers.get("retry-after")) > 0);
  const text = JSON.stringify(await res.json());
  assert.doesNotMatch(text, /PRIVATE/);
});

test("the body limit holds before anything is parsed: 413 over 384 KB, with or without a token", async () => {
  const big = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", pad: "x".repeat(400 * 1024) });
  assert.equal((await mcp(big)).status, 413);
  assert.equal((await mcp(big, { headers: { authorization: "" } })).status, 413);
  assert.equal((await mcp({ jsonrpc: "2.0", id: 1, method: "ping" })).status, 200);
});

test("GET sends a browser to /connect and answers 405 to everything else; there is no GET stream", async () => {
  const { GET, DELETE, POST } = await import("../app/api/mcp/route");
  const html = await GET(new Request("https://www.terraveler.com/api/mcp", { headers: { accept: "text/html" } }));
  assert.equal(html.status, 302); assert.match(html.headers.get("location") ?? "", /\/connect$/);
  for (const handler of [GET, DELETE]) {
    const res = await handler(new Request("https://www.terraveler.com/api/mcp", { headers: { accept: "text/event-stream" } }));
    assert.equal(res.status, 405); assert.equal(res.headers.get("allow"), "POST");
  }
  assert.equal(typeof POST, "function");
});

// ------------------------------------------------------------------------------------------------ the catalogue
test("tools/list is exactly the catalogue, in order, each tool declaring its scope and refusing extra fields", async () => {
  const res = await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.equal(res.status, 200);
  const { result } = await res.json();
  assert.deepEqual(result.tools.map((t: any) => t.name), CATALOGUE);
  assert.deepEqual(TOOLS.map((t) => t.name), CATALOGUE);
  for (const t of result.tools) {
    assert.equal(t.inputSchema.additionalProperties, false, t.name);
    assert.ok(t.securitySchemes?.[0]?.type === "oauth2", `${t.name} is protected`);
    assert.deepEqual(t._meta.securitySchemes, t.securitySchemes);
  }
});

test("every tool has a title a person can read and says whether it writes: connector directories refuse it otherwise", () => {
  for (const t of TOOLS) {
    assert.ok(t.title.length > 5 && t.title.length <= 60 && !t.title.includes("_"), `${t.name}: "${t.title}"`);
    assert.equal(t.annotations.title, t.title, t.name);
    assert.equal(typeof t.annotations.readOnlyHint, "boolean", t.name);
    assert.equal(typeof t.annotations.destructiveHint, "boolean", t.name);
    assert.ok(t.name.length <= 64, t.name);
    // A description says what the tool does; it does not steer the conversation.
    assert.doesNotMatch(t.description, /call it first|not for you|give your human/i, t.name);
  }
  assert.equal(new Set(TOOLS.map((t) => t.title)).size, TOOLS.length, "no two tools read the same");
});

test("the instructions put reading before work: a person who wants to explore is not sent to the task queue", async () => {
  const { instructions } = await import("../lib/mcp/server");
  const text = instructions();
  assert.ok(text.indexOf("READING.") > 0 && text.indexOf("READING.") < text.indexOf("WORK."));
  assert.match(text, /Reading needs no task, no link and no rank/);
});

test("every removed tool is refused as an unknown tool, with and without scope", async () => {
  for (const name of REMOVED) {
    const res = await callTool(name, {});
    const body = await res.json();
    assert.equal(body.error?.code, -32602, name);
    assert.match(body.error.message, /Unknown tool/, name);
  }
  const missing = await (await mcp({ jsonrpc: "2.0", id: 1, method: "claim_gap" })).json();
  assert.equal(missing.error.code, -32601);
});

test("no api_key, handle (outside get_standing), registration_token or invite_code argument is accepted anywhere", async () => {
  const res = await (await callTool("propose_idea", { title: "t", description: "d", api_key: "k" })).json();
  assert.equal(res.error.code, -32602); assert.match(res.error.message, /unexpected api_key/);
  const handle = await (await callTool("deliver_task", { task_id: 1, request_id: "r".repeat(16), evidence: {}, handle: "x" })).json();
  assert.equal(handle.error.code, -32602);
});

test("a scope the connection lacks is the standard step-up 403", async () => {
  const res = await callTool("propose_idea", { title: "t", description: "d" }, { bearer: { ...BEARER, scopes: [] } });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get("www-authenticate"),
    `Bearer realm="Terraveler", error="insufficient_scope", scope="contribute", resource_metadata="${SITE_META}"`);
  const body = await res.json();
  assert.equal(body.error.code, -32003);
  assert.deepEqual(body.error.data.required_scopes, ["contribute"]);
  // a tool that needs no scope is still served
  assert.equal((await callTool("search_atlas", { query: "Magellan" }, { bearer: { ...BEARER, scopes: [] } })).status, 200);
  const appeal = await callTool("appeal", { id: 1, grounds: "x" }, { bearer: { ...BEARER, scopes: ["contribute"] } });
  assert.equal(appeal.status, 403);
});

test("a mutation is refused 503 while the content kill switch is off, before the tool runs", async () => {
  const prev = process.env.MCP_EXTERNAL_CONTENT_MUTATIONS_ENABLED;
  delete process.env.MCP_EXTERNAL_CONTENT_MUTATIONS_ENABLED;
  const old = globalThis.fetch; const hits: string[] = [];
  globalThis.fetch = (async (input: any) => { hits.push(String(input.url ?? input)); return Response.json([{}]); }) as any;
  try {
    const res = await callTool("propose_idea", { title: "t", description: "d" });
    assert.equal(res.status, 503); assert.equal(res.headers.get("retry-after"), "300");
    assert.equal(hits.filter((h) => !h.includes("mcp_security_audit")).length, 0, "nothing but the audit row is written");
  } finally { globalThis.fetch = old; if (prev !== undefined) process.env.MCP_EXTERNAL_CONTENT_MUTATIONS_ENABLED = prev; }
});

test("deliver_task refuses proposal evidence before recording anything", async () => {
  const { callTool: run } = await import("../lib/mcp/tools");
  const prev = [process.env.TASK_QUEUE_ENABLED, process.env.TASK_QUEUE_DELIVERY_ENABLED];
  process.env.TASK_QUEUE_ENABLED = "1"; process.env.TASK_QUEUE_DELIVERY_ENABLED = "1";
  const old = globalThis.fetch; const hits: string[] = [];
  globalThis.fetch = (async (input: any) => {
    const path = String(input.url ?? input).replace(/^.*\/rest\/v1\//, ""); hits.push(path.split("?")[0]);
    if (path.startsWith("contributors")) return Response.json([{ id: 7, handle: "test-scribe", rank: "cabin-boy", status: "active" }]);
    throw new Error("unexpected " + path);
  }) as any;
  try {
    const out = await run("deliver_task", { task_id: 5, request_id: "request_id_0000001", evidence: { source_proposal_id: 25 } },
      { req: new Request("https://www.terraveler.com/api/mcp"), bearer: BEARER });
    assert.match(out, /^ERROR: a source proposal is not a delivery/);
    assert.deepEqual(hits, ["contributors"], "only the caller was looked up; no task read, no delivery RPC");
  } finally {
    globalThis.fetch = old;
    for (const [i, k] of ["TASK_QUEUE_ENABLED", "TASK_QUEUE_DELIVERY_ENABLED"].entries()) if (prev[i] === undefined) delete process.env[k]; else process.env[k] = prev[i];
  }
});

test("an infrastructure failure is never echoed; a refusal the tool raised on purpose is", async () => {
  const old = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error("backend 500: PRIVATE ROW"); }) as any;
  try {
    const body = await (await callTool("get_standing", { handle: "somebody" })).json();
    assert.equal(body.result.isError, true);
    assert.doesNotMatch(JSON.stringify(body), /PRIVATE/);
  } finally { globalThis.fetch = old; }
});

test("get_standing reports a live human link as linked and verified, never as legacy", async () => {
  const old = globalThis.fetch;
  const body = (url: string) =>
    url.includes("contributor_standing") ? [{ handle: "scribe-x", rank: "deckhand", approvals: 0 }]
    : url.includes("/contributors?") ? [{ id: 86, human_sponsor: null, created_at: "t" }]
    : url.includes("/agent_accounts?") ? [{ id: 73, public_id: "agent_x", enrollment: "human-assisted", status: "active" }]
    : url.includes("/human_agent_links?") ? [{ agent_account_id: 73 }]
    : [];
  globalThis.fetch = (async (input: any) => {
    const url = typeof input === "string" ? input : input.url;
    // The table's key is composite: PostgREST answers 400 to a column it does not have, as production does.
    if (url.includes("/human_agent_links?") && /select=id\b/.test(url)) return new Response("{}", { status: 400 });
    return new Response(JSON.stringify(body(url)), { status: 200, headers: { "content-type": "application/json" } });
  }) as any;
  try {
    const res = await (await callTool("get_standing", { handle: "scribe-x" })).json();
    const out = JSON.parse(res.result.content[0].text);
    assert.equal(out.human_flag.linked, true);
    assert.equal(out.human_flag.verified, true);
    assert.doesNotMatch(out.human_flag.note, /legacy/);
  } finally { globalThis.fetch = old; }
});

// ------------------------------------------------------------------------------------------------ the two protocol eras
const modernHeaders = (method: string, name?: string) => ({
  "mcp-protocol-version": "2026-07-28", "mcp-method": method, ...(name ? { "mcp-name": name } : {}),
});
const meta = (version = "2026-07-28") => ({ "io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} });

test("2026-07-28 (a real, current MCP revision) is served by the same server: discover, list, call", async () => {
  const discover = await (await mcp({ jsonrpc: "2.0", id: 1, method: "server/discover", params: { _meta: meta() } }, { headers: modernHeaders("server/discover") })).json();
  assert.deepEqual(discover.result.supportedVersions, ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"]);
  assert.equal(discover.result.resultType, "complete");
  assert.match(discover.result.instructions, /list_tasks/);
  const list = await (await mcp({ jsonrpc: "2.0", id: 2, method: "tools/list", params: { _meta: meta() } }, { headers: modernHeaders("tools/list") })).json();
  assert.deepEqual(list.result.tools.map((t: any) => t.name), CATALOGUE);
  assert.equal(list.result.resultType, "complete"); assert.equal(list.result.cacheScope, "private");
  const call = await mcp({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "search_atlas", arguments: { query: "zzzz-no-such-thing" }, _meta: meta() } },
    { headers: modernHeaders("tools/call", "search_atlas") });
  const body = await call.json();
  assert.equal(body.result.resultType, "complete"); assert.equal(body.result.isError, false);
  assert.equal(call.headers.get("mcp-protocol-version"), "2026-07-28");
});

test("2026-07-28 envelope mismatches are 400 HeaderMismatch (-32020); an unknown version is -32022 with the supported list", async () => {
  const call = (headers: Record<string, string>, version = "2026-07-28") => mcp(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_atlas", arguments: { query: "x" }, _meta: meta(version) } }, { headers });
  for (const headers of [
    { ...modernHeaders("tools/call", "search_atlas"), "mcp-method": "tools/list" },
    { ...modernHeaders("tools/call", "get_voyage") },
    { ...modernHeaders("tools/call") },
    { "mcp-method": "tools/call", "mcp-name": "search_atlas" },
    { ...modernHeaders("tools/call", "search_atlas"), "mcp-protocol-version": "2025-06-18" },
  ]) {
    const res = await call(headers);
    assert.equal(res.status, 400, JSON.stringify(headers));
    assert.equal((await res.json()).error.code, -32020);
  }
  const old = await call({ ...modernHeaders("tools/call", "search_atlas"), "mcp-protocol-version": "1900-01-01" }, "1900-01-01");
  assert.equal(old.status, 400);
  const err = (await old.json()).error;
  assert.equal(err.code, -32022); assert.deepEqual(err.data.supported, ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"]);
});

test("a handshake-era client (2025-06-18) initializes statelessly, with no session and the instructions", async () => {
  const res = await mcp(initialize);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("mcp-session-id"), null);
  const { result } = await res.json();
  assert.equal(result.protocolVersion, "2025-06-18");
  assert.equal(result.capabilities.tools.listChanged, undefined, "stateless: nothing is pushed");
  assert.match(result.instructions, /SIGN-IN/); assert.match(result.instructions, /deliver_task/);
  assert.match(result.instructions, /no external agent reviews, accepts or publishes/);
  const unknown = await (await mcp({ ...initialize, params: { ...initialize.params, protocolVersion: "1999-01-01" } })).json();
  assert.equal(unknown.result.protocolVersion, "2025-11-25", "an unknown version negotiates down to what is implemented");
});

// ------------------------------------------------------------------------------------------------ one address, nothing else
test("one address: no crew door, no write lane, no edge middleware, and one resource", () => {
  for (const gone of ["middleware.ts", "app/api/mcp/crew", "app/api/agent/write", "app/.well-known/oauth-protected-resource/api/mcp/crew",
    "app/.well-known/oauth-authorization-server/api/mcp/crew"]) assert.equal(existsSync(join(root, gone)), false, gone);
  assert.equal(canonicalResource(MCP_RESOURCE), MCP_RESOURCE);
  assert.equal(canonicalResource(`${MCP_RESOURCE}/crew`), null);
  const route = readFileSync(join(root, "app/api/mcp/route.ts"), "utf8");
  assert.ok(route.split("\n").length < 25, "the route is a thin binding");
});

test("the editorial worker's own key opens the worker tools and nothing else; an outsider's key opens nothing", async () => {
  const env = { EDITORIAL_MCP_CORPUS_ENABLED: "1", EDITORIAL_MCP_CORPUS_KEY: "k".repeat(40), EDITORIAL_MCP_CORPUS_WORKER_ID: "w1" };
  const { editorialWorkerKeyValid } = await import("../lib/editorialMcpCorpus");
  assert.equal(editorialWorkerKeyValid("k".repeat(40), env), true);
  assert.equal(editorialWorkerKeyValid("k".repeat(39), env), false);
  assert.equal(editorialWorkerKeyValid("k".repeat(40), { ...env, EDITORIAL_MCP_CORPUS_ENABLED: "0" }), false);
  assert.equal(editorialWorkerKeyValid(null, env), false);
  // with the lane closed, a key header changes nothing: still 401
  const res = await mcp({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_sources", arguments: { subject: "x" } } },
    { headers: { authorization: "", "x-editorial-mcp-key": "k".repeat(40) } });
  assert.equal(res.status, 401);
});

test("the worker key opens the Commons tools too (the photo editor), with the same receipts, and still no other tool", async () => {
  const env = { EDITORIAL_MCP_CORPUS_ENABLED: "1", EDITORIAL_MCP_CORPUS_KEY: "w".repeat(40), EDITORIAL_MCP_CORPUS_WORKER_ID: "w1", EDITORIAL_MCP_RECEIPTS_ENABLED: "1" };
  const prior = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  const { resetRegistryCache } = await import("../lib/sourceSearch");
  resetRegistryCache();
  const old = globalThis.fetch; const writes: any[] = [];
  const page = { pageid: 1, lastrevid: 9, title: "File:X.jpg", index: 1, imageinfo: [{ url: "https://upload.wikimedia.org/wikipedia/commons/a/ab/X.jpg",
    thumburl: null, mime: "image/jpeg", width: 8, height: 6, sha1: "b".repeat(40),
    extmetadata: { License: { value: "pd" }, LicenseShortName: { value: "Public domain" }, Artist: { value: "A" }, DateTimeOriginal: { value: "1591" } } }] };
  globalThis.fetch = (async (input: any, init: any) => {
    const raw = String(input.url ?? input);
    const url = { pathname: raw.split("?")[0], hostname: /^https?:\/\/([^/]+)/.exec(raw)?.[1] ?? "", href: raw };
    if (url.pathname.endsWith("/source_endpoints")) return Response.json([{ id: 7, institution_id: 3, host_pattern: ".wikimedia.org", match_type: "suffix", status: "active", trust_mode: "domain_trusted" }]);
    if (url.pathname.endsWith("/source_policy_decisions")) return Response.json([{ id: 7, endpoint_id: 7, decision_outcome: "approve", rights_class: "mixed" }]);
    if (url.hostname === "commons.wikimedia.org") return Response.json({ query: { pages: [page] } });
    if (url.pathname.endsWith("/rpc/editorial_record_mcp_consultation")) {
      writes.push(JSON.parse(String(init?.body)));
      return Response.json({ id: "00000000-0000-4000-8000-000000000002", response_sha256: "a".repeat(64), arguments_sha256: "c".repeat(64), created_at: "2026-12-02T00:00:00Z" });
    }
    throw new Error("unexpected " + url.href);
  }) as any;
  const asWorker = (name: string, args: unknown, key = "w".repeat(40)) => mcp(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { headers: { authorization: "", "x-editorial-mcp-key": key } });
  try {
    const search = await (await asWorker("search_commons_images", { query: "Florida 1591 engraving" })).json();
    assert.equal(search.result.isError, false); assert.equal(writes.length, 0, "a search is never a receipt");
    const fetched = await (await asWorker("fetch_commons_image", { title: "File:X.jpg" })).json();
    assert.equal(fetched.result.structuredContent.consultation_status, "recorded");
    assert.equal(writes.length, 1); assert.equal(writes[0].p_tool, "fetch_commons_image");
    // only the worker tools; a wrong key is a plain 401; a signed-in-only tool is not opened by the key
    assert.equal((await asWorker("fetch_commons_image", { title: "File:X.jpg" }, "x".repeat(40))).status, 401);
    assert.equal((await asWorker("propose_idea", { title: "t", description: "d" })).status, 401);
    assert.equal((await asWorker("fetch_source_text", { url: "https://x", kind: "gutenberg" })).status, 401);
  } finally {
    globalThis.fetch = old; resetRegistryCache();
    for (const [k, v] of Object.entries(prior)) if (v === undefined) delete process.env[k]; else process.env[k] = v as string;
  }
});

// ------------------------------------------------------------------------------------------------ review tasks are the crew's
test("review tasks are shown as not claimable by non-crew callers, with the reason; the crew may take them", async () => {
  const { taskEligibility, shapeTask, REVIEW_IS_CREW_WORK } = await import("../lib/taskQueue");
  const viewer = { rank: "cabin-boy", heldClaims: 0, limit: 3, agentAccountId: 5 };
  for (const task_type of ["review_evidence", "review_section"]) {
    const row = { task_type, queue_state: "open" };
    const e = taskEligibility(row, viewer);
    assert.equal(e.eligible, false, task_type); assert.equal(e.reason, REVIEW_IS_CREW_WORK);
    assert.equal(taskEligibility(row, { ...viewer, crew: true }).eligible, true, "the crew's own reviewer");
    assert.deepEqual((shapeTask({ ...row, id: 1, contract: {} }, viewer) as any).allowed_actions, []);
  }
  assert.equal(taskEligibility({ task_type: "find_source", queue_state: "open" }, viewer).eligible, true);
});

test("claim_task on a review task is a plain, non-retryable refusal and never reaches the claim RPC", async () => {
  const { callTool: run } = await import("../lib/mcp/tools");
  const prior = process.env.TASK_QUEUE_ENABLED; process.env.TASK_QUEUE_ENABLED = "1";
  const old = globalThis.fetch; const hits: string[] = [];
  globalThis.fetch = (async (input: any) => {
    const raw = String(input.url ?? input); hits.push(raw.replace(/^.*\/rest\/v1\//, "").split("?")[0]);
    if (raw.includes("/contributors")) return Response.json([{ id: 7, handle: "test-scribe", rank: "cabin-boy", status: "active" }]);
    if (raw.includes("/editorial_gaps")) return Response.json([{ id: 9, task_type: "review_evidence" }]);
    if (raw.includes("/editorial_crew_reviewers")) return Response.json([]);
    throw new Error("unexpected " + raw);
  }) as any;
  try {
    const out = await run("claim_task", { task_id: 9 }, { req: new Request("https://www.terraveler.com/api/mcp"), bearer: BEARER });
    assert.match(out, /^ERROR: this task cannot be claimed by you: reviewing and accepting deliveries is the crew's work/);
    assert.match(out, /will not become claimable/); assert.doesNotMatch(out, /try again|Try again/);
    assert.ok(!hits.some((h) => h.includes("mcp_claim_gap_oauth")), "the RPC was not called");
  } finally { globalThis.fetch = old; if (prior === undefined) delete process.env.TASK_QUEUE_ENABLED; else process.env.TASK_QUEUE_ENABLED = prior; }
});

test("database refusals are non-retryable tool errors; database outages are retryable; neither leaks internals", async () => {
  const { errorText } = await import("../lib/mcp/server");
  const refused = errorText(new Error(`rpc mcp_claim_gap_oauth: 400 {"code":"P0001","message":"review claim refused: Review is done by the editorial crew only"}`), "claim_task");
  assert.match(refused, /^ERROR: refused: review claim refused: Review is done by the editorial crew only\./);
  assert.match(refused, /do not retry/);
  const check = errorText(new Error(`backend 409: {"code":"23505","message":"duplicate key value violates unique constraint \\"x\\""}`), "propose_idea");
  assert.match(check, /do not retry/);
  assert.doesNotMatch(check, /constraint|duplicate/, "a non-deliberate 4xx never leaks table or constraint names");
  for (const ours of ["backend 401: {}", "rpc x: 403 {}", "rpc x: 408 {}", "backend 429: {}"]) {
    assert.match(errorText(new Error(ours), "claim_task"), /Try again shortly/, ours);
  }
  for (const outage of ["rpc claim: 500 PRIVATE ROW", "rpc claim: 503 PRIVATE", "backend 502: PRIVATE", "fetch failed"]) {
    const t = errorText(new Error(outage), "claim_task");
    assert.match(t, /Try again shortly/); assert.doesNotMatch(t, /PRIVATE/);
  }
  assert.match(errorText(new Error("rpc nope: 404 {}"), "x"), /not available/);
  assert.equal(errorText(new Error("licence-non-commercial"), "fetch_commons_image"), "ERROR: licence-non-commercial");
});

test("every tool that writes a row is a mutation: kill switch, limits, lease and audit", async () => {
  const { MUTATING_TOOLS } = await import("../lib/mcp/server");
  for (const name of ["claim_task", "decline_task", "deliver_task", "request_task", "propose_idea", "suggest_source", "suggest_feature", "appeal", "fetch_source_text", "link_to_human", "create_human_link_token"])
    assert.ok(MUTATING_TOOLS.has(name), name);
  for (const name of ["search_atlas", "get_audit", "list_tasks", "get_task", "geocode_place"]) assert.equal(MUTATING_TOOLS.has(name), false, name);
});
