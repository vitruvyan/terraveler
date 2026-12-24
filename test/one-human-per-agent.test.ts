import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

process.env.POSTGREST_URL = "https://mock-postgrest.example.com";
process.env.POSTGREST_SERVICE_KEY = "mock-key";

const read = (p: string) => readFile(new URL(p, import.meta.url), "utf8");
const realFetch = globalThis.fetch;
type Call = { method: string; url: string; body?: any };

function world(opts: { own?: { revoked_at: string | null } | null; other?: boolean | (() => boolean); insertFails?: string }) {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: any, init: any) => {
    const url = typeof input === "string" ? input : input.url;
    const method = init?.method ?? "GET";
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (method === "GET" && url.includes("human_agent_links?") && url.includes("human_principal_id=neq."))
      return Response.json((typeof opts.other === "function" ? opts.other() : opts.other) ? [{ human_principal_id: 2 }] : []);
    if (method === "GET" && url.includes("human_agent_links?")) return Response.json(opts.own ? [{ human_principal_id: 1, ...opts.own }] : []);
    if (method === "POST" && url.includes("human_agent_links") && opts.insertFails)
      return new Response(opts.insertFails, { status: 409 });
    return Response.json([]);
  }) as any;
  return calls;
}
const writes = (calls: Call[]) => calls.filter((c) => c.method !== "GET" && c.url.includes("human_agent_links"));

test("one human per agent: a second human is refused, nothing is written", async (t) => {
  t.after(() => { globalThis.fetch = realFetch; });
  const { linkHumanToAgent, OTHER_HUMAN_MESSAGE } = await import("../lib/agentIdentity");
  assert.equal(OTHER_HUMAN_MESSAGE, "This agent is already linked to another account.");
  const fresh = world({ own: null, other: true });
  assert.equal(await linkHumanToAgent(1, 65, { reactivate: true }), "other-human");
  assert.deepEqual(writes(fresh), []);
  const revival = world({ own: { revoked_at: "2026-12-01T00:00:00Z" }, other: true });
  assert.equal(await linkHumanToAgent(1, 65, { reactivate: true }), "other-human", "a revoked link cannot come back over another human");
  assert.deepEqual(writes(revival), []);
});

test("one human per agent: the same human re-approving stays idempotent; a free agent links", async (t) => {
  t.after(() => { globalThis.fetch = realFetch; });
  const { linkHumanToAgent } = await import("../lib/agentIdentity");
  const same = world({ own: { revoked_at: null }, other: false });
  assert.equal(await linkHumanToAgent(1, 65, { reactivate: true }), "unchanged");
  assert.deepEqual(writes(same), []);
  const free = world({ own: null, other: false });
  assert.equal(await linkHumanToAgent(1, 65, { reactivate: true }), "linked");
  assert.equal(writes(free).length, 1);
});

test("one human per agent: losing the race to the unique index is a refusal, not a crash", async (t) => {
  t.after(() => { globalThis.fetch = realFetch; });
  const { linkHumanToAgent } = await import("../lib/agentIdentity");
  let first = 0;
  world({ own: null, other: () => ++first > 1, insertFails: '{"code":"23505","message":"duplicate key value violates unique constraint \\"human_agent_links_one_human_idx\\""}' });
  assert.equal(await linkHumanToAgent(1, 65, { reactivate: true }), "other-human");
  // The same human racing itself hits the PRIMARY KEY, also 23505: that is not another human.
  world({ own: null, other: false, insertFails: '{"code":"23505","message":"duplicate key value violates unique constraint \\"human_agent_links_pkey\\""}' });
  assert.equal(await linkHumanToAgent(1, 65, { reactivate: true }), "unchanged");
  // Another human wins between the pre-check and the insert: re-read after the conflict says so.
  let reads = 0;
  world({ own: null, other: () => ++reads > 1, insertFails: '{"code":"23505","message":"duplicate key"}' });
  assert.equal(await linkHumanToAgent(1, 65, { reactivate: true }), "other-human");
  world({ own: null, other: false, insertFails: '{"code":"23503","message":"foreign key"}' });
  await assert.rejects(linkHumanToAgent(1, 65, { reactivate: true }));
});

test("every path that links refuses another human with the same words and an audit row", async () => {
  const decision = await read("../app/api/oauth/device/decision/route.ts");
  const agentLink = decision.slice(decision.indexOf('grant.kind === "agent-link"'), decision.indexOf("try {\n      const { client }"));
  assert.match(agentLink, /linkedToOtherHuman\(agent\.id, principal\.id\)/, "re-checked at approval time");
  assert.ok(agentLink.indexOf("linkedToOtherHuman") < agentLink.indexOf("completeLink(grant.id, principal.id);\n"));
  assert.match(agentLink, /outcome === "other-human"/, "and after, for the race");
  assert.doesNotMatch(agentLink.slice(agentLink.indexOf("const linkedId")), /putBack\(\)/,
    "a code is never put back once completion was attempted: never approvable twice");
  assert.match(decision, /code === "other_human"[\s\S]{0,400}status: "denied"/, "device flow: the code is ended, not put back");
  assert.match(decision, /link-refused-other-human/);
  const human = await read("../lib/oauthDeviceHuman.ts");
  assert.match(human, /outcome === "other-human"/);
  assert.ok(human.indexOf("linkedToOtherHuman(agent.id, principalId)") < human.indexOf('sb("PATCH", `agent_connections'),
    "device flow checks before reviving a connection");
  const paste = await read("../app/api/account/agents/link/route.ts");
  assert.match(paste, /outcome === "other-human"/); assert.match(paste, /OTHER_HUMAN_MESSAGE/); assert.match(paste, /link-refused-other-human/);
  const approve = await read("../app/api/oauth/approve/route.ts");
  assert.match(approve, /linkedToOtherHuman\(agent\.id, principal\.id\)/); assert.match(approve, /OTHER_HUMAN_MESSAGE/);
  assert.ok(approve.indexOf("linkedToOtherHuman(boundAgentId, principal.id)") < approve.indexOf('sb("PATCH", `agent_connections'),
    "browser approval checks before touching the connection");
  assert.match(approve, /link-refused-other-human/);
  const tools = await read("../lib/mcp/tools.ts");
  assert.match(tools, /linked: async \(\) => humanLinked\(bearer, false\)/, "link_to_human mints nothing for a linked agent");
});

test("device flow: a link an editor ended is refused before any connection is written", async (t) => {
  t.after(() => { globalThis.fetch = realFetch; });
  const { connectHumanToDeviceClient } = await import("../lib/oauthDeviceHuman");
  const client = { client_id: "c1", client_name: "x", client_secret_hash: "h", agent_account_id: 65 };
  const run = async (endedByEditor: boolean) => {
    const calls: Call[] = [];
    globalThis.fetch = (async (input: any, init: any) => {
      const url = typeof input === "string" ? input : input.url, method = init?.method ?? "GET";
      calls.push({ method, url });
      if (method !== "GET") return Response.json([{ id: 9 }]);
      if (url.includes("/agent_accounts?")) return Response.json([{ id: 65, public_id: "agent_x", status: "active", contributor_id: 7, contributors: { status: "active" } }]);
      if (url.includes("/contributors?")) return Response.json([{ id: 7, status: "active" }]);
      if (url.includes("/agent_connections?")) return Response.json([{ id: 9, revoked_at: "2026-12-01T00:00:00Z", agent_account_id: 65, contributor_id: 7 }]);
      if (url.includes("human_principal_id=neq.")) return Response.json([]);
      if (url.includes("/human_agent_links?")) return Response.json([{ human_principal_id: 1, revoked_at: "2026-12-01T00:00:00Z" }]);
      if (url.includes("/audit_log?")) return Response.json(endedByEditor ? [{ id: 1 }] : []);
      return Response.json([]);
    }) as any;
    const result = await connectHumanToDeviceClient(1, client, ["contribute"]).then((r) => r, (e) => e);
    return { result, writes: calls.filter((c) => c.method !== "GET") };
  };
  const refused = await run(true);
  assert.equal(refused.result.code, "editor_revoked");
  assert.deepEqual(refused.writes, [], "the revoked connection stays revoked");
  const own = await run(false);
  assert.equal(own.result.connectionId, 9, "a link the human ended themselves can come back");
  const decision = await read("../app/api/oauth/device/decision/route.ts");
  assert.match(decision, /code === "editor_revoked"[\s\S]{0,300}status: "denied"/, "the code is ended, not put back");
});
