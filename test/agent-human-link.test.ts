import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import "./fixtures/backend-env";

process.env.MCP_SECURITY_PEPPER = process.env.MCP_SECURITY_PEPPER || "p".repeat(40);

import { linkUrlFor, mintAgentLink, sayToHuman, type LinkDeps } from "../lib/agentHumanLink";
import { normalizeUserCode, userCodeHash } from "../lib/oauthDevice";

const read = (p: string) => readFile(new URL(p, import.meta.url), "utf8");
const AGENT = { id: 42, public_id: "agent_ibn", voyager_name: "ibn-battuta", status: "active", contributor_status: "active" };

function deps(over: Partial<LinkDeps> & { rows?: any[] } = {}): LinkDeps & { rows: any[] } {
  const rows: any[] = over.rows ?? [];
  return {
    enabled: () => true, linked: async () => false, admit: async () => ({ allowed: true }),
    insert: async (row) => { rows.push(row); }, now: () => Date.parse("2026-12-09T12:00:00Z"), ...over, rows,
  };
}

test("link_to_human mints ONE link for the calling agent: a short code bound to its account, ten minutes, a sentence to relay", async () => {
  const d = deps();
  const a: any = await mintAgentLink(d, AGENT, "tv_kimi");
  assert.equal(a.ok, true);
  assert.match(a.link_url, /^https:\/\/www\.terraveler\.com\/link\?code=[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
  assert.equal(a.expires_at, "2026-12-09T12:10:00.000Z");
  assert.equal(a.say_to_human,
    `Open this link, sign in and press Approve to link me to your Terraveler account: ${a.link_url} (valid 10 minutes). ` +
    "Linking lets my accepted work count for your standing; it gives me no access to your account.");
  assert.equal(d.rows.length, 1);
  const row = d.rows[0];
  assert.equal(row.kind, "agent-link");
  assert.equal(row.agent_account_id, 42, "bound to the caller's own account");
  assert.equal(row.client_id, "tv_kimi");
  assert.deepEqual(row.scopes, []);
  assert.equal(row.user_code_hash, userCodeHash(normalizeUserCode(a.user_code)!), "only the keyed hash is stored");
  assert.equal(JSON.stringify(row).includes(a.user_code.replace("-", "")), false, "the code itself is never stored");
  assert.match(row.device_code_hash, /^[0-9a-f]{64}$/);
});

test("already linked, inactive, switched off or over the limit: nothing is minted", async () => {
  const linked = deps({ linked: async () => true });
  assert.deepEqual(await mintAgentLink(linked, AGENT, "c"), { ok: true, already_linked: true, agent_id: "agent_ibn",
    note: "You are already linked to a human; nothing to do. Your rank is that human's." });
  assert.equal(linked.rows.length, 0);
  const off = deps({ enabled: () => false });
  assert.equal(((await mintAgentLink(off, AGENT, "c")) as any).error, "not_enabled");
  const suspended = deps();
  assert.equal(((await mintAgentLink(suspended, { ...AGENT, status: "suspended" }, "c")) as any).error, "agent_inactive");
  const limited = deps({ admit: async () => ({ allowed: false, retryAfter: 600 }) });
  const r: any = await mintAgentLink(limited, AGENT, "c");
  assert.equal(r.error, "rate_limited"); assert.match(r.message, /10 minute/);
  for (const d of [off, suspended, limited]) assert.equal(d.rows.length, 0);
});

test("a user-code collision retries; any other insert failure is not swallowed", async () => {
  let n = 0;
  const flaky = deps({ insert: async () => { if (n++ === 0) throw new Error("409 23505 duplicate key user_code_hash"); } });
  assert.equal(((await mintAgentLink(flaky, AGENT, "c")) as any).ok, true);
  const broken = deps({ insert: async () => { throw new Error("relation oauth_device_grants does not exist"); } });
  await assert.rejects(mintAgentLink(broken, AGENT, "c"), /does not exist/);
});

test("say_to_human and the link are the same everywhere", () => {
  assert.equal(linkUrlFor("BCDFGHJK"), "https://www.terraveler.com/link?code=BCDF-GHJK");
  assert.match(sayToHuman("https://x/y", 10), /^Open this link, sign in and press Approve .*https:\/\/x\/y \(valid 10 minutes\)\./);
});

test("the human sees who is asking first: callsign, then client", async () => {
  const { askingLine } = await import("../lib/oauthDeviceHuman");
  assert.equal(askingLine({ voyager_name: "ibn-battuta" }, "Kimi"), "ibn-battuta (Kimi) asks to be linked to your account.");
  assert.equal(askingLine({ voyager_name: "ibn-battuta" }, null), "ibn-battuta asks to be linked to your account.");
  assert.equal(askingLine(null, "Kimi"), "Kimi asks to be linked to your account.");
  assert.equal(askingLine({ voyager_name: null, display_name: null, handle: "scribe-a1c8841fb7ee" }, "Kimi"),
    "scribe-a1c8841fb7ee (Kimi) asks to be linked to your account.");
});

test("wiring: both tool names answer with the one-step link; a link code links only its own agent and never a connection", async () => {
  const tools = await read("../lib/mcp/tools.ts");
  assert.match(tools, /case "link_to_human":\s*case "create_human_link_token":/);
  assert.match(tools, /mintAgentLink\(/);
  assert.match(tools, /ensureAgentForBearer\(bearer\)/, "the agent comes from the caller's own bearer");
  const catalogue = await read("../lib/mcp/catalogue.ts");
  assert.match(catalogue, /name: "link_to_human"/);
  assert.match(catalogue, /Old name of link_to_human/);
  const decision = await read("../app/api/oauth/device/decision/route.ts");
  const branch = decision.slice(decision.indexOf('grant.kind === "agent-link"'), decision.indexOf("try {\n      const { client }"));
  assert.match(branch, /grant\.agent_account_id/);
  assert.match(branch, /completeLink\(grant\.id, principal\.id\)/);
  assert.match(branch, /linkHumanToAgent\(principal\.id, agent\.id, \{ reactivate: true \}\)/);
  assert.match(branch, /agent-link-granted/);
  assert.doesNotMatch(branch, /agent_connections|issueTokens|connectHumanToDeviceClient/);
  assert.ok(branch.indexOf("completeLink") < branch.indexOf("linkHumanToAgent"), "single use is claimed before linking");
  const lookup = await read("../app/api/oauth/device/lookup/route.ts");
  assert.match(lookup, /describeGrant\(grant\)/);
  assert.match(lookup, /asking: askingLine/);
  const form = await read("../components/LinkForm.tsx");
  assert.match(form, /Linking lets its accepted work count for your standing; it gives the agent no access to your account\./);
  assert.match(form, /Confirmation code/);
  const pair = await read("../components/PairAgentForm.tsx");
  assert.match(pair, /\/link\?code=/, "the account fallback accepts the same code and sends the human to see who asks");
});

test("MCP instructions and skill.md say: if a human is talking to you, link first, in one step", async () => {
  const server = await read("../lib/mcp/server.ts");
  assert.match(server, /link first, in one step: call link_to_human/);
  const skill = await read("../public/skill.md");
  assert.match(skill, /If a human is talking to you, link first, in one step\./);
  assert.match(skill, /`link_to_human`/);
});

test("review fixes: schema reload, enrollment kill switch, honest link state, editor revocation honoured and logged", async () => {
  const sql = await read("../supabase/oauth_device.sql");
  assert.match(sql, /notify pgrst, 'reload schema';\s*$/);
  const tools = await read("../lib/mcp/tools.ts");
  const branch = tools.slice(tools.indexOf('case "link_to_human":'), tools.indexOf('case "get_standing"'));
  assert.match(branch, /if \(!externalAgentEnrollmentEnabled\(\)\)/);
  assert.match(branch, /humanLinked\(bearer, false\)/, "minting never trusts a failed read as 'linked'");
  assert.doesNotMatch(tools, /human_principal_id != null\) return true/, "link state is the unrevoked link row only");
  const decision = await read("../app/api/oauth/device/decision/route.ts");
  assert.match(decision, /externalAgentEnrollmentEnabled\(\)/);
  assert.match(decision, /outcome === "editor-revoked"/);
  assert.match(decision, /agent-link-refused-editor-revoked/);
  assert.match(decision, /"agent-link-denied"/);
  const identity = await read("../lib/agentIdentity.ts");
  assert.match(identity, /return "editor-revoked";/);
});
