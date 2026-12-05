import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (p: string) => readFile(new URL(p, import.meta.url), "utf8");

test("an unattended agent can self-enrol with client_credentials and no human sponsor", async () => {
  const register = await read("../app/api/oauth/register/route.ts");
  const token = await read("../app/api/oauth/token/route.ts");
  assert.match(register, /wantsCC[\s\S]*client_credentials/,
    "registration must recognise grant_types: [\"client_credentials\"]");
  assert.match(register, /!uris\.length && !wantsCC/,
    "client_credentials registration must not require redirect_uris");
  assert.match(register, /createAgentAccount\(\{[\s\S]*enrollment:\s*"self"/,
    "self-enrolling agents get enrollment: 'self', not a human-assisted one");
  assert.equal(register.includes("human_sponsor"), false,
    "the OAuth registration route must never touch the legacy sponsor field");
  assert.match(token, /grant_type === "client_credentials"/);
  assert.equal(token.includes("human_sponsor"), false,
    "the token endpoint must never touch the legacy sponsor field either");
});

test("agent identity survives the credential that authenticates it", async () => {
  const identity = await read("../lib/agentIdentity.ts");
  const register = await read("../app/api/oauth/register/route.ts");
  assert.match(identity, /publicId = \(\) => `agent_/, "agent_id has its own namespace");
  assert.match(register, /client_id = `tv_/, "client_id has a distinct namespace from agent_id");
  assert.match(register, /agent_id:\s*agent\.public_id/);
  assert.match(register, /client_secret,?\s*$/m,
    "the response separates the durable agent_id from the rotatable client_secret");
});

test("createAgentAccount never fabricates a human_sponsor for an autonomous agent", async () => {
  const identity = await read("../lib/agentIdentity.ts");
  assert.match(identity, /human_sponsor:\s*null/,
    "every agent-created contributor row must record a real absence, not a declaration");
  assert.equal(/autonomous — no human/.test(identity), false,
    "agentIdentity.ts must not synthesize a sponsor string standing in for 'no sponsor'");
});
