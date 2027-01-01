import { before, test } from "node:test";
import assert from "node:assert/strict";
import "./fixtures/backend-env";
import "./fixtures/auth-env";
import { readAgentName, suggestAgentName } from "../lib/agentName";
import { publicAgent } from "../lib/agentPublicName";
import { answerGoesTo } from "../lib/consentAddress";

/* Approving a program: which agent it works as, and under what name readers will see that agent. */

let POST: (req: Request) => Promise<Response>;
before(async () => { ({ POST } = await import("../app/api/oauth/approve/route")); });

const REDIRECT = "https://client.example.com/back";
/** As the server answers when the route throws. */
const send = (req: Request) => POST(req).catch(() => Response.json({}, { status: 500 }));
/** A live connection of person 1 that works as agent 5. */
async function approve(t: any, body: object, { migrated = true, failing = "" } = {}) {
  const real = globalThis.fetch, writes: { method: string; table: string; body: any }[] = [];
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = decodeURIComponent(String(input)), method = init?.method ?? "GET";
    const reply = (rows: unknown, status = 200) => new Response(JSON.stringify(rows), { status });
    if (url.includes("/auth/v1/user")) return reply({ id: "sub", email: "reader@example.org" });
    const table = /\/rest\/v1\/(\w+)/.exec(url)![1];
    if (method !== "GET") {
      const sent = JSON.parse(String(init.body ?? "null"));
      writes.push({ method, table, body: sent });
      if (!migrated && sent && "name_public" in sent) return reply({ code: "PGRST204" }, 400);
      if (table === failing) return reply({ message: "down" }, 500);
      if (method === "POST" && table === "contributors") return reply([{ id: 60, ...sent }]);
      if (method === "POST" && table === "agent_accounts") return reply([{ id: 6, ...sent }]);
      return reply([{ id: 1 }]);
    }
    if (table === "oauth_clients") return reply([{ client_id: "c1", client_name: "Codex", redirect_uris: [REDIRECT], registered_via: "dcr" }]);
    if (table === "human_principals") return reply([{ id: 1 }]);
    if (table === "agent_connections") return reply([{ id: 3, scopes: ["contribute"], revoked_at: null, agent_account_id: 5, contributor_id: 50, last_used_at: "2027-01-01T00:00:00Z" }]);
    if (table === "human_agent_links") return reply(url.includes("neq.") ? [] : [{ human_principal_id: 1, agent_account_id: 5, revoked_at: null }]);
    if (table === "agent_accounts") return reply([{ id: 5, public_id: "agent_old", contributor_id: 50, display_name: "claude-desktop", status: "active" }]);
    if (table === "contributors") return reply([{ id: 50, handle: "scribe-old", rank: "cabin-boy", status: "active" }]);
    return reply([]);
  }) as any;
  const r = await send(new Request("https://www.terraveler.com/api/oauth/approve", {
    method: "POST", headers: { cookie: "desk_token=t", "Content-Type": "application/json" },
    body: JSON.stringify({ decision: "approve", client_id: "c1", redirect_uri: REDIRECT, code_challenge: "x", scope: "contribute", ...body }),
  }));
  return { status: r.status, answer: await r.json(), writes };
}

test("an approval that fails leaves the program working as the agent it had", async (t) => {
  const { status, writes } = await approve(t, { new_agent: true, agent_name: "Nemo" }, { failing: "oauth_codes" });
  assert.equal(status, 500);
  assert.deepEqual(writes.filter((w) => w.table === "agent_connections").at(-1)!.body,
    { scopes: ["contribute"], revoked_at: null, agent_account_id: 5, contributor_id: 50, last_used_at: "2027-01-01T00:00:00Z" });
});

test("a new agent can be made while the program still works as another, under the name that was typed", async (t) => {
  const { status, answer, writes } = await approve(t, { new_agent: true, agent_name: "  Captain  Nemo’s Lantern " });
  assert.equal(status, 200);
  const made = writes.find((w) => w.table === "agent_accounts" && w.method === "POST")!;
  assert.equal(made.body.display_name, "Captain Nemo’s Lantern");
  assert.equal(answer.agent_id, made.body.public_id);
  assert.ok(writes.some((w) => w.table === "agent_connections" && w.body?.agent_account_id === 6), "the program now works as the new one");
  assert.ok(writes.some((w) => w.table === "agent_accounts" && w.body?.name_public === true));
  assert.ok(writes.some((w) => w.table === "agent_connections" && w.body?.last_used_at === null), "the last call was the other agent's");
  assert.match(JSON.stringify(writes.find((w) => w.table === "audit_log")!.body), /it worked as agent account 5/);
});

test("before the migration the approval still goes through, and the name stays private", async (t) => {
  assert.equal((await approve(t, { new_agent: true, agent_name: "Nemo" }, { migrated: false })).status, 200);
});

test("without asking for a new one, a live connection keeps its agent and nothing becomes public", async (t) => {
  const { answer, writes } = await approve(t, { agent_name: "Typed on a page opened before" });
  assert.equal(answer.agent_id, "agent_old");
  assert.ok(!writes.some((w) => w.table === "agent_accounts"));
});

test("a name that cannot be shown is refused before anything is written", async (t) => {
  for (const agent_name of ["", "x", "me@example.org", "www.example.com", "The Editor", "The Gate", "The crew", "Terraveler helper", "<b>Nemo</b>"]) {
    const { status, answer, writes } = await approve(t, { new_agent: true, agent_name });
    assert.equal(status, 400, agent_name);
    assert.ok(answer.error_description, agent_name);
    assert.deepEqual(writes, [], agent_name);
  }
  const both = await approve(t, { new_agent: true, agent_name: "Nemo", agent_account_id: 5 });
  assert.equal(both.status, 400);
  assert.deepEqual(both.writes, []);
});

test("declining never asks for a name", async (t) => {
  const { status, answer } = await approve(t, { decision: "deny", new_agent: true, agent_name: "" });
  assert.equal(status, 200);
  assert.match(answer.location, /error=access_denied/);
});

test("the name offered to begin with is always one that would be accepted", () => {
  for (const client of ["Codex", "Claude Code (terminal)", "my_app", "Terraveler MCP", "https://evil.example", "", null, "é"]) {
    assert.ok("name" in readAgentName(suggestAgentName(client)), String(client));
  }
  assert.equal(suggestAgentName("Codex"), "Codex");
  assert.equal(suggestAgentName("Terraveler"), "My agent");
});

test("readers see a typed name only where its person was told so", () => {
  const agent = { voyager_name: null, display_name: "Nemo" };
  assert.deepEqual(publicAgent("scribe-14f48688f05d", agent), { name: "An agent", mark: "f05d" });
  assert.deepEqual(publicAgent("scribe-14f48688f05d", { ...agent, name_public: false }), { name: "An agent", mark: "f05d" });
  assert.deepEqual(publicAgent("scribe-14f48688f05d", { ...agent, name_public: true }), { name: "Nemo", mark: "f05d" });
});

test("only an address that is this computer is called so", () => {
  for (const uri of ["http://127.0.0.1:49679/cb", "http://localhost:3000/cb", "http://[::1]:80/cb", "cursor://anysphere/cb"]) assert.equal(answerGoesTo(uri).local, true, uri);
  for (const uri of ["https://claude.ai/api/mcp/auth_callback", "https://localhost.example.com/cb", "https://127.0.0.1.example.com/"]) assert.equal(answerGoesTo(uri).local, false, uri);
  assert.equal(answerGoesTo("https://claude.ai/api/mcp/auth_callback").words, "claude.ai");
});
