import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BEARER, callTool, mcp } from "./helpers/mcp";
import { follow, nextAsk, taken } from "../components/chatScene/follow";
import { SCENE_TOOL, SCENE_URI } from "../lib/mcp/chatScene";
import { aboutTask, isOver, momentOf, type OwnDeed, type OwnTrail } from "../lib/ownCrew";
import { taskOf, trailOf } from "../lib/ownCrewFeed";

/* The scene inside a chat (MCP Apps): when it is shown, what it may load, who is
 * told what, and how often it asks. */

process.env.POSTGREST_URL = "https://data.example.com";
process.env.POSTGREST_SERVICE_KEY = "svc";

const ROOT = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const rpc = async (method: string, params: object = {}, opts: Parameters<typeof mcp>[1] = {}) =>
  (await mcp({ jsonrpc: "2.0", id: 1, method, params }, opts)).json();

const T = Date.parse("2026-12-24T17:00:00Z");
const at = (minutes: number) => new Date(T + minutes * 60_000).toISOString();

/* ------------------------------------------------------------ when it shows */

test("the scene stands under the claim and under nothing else, and its own tool is hidden from the agent", async () => {
  const { result } = await rpc("tools/list");
  const ui = Object.fromEntries(result.tools.filter((t: any) => t._meta.ui).map((t: any) => [t.name, t._meta.ui]));
  assert.deepEqual(ui, { claim_task: { resourceUri: SCENE_URI }, [SCENE_TOOL]: { visibility: ["app"] } });
  const own = result.tools.find((t: any) => t.name === SCENE_TOOL);
  assert.equal(own.annotations.readOnlyHint, true);
  assert.match(read("components/chatScene/follow.ts"), new RegExp(`SCENE_TOOL = "${SCENE_TOOL}"`), "the card asks for the tool by the name it has");
});

test("the card is a resource, and it may load from this site and Wikimedia only, and call nobody", async () => {
  const hello = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
  assert.deepEqual(hello.result.capabilities, { tools: {}, resources: {} });
  const { resources } = (await rpc("resources/list")).result;
  assert.deepEqual(resources.map((r: any) => r.uri), [SCENE_URI]);
  assert.deepEqual((await rpc("resources/templates/list")).result.resourceTemplates, []);

  const [page] = (await rpc("resources/read", { uri: SCENE_URI })).result.contents;
  assert.equal(page.mimeType, "text/html;profile=mcp-app");
  const { connectDomains, resourceDomains } = page._meta.ui.csp;
  assert.deepEqual(connectDomains, []);
  for (const [, url] of page.text.matchAll(/(?:src|href)="([^"]+)"/g))
    assert.ok(resourceDomains.includes(new URL(url).origin), url);
  assert.ok(!/agent_|principal|token|@/.test(page.text), "the page is the same for everybody");
  assert.equal(JSON.parse(/id="atlas">(.*?)<\/script>/s.exec(page.text)![1]).realms.length, 3);
  assert.match(read("next.config.mjs"), /source: "\/chat-scene\/:path\*"[\s\S]{0,120}Access-Control-Allow-Origin/, "a chat's sandbox is another origin");
});

test("an unknown resource is refused, and 2026-07-28 names the resource in a header", async () => {
  assert.equal((await rpc("resources/read", { uri: "ui://terraveler/other.html" })).error.code, -32602);
  assert.equal((await rpc("resources/read")).error.code, -32602);
  const _meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} };
  const headers = (name: string) => ({ "mcp-protocol-version": "2026-07-28", "mcp-method": "resources/read", "mcp-name": name });
  const good = await rpc("resources/read", { uri: SCENE_URI, _meta }, { headers: headers(SCENE_URI) });
  assert.equal(good.result.resultType, "complete");
  assert.equal((await rpc("resources/read", { uri: SCENE_URI, _meta }, { headers: headers("ui://else") })).error.code, -32020);
});

test("a resource needs a signed-in agent like everything else", async () => {
  for (const method of ["resources/list", "resources/read"])
    assert.equal((await mcp({ jsonrpc: "2.0", id: 1, method, params: { uri: SCENE_URI } }, { bearer: null })).status, 401);
});

test("MCP_CHAT_SCENE=0 takes all of it away, and the claim stays", () => {
  const out = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    const { TOOLS } = await import("./lib/mcp/catalogue.ts");
    const { RESOURCES, readResource, SCENE_URI } = await import("./lib/mcp/chatScene.ts");
    console.log(JSON.stringify({ ui: TOOLS.filter((t) => t._meta?.ui).length, scene: TOOLS.some((t) => t.name === "${SCENE_TOOL}"),
      claim: TOOLS.some((t) => t.name === "claim_task"), resources: RESOURCES.length, page: readResource(SCENE_URI) }));`],
  { cwd: ROOT, env: { ...process.env, MCP_CHAT_SCENE: "0", TSX_TSCONFIG_PATH: "test/tsconfig.json" }, encoding: "utf8" });
  assert.deepEqual(JSON.parse(out), { ui: 0, scene: false, claim: true, resources: 0, page: null });
});

/* ------------------------------------------------------------- who is told */

/** The database as one linked person's agent finds it: task 87 taken long ago, task 90 since. */
function world(asked: string[], linked = true) {
  return (async (input: any, init?: any) => {
    const url = decodeURIComponent(String(input.url ?? input)), path = url.split("/rest/v1/")[1], table = path.split("?")[0];
    asked.push(`${init?.method ?? "GET"} ${path}`);
    return Response.json(rowsOf(table, path, linked));
  }) as typeof fetch;
}
function rowsOf(table: string, path: string, linked: boolean): object[] {
  if (table === "oauth_tokens") return [{ scopes: ["contribute"], expires_at: new Date(Date.now() + 1e6).toISOString(), revoked_at: null, connection_id: 9, resource: null }];
  if (table === "agent_connections") return path.includes("client_id")
    ? [{ id: 9, client_id: "c", revoked_at: null, human_principal_id: 1, agent_account_id: 5, contributor_id: 50, contributors: { handle: "scout" } }]
    : [{ contributor_id: 50, last_used_at: at(1) }];
  if (table === "human_agent_links") return linked && path.includes("human_principal_id=eq.1&") && path.includes("revoked_at=is.null") ? [{ agent_account_id: 5, created_at: at(-60) }] : [];
  if (table === "agent_accounts") return [{ id: 5, public_id: "agent_test_5", display_name: "Scout", contributor_id: 50, status: "active" }];
  if (table === "contributors") return [{ id: 50, handle: "scout", status: "active" }];
  if (path.includes("action=eq.claim-gap")) return [
    ...(path.includes("gap #87 ") ? [{ id: 1, findings: [["INFO", 0, "gap #87 'An image' claimed by scout"]], created_at: at(0) }] : []),
    ...(path.includes("gap #") ? [] : [{ id: 2, findings: [["INFO", 0, "gap #90 'An image' claimed by scout"]], created_at: at(500) }]),
  ];
  if (table === "editorial_task_deliveries") return [{ id: 11, gap_id: 87, created_at: at(10), check_passed: true, check_result: {}, mcp_consultation_ids: [] }];
  if (path.includes("claimed_by_contributor_id")) return path.includes("id=eq.87") ? [] : [{ id: 90, claimed_at: at(500), claim_expires_at: at(900) }];
  if (table === "editorial_gaps") return [87, 90].map((id) => ({ id, task_type: "find_image", origin: "published-gap", queue_state: "in_review", context_voyage: "cartier-1534", context_waypoint_seq: 5 }));
  return [];
}
function online(t: any, linked = true): string[] {
  const asked: string[] = [], original = globalThis.fetch;
  globalThis.fetch = world(asked, linked);
  t.after(() => { globalThis.fetch = original; });
  return asked;
}
const sceneOf = async (task: unknown, bearer: object) =>
  (await (await callTool(SCENE_TOOL, { task_id: task }, { bearer: { ...BEARER, ...bearer } })).json()).result;

test("the person who answers for the agent is told about this task and no other, however long ago it was", async (t) => {
  const asked = online(t);
  const { structuredContent: told } = await sceneOf(87, { human_principal_id: 1 });
  assert.equal(told.agent, "agent_test_5");
  assert.deepEqual(told.lines.map((l: any) => l.id.split(":")[0]).slice(0, 1), ["claim"]);
  assert.ok(told.lines.every((l: any) => !/90/.test(l.record)), "nothing of the later task");
  assert.equal(told.moment.last.task.id, 87);
  assert.equal(told.moment.holding, null);
  assert.ok(asked.every((a) => a.startsWith("GET ")), "it only reads");
});

test("nobody else is told anything: no person, another person, or one whose link was taken back", async (t) => {
  const asked = online(t);
  assert.deepEqual((await sceneOf(87, { human_principal_id: null })).structuredContent, { agent: null });
  assert.equal(asked.length, 0);
  assert.deepEqual((await sceneOf(87, { human_principal_id: 2 })).structuredContent, { agent: null });
  assert.deepEqual((await sceneOf(87, { human_principal_id: 1, agent_id: "agent_other" })).structuredContent, { agent: null });
  globalThis.fetch = world(asked, false);
  assert.deepEqual((await sceneOf(87, { human_principal_id: 1 })).structuredContent, { agent: null });
  assert.ok(!asked.some((a) => /audit_log|editorial_|agent_searches/.test(a)), "the record is not even opened");
  assert.equal((await sceneOf("x", { human_principal_id: 1 })).isError, true);
});

test("the person watching is not the agent working: only the agent's own calls mark it as busy", async (t) => {
  const asked = online(t);
  const { handleMcpPost } = await import("../lib/mcp/server");
  const marks = async (method: string, params: object) => {
    asked.length = 0;
    await handleMcpPost(new Request("https://www.terraveler.com/api/mcp", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer t" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }));
    await new Promise((r) => setTimeout(r, 5));
    return asked.some((a) => a.startsWith("PATCH agent_connections"));
  };
  assert.equal(await marks("tools/call", { name: SCENE_TOOL, arguments: { task_id: 87 } }), false);
  assert.equal(await marks("resources/read", { uri: SCENE_URI }), false);
  assert.equal(await marks("tools/list", {}), true);
});

test("a task is looked for by its number, past the latest eight", async () => {
  const asked: string[] = [];
  const agent = { id: "agent_test_5", name: "Scout", contributor: 50, human: 1, handle: "scout", linkedAt: at(-60), calledAt: at(1) };
  const trail = await trailOf(async (_, path) => { const p = decodeURIComponent(path); asked.push(p); return rowsOf(p.split("?")[0], p, true); }, agent, 87);
  assert.deepEqual(trail.deeds.filter((d) => d.what === "claimed").map((d) => "task" in d && d.task.id).sort(), [87, 90]);
  assert.ok(asked.some((p) => p.startsWith("editorial_task_deliveries") && p.includes("gap_id=eq.87")));
});

/* ---------------------------------------------------- what belongs to a task */

const one = taskOf({ id: 87, origin: "published-gap", task_type: "find_image", context_voyage: "cartier-1534", context_waypoint_seq: 5 });
const two = taskOf({ id: 90, origin: "published-gap", task_type: "find_image", context_voyage: "cartier-1534", context_waypoint_seq: 1 });
const search = (id: string, minutes: number): OwnDeed => ({ what: "searched", id, at: at(minutes), among: "pictures", words: id, found: 1, libraries: [] }) as OwnDeed;
const trail = (deeds: OwnDeed[], change: Partial<OwnTrail> = {}): OwnTrail => ({ linkedAt: null, calledAt: at(1), holding: null, deeds, ...change }) as OwnTrail;
const about = (deeds: OwnDeed[]) => aboutTask(trail(deeds), 87).deeds.map((d) => d.id);

test("a search belongs to the task in the agent's hands", () => {
  const claim = (id: string, task: typeof one, m: number): OwnDeed => ({ what: "claimed", id, at: at(m), task });
  const hand = (id: string, m: number, passed: boolean): OwnDeed => ({ what: "delivered", id, at: at(m), task: one, delivery: 1, passed, finding: null, picture: null }) as OwnDeed;
  const back = { what: "returned", id: "back", at: at(12), task: one, delivery: 1, reason: null } as unknown as OwnDeed;
  assert.deepEqual(about([search("before", 0), claim("c1", one, 1), search("mine", 2), claim("c2", two, 3), search("theirs", 4)]), ["c1", "mine"]);
  assert.deepEqual(about([claim("c1", one, 1), hand("failed", 2, false), search("again", 3), hand("good", 4, true), search("idle", 5)]), ["c1", "failed", "again", "good"]);
  assert.deepEqual(about([claim("c1", one, 1), hand("good", 4, true), search("idle", 5), back, search("better", 13)]), ["c1", "good", "back", "better"]);
  const held = { task: two, since: at(1), until: null, returned: false };
  assert.equal(aboutTask(trail([], { holding: held }), 87).holding, null);
  assert.equal(aboutTask(trail([], { holding: { ...held, task: one } }), 87).holding?.task.id, 87);
});

test("a task is over when nothing more can come of it, and not before", () => {
  const ends = (...deeds: object[]) => isOver(momentOf(trail(deeds.map((d, i) => ({ id: String(i), at: at(i), task: one, delivery: 1, submission: 1, picture: null, byHand: false, ...d })) as unknown as OwnDeed[])), T + 3_600_000);
  const delivered = { what: "delivered", passed: true, finding: null };
  assert.equal(ends(delivered), false);
  assert.equal(ends(delivered, { what: "accepted" }), false, "the atlas is still to come");
  assert.equal(ends(delivered, { what: "accepted" }, { what: "published" }), true);
});

/* ------------------------------------------------------------ how it asks */

test("the card asks often while things happen, then less, and in the end no more", () => {
  const minute = 60_000;
  assert.deepEqual([0, 9 * minute, 11 * minute, 61 * minute, 181 * minute].map(nextAsk), [5_000, 5_000, 20_000, minute, null]);
});

test("only a claim that took a task opens the scene", () => {
  const claimed = { structuredContent: { claimed: { id: 87 }, watch_url: "https://www.terraveler.com/wayfarers?agent=a" } };
  assert.deepEqual(taken({ task_id: 87 }, claimed), { task: 87, watch: "https://www.terraveler.com/wayfarers?agent=a" });
  assert.deepEqual(taken({ task_id: "87" }, { structuredContent: { claimed: {} } }), { task: 87, watch: null });
  assert.equal(taken({ task_id: 87 }, { isError: true }), null);
  assert.equal(taken({ task_id: 87 }, { ...claimed, isError: true }), null);
  assert.equal(taken({ task_id: 87 }, { structuredContent: { claimed: null } }), null);
  assert.equal(taken({}, {}), null);
});

test("following stops when the task is over, keeps the last answer through a silence, and rests while hidden", async (t) => {
  const before = (globalThis as any).document;
  const page = Object.assign(new EventTarget(), { hidden: false });
  (globalThis as any).document = page;
  t.after(() => { (globalThis as any).document = before; });
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: T });
  const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
  const pass = async (ms: number) => { t.mock.timers.tick(ms); await settle(); };

  const open = { agent: "a", moment: { calledAt: at(0), holding: { task: one, since: at(0), until: null, returned: false }, last: null }, lines: [] };
  const done = { ...open, moment: { calledAt: at(0), holding: null, last: { task: one, is: "published", since: at(0) } } };
  let answer: any = open, calls = 0;
  const told: [unknown, boolean][] = [];
  const chat = { callTool: async () => { calls++; if (!answer) throw new Error("no answer"); return { structuredContent: answer }; } } as any;
  const stop = follow(chat, 87, (known, stale) => told.push([known, stale]));
  await settle();
  assert.deepEqual([calls, told.length], [1, 1]);
  await pass(5_000);
  assert.equal(calls, 2);
  page.hidden = true;
  await pass(60_000);
  assert.equal(calls, 2, "nobody is looking");
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  await settle();
  assert.equal(calls, 3, "and somebody is again");
  answer = null;
  await pass(5_000); await pass(10_000); await pass(20_000);
  assert.deepEqual(told.at(-1), [open, true], "the last answer stays, and is said to be old");
  answer = done;
  await pass(60_000);
  assert.deepEqual(told.at(-1), [done, false]);
  const last = calls;
  await pass(600_000);
  assert.equal(calls, last, "the task is over");
  stop();
});
