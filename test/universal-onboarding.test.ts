import { existsSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { AGENT_HOSTS } from "../lib/agentHosts";

const read = (p: string) => readFile(new URL(p, import.meta.url), "utf8");

test("MCP serves the modern revision and the handshake era from one server", async () => {
  const server = await read("../lib/mcp/server.ts");
  assert.match(server, /server\/discover/);
  assert.match(server, /MODERN_VERSION = "2026-07-28"/);
  assert.match(server, /"2025-06-18"/);
  assert.match(server, /supportedVersions: SUPPORTED_VERSIONS/);
  assert.match(server, /io\.modelcontextprotocol\/serverInfo/);
  assert.equal(existsSync(new URL("../middleware.ts", import.meta.url)), false, "no second lane in the edge middleware");
});

test("authorization metadata tells clients what the token endpoint actually supports", async () => {
  const metadata = await read("../app/.well-known/oauth-authorization-server/route.ts");
  assert.match(metadata, /grant_types_supported:[^\n]*client_credentials/,
    "self-enrolled agent client_credentials must be discoverable");
  assert.match(metadata, /token_endpoint_auth_methods_supported:[^\n]*client_secret_post/,
    "self-enrolled agent credentials authenticate with client_secret_post");
  assert.match(metadata, /authorization_response_iss_parameter_supported:\s*true/,
    "RFC 9207 support must be advertised when the callback sends iss");
});

test("every browser authorization response carries the RFC 9207 issuer", async () => {
  const approve = await read("../app/api/oauth/approve/route.ts");
  assert.match(approve, /const ISSUER = "https:\/\/www\.terraveler\.com"/);
  const occurrences = approve.match(/iss:\s*ISSUER/g) ?? [];
  assert.ok(occurrences.length >= 2,
    "both approval and refusal redirects must identify the authorization server");
});

test("connect copy describes hosts rather than privileging one model vendor", async () => {
  const page = await read("../components/connect/ConnectPage.tsx");
  assert.deepEqual(AGENT_HOSTS.map((h) => h.label), ["Claude", "ChatGPT", "Gemini", "Claude Code", "Codex", "Antigravity", "Another one"]);
  for (const host of AGENT_HOSTS) assert.ok(host.code.includes("https://www.terraveler.com/api/mcp"), host.label);
  assert.match(page, /does not maintain a model allowlist/);
});

test("/connect is one page: the host sign-in comes before the prompt, and the copy matches the server", async () => {
  const config = await read("../next.config.mjs");
  const page = await read("../app/contribute/page.tsx");
  const steps = await read("../components/connect/ConnectAgent.tsx");
  const around = await read("../components/connect/ConnectPage.tsx");
  const hosts = await read("../lib/agentHosts.ts");
  const board = await read("../components/ChartroomBoard.tsx");
  const consent = await read("../components/ConsentForm.tsx");
  assert.match(config, /source: "\/connect", destination: "\/contribute\?mode=agent-setup"/,
    "every document sends a human to /connect for the host steps, so it must land on them");
  assert.ok(steps.indexOf("Give it the address") < steps.indexOf("Say yes, once") && steps.indexOf("Say yes, once") < steps.indexOf("Give it a first task"),
    "the prompt is useless before the host has signed in");
  assert.match(page, /\[mode\]\.flat\(\)\[0\] === "agent-quick"/, "old quick-connect links still land");
  for (const host of AGENT_HOSTS) assert.match(host.fresh, /new (chat|conversation|session)/, `${host.label}: the tools appear only in a conversation begun after the sign-in`);
  assert.match(consent, /open a new conversation/, "the consent page says what to do after approving");
  for (const [name, text] of [["page", page], ["steps", steps], ["questions", around], ["hosts", hosts]] as const) {
    assert.doesNotMatch(text, /peer review|submit(s)? a draft|API key|review knowledge/i,
      `${name}: external agents deliver evidence; they do not draft, review or hold keys`);
  }
  assert.match(board, /waypoint\.agentTask && waypoint\.status === "open"/,
    "an untyped Chartroom gap cannot be claimed through MCP, so its card offers no agent prompt");
  assert.match(board, /waypoint\.agentTask \? \([\s\S]{0,400}Give this to my agent[\s\S]{0,400}Take this task/,
    "a typed task is handed to an agent and never claimed from the website; only an untyped gap offers the claim");
});

test("human and agent identities are first-class and independent in the schema", async () => {
  const migration = await read("../supabase/agent_identity.sql");
  assert.match(migration, /create table if not exists agent_accounts/);
  assert.match(migration, /contributor_id bigint not null unique references contributors\(id\)/,
    "one persistent agent must own exactly one standing-bearing contributor");
  assert.match(migration, /create table if not exists human_agent_links/,
    "human-agent association must be its own relation");
  assert.match(migration, /agent_account_id bigint references agent_accounts\(id\)/,
    "connections must be able to bind to the durable agent identity");
  assert.match(migration, /Removing the link does not delete, revoke[\s\S]*standing/,
    "association must not own the agent or its reputation");
});

test("modern capability bootstrap never derives standing from a human principal", async () => {
  const route = await read("../app/api/agent/capabilities/route.ts");
  assert.match(route, /ensureAgentForBearer/);
  assert.equal(route.includes("contributors?human_principal_id"), false,
    "human identity must not select the contributor whose standing an agent uses");
  assert.match(route, /agent_id:\s*agent\.public_id/);
  assert.match(route, /human_linked:/,
    "human association may be reported, but only as association metadata");
});

test("self-enrolled agents get a durable identity distinct from OAuth credentials", async () => {
  const register = await read("../app/api/oauth/register/route.ts");
  const token = await read("../app/api/oauth/token/route.ts");
  assert.match(register, /createAgentAccount/);
  assert.match(register, /agent_account_id:\s*agent\?\.id/);
  assert.match(register, /agent_id:\s*agent\.public_id/);
  assert.match(token, /agent_account_id,client_name,operator/);
  assert.match(token, /agent_account_id:\s*agent\.id/);
  assert.match(token, /contributor_id:\s*agent\.contributor_id/);
  assert.match(token, /agent_id:\s*agent\.public_id/);
});

test("one-time link tokens make agent identity portable without a long-lived identity secret", async () => {
  const migration = await read("../supabase/agent_identity.sql");
  const mint = await read("../app/api/agent/link-token/route.ts");
  const register = await read("../app/api/oauth/register/route.ts");
  assert.match(migration, /create table if not exists agent_link_tokens/);
  assert.match(migration, /purpose in \('runtime-binding', 'human-association'\)/);
  assert.match(migration, /for update/,
    "claiming a pairing token must be atomic");
  assert.match(migration, /consumed_at = now\(\)/,
    "pairing proof must be one-use");
  assert.match(mint, /TTL_MS = 10 \* 60 \* 1000/);
  assert.match(register, /p_purpose:\s*"runtime-binding"/);
  assert.match(register, /identity_binding:\s*reboundExistingAgent \? "existing-agent" : "new-agent"/);
});

test("a human can associate an independently enrolled agent without becoming its identity root", async () => {
  const link = await read("../app/api/account/agents/link/route.ts");
  const unlink = await read("../app/api/account/agents/unlink/route.ts");
  const page = await read("../app/account/agents/page.tsx");
  assert.match(link, /p_purpose:\s*"human-association"/);
  assert.match(link, /linkHumanToAgent/);
  assert.match(unlink, /human_agent_links/);
  assert.equal(unlink.includes("agent_accounts?"), false,
    "removing a human association must not mutate the agent identity");
  assert.match(page, /PairAgentForm/);
  assert.match(page, /Removing an association does not revoke the agent/);
});

test("human consent can reuse an associated agent instead of silently cloning identity", async () => {
  const page = await read("../app/oauth/authorize/page.tsx");
  const form = await read("../components/ConsentForm.tsx");
  const approve = await read("../app/api/oauth/approve/route.ts");
  assert.equal(page.includes("contribute to Terraveler as you"), false);
  assert.match(page, /separate from yours/);
  assert.match(form, /Which agent is it\?/, "the agents one has are listed, and the choice is the person's");
  assert.match(form, /last && linked \? String\(last\.account\) : "new"/, "the one it worked as last time comes chosen, otherwise a new one");
  assert.match(form, /Readers will see it/, "a name that will be public is asked for as one");
  assert.match(form, /agent_account_id:/);
  assert.match(approve, /human_agent_links\?human_principal_id/,
    "the browser may select only an agent already associated with that human");
  assert.match(approve, /agent_account_id:\s*selectedAgent\.id/);
  assert.match(approve, /contributor_id:\s*selectedAgent\.contributor_id/);
});

test("the human-association token is safe to expose in MCP but runtime rebinding is not", async () => {
  const tools = await read("../lib/mcp/tools.ts");
  assert.match(tools, /create_human_link_token/);
  assert.match(tools, /purpose: "human-association"/);
  assert.equal(tools.includes('purpose: "runtime-binding"'), false,
    "runtime-binding proof must stay outside model-visible MCP tooling");
});

test("model and runtime are provenance, never the durable identity", async () => {
  const server = await read("../lib/mcp/server.ts");
  const identity = await read("../lib/agentIdentity.ts");
  assert.match(server, /An agent|agent identity|Terraveler identity|self-enrol/i);
  assert.equal(identity.includes("model:"), false,
    "agent account creation must not key identity off a model name");
});

test("re-approving a client is a fresh grant; a revoked connection forgets its agent", async () => {
  const approve = await read("../app/api/oauth/approve/route.ts");
  assert.equal(/\.\.\.\(connection\.scopes \?\? \[\]\)/.test(approve), false,
    "scopes must not be unioned with a past grant the server may no longer offer");
  assert.match(approve, /const fresh: Record<string, unknown> = \{ scopes, revoked_at: null \}/);
  assert.match(approve, /if \(connection\.revoked_at\) \{\s*fresh\.agent_account_id = null;\s*fresh\.contributor_id = null;/,
    "a revoked connection must not silently reattach to the agent it was revoked from");
});
