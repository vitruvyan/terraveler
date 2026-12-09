import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  DEVICE_GRANT, USER_CODE_ALPHABET, USER_CODE_LENGTH, authenticateDeviceClient, deviceCodeHash, deviceVerificationUris,
  exchangeDeviceCode, formatUserCode, generateUserCode, normalizeUserCode, userCodeHash,
  type DeviceClient, type ExchangeDeps, type PollRow,
} from "../lib/oauthDevice";
import { sha256 } from "../lib/oauth";

const read = (p: string) => readFile(new URL(p, import.meta.url), "utf8");

test("user codes are 8 unambiguous characters, shown XXXX-XXXX", () => {
  assert.doesNotMatch(USER_CODE_ALPHABET, /[AEIOU01-9]/, "no vowels, no digits");
  assert.equal(new Set(USER_CODE_ALPHABET).size, USER_CODE_ALPHABET.length);
  for (let i = 0; i < 200; i++) {
    const c = generateUserCode();
    assert.equal(c.length, USER_CODE_LENGTH);
    for (const ch of c) assert.ok(USER_CODE_ALPHABET.includes(ch));
    assert.match(formatUserCode(c), /^[A-Z]{4}-[A-Z]{4}$/);
  }
  assert.notEqual(generateUserCode(), generateUserCode(), "codes are random");
});

test("user code input is case-, hyphen- and space-insensitive, and strict otherwise", () => {
  for (const given of ["bcdf-ghjk", "BCDFGHJK", " bcdf ghjk ", "BcDf-GhJk", "bcdf--ghjk"])
    assert.equal(normalizeUserCode(given), "BCDFGHJK", given);
  for (const bad of ["", null, undefined, "BCDF-GHJ", "BCDF-GHJKL", "ABCD-EFGH", "BCDF-GHJ1", "BCDF/GHJK", "bcdf_ghjk"])
    assert.equal(normalizeUserCode(bad), null, String(bad));
});

test("only hashes are stored, and the two hash spaces never collide", () => {
  const raw = "BCDFGHJK";
  assert.notEqual(userCodeHash(raw), raw);
  assert.match(userCodeHash(raw), /^[0-9a-f]{64}$/);
  assert.notEqual(userCodeHash(raw), deviceCodeHash(raw), "a user code is not a device code");
  assert.notEqual(userCodeHash(raw), sha256(raw), "domain-separated from the bare hash");
});

test("verification URIs are the public /link page, with the formatted code prefilled", () => {
  assert.deepEqual(deviceVerificationUris("BCDFGHJK"), {
    verification_uri: "https://www.terraveler.com/link",
    verification_uri_complete: "https://www.terraveler.com/link?code=BCDF-GHJK",
  });
});

const secretClient: DeviceClient = {
  client_id: "tv_c", client_name: "my runtime", client_secret_hash: sha256("s3cret"), agent_account_id: 7,
};
const publicClient: DeviceClient = { client_id: "tv_p", client_name: "pub", client_secret_hash: null, agent_account_id: null };

function deps(rows: Array<PollRow | null>, issued: Array<[number, string[]]> = []): ExchangeDeps & { polls: Array<[string, string]> } {
  const polls: Array<[string, string]> = [];
  const q = [...rows];
  return {
    polls,
    loadClient: async (id) => (id === secretClient.client_id ? secretClient : id === publicClient.client_id ? publicClient : null),
    poll: async (h, c) => { polls.push([h, c]); return q.shift() ?? null; },
    issue: async (conn, scopes) => { issued.push([conn, scopes]); return { access_token: "A", refresh_token: "R", expires_in: 3600 }; },
  };
}
const row = (outcome: PollRow["outcome"], extra: Partial<PollRow> = {}): PollRow =>
  ({ outcome, connection_id: null, scopes: null, interval_s: 5, ...extra });
const ask = { device_code: "dc", client_id: "tv_c", client_secret: "s3cret" };

test("confidential clients must authenticate; public ones are identified by client_id", async () => {
  const load = deps([]).loadClient;
  assert.equal((await authenticateDeviceClient(load, undefined, undefined)).ok, false);
  assert.deepEqual(await authenticateDeviceClient(load, "nope", undefined), {
    ok: false, status: 401, error: "invalid_client", description: "unknown client" });
  assert.equal((await authenticateDeviceClient(load, "tv_c", undefined)).ok, false);
  assert.equal((await authenticateDeviceClient(load, "tv_c", "wrong")).ok, false);
  assert.equal((await authenticateDeviceClient(load, "tv_c", "s3cret")).ok, true);
  assert.equal((await authenticateDeviceClient(load, "tv_p", undefined)).ok, true);
});

test("the token grant maps each state to its RFC 8628 3.5 answer", async () => {
  const cases: Array<[PollRow["outcome"], number, string]> = [
    ["pending", 400, "authorization_pending"], ["slow_down", 400, "slow_down"], ["denied", 400, "access_denied"],
    ["expired", 400, "expired_token"], ["invalid", 400, "invalid_grant"],
  ];
  for (const [outcome, status, error] of cases) {
    const r = await exchangeDeviceCode(deps([row(outcome)]), ask);
    assert.equal(r.status, status, outcome);
    assert.equal(r.body.error, error, outcome);
  }
  assert.equal((await exchangeDeviceCode(deps([null]), ask)).body.error, "invalid_grant", "no row at all");
});

test("slow_down tells the client its new interval", async () => {
  const r = await exchangeDeviceCode(deps([row("slow_down", { interval_s: 10 })]), ask);
  assert.equal(r.body.interval, 10);
});

test("success issues tokens through issueTokens on the approved connection, with its scopes", async () => {
  const issued: Array<[number, string[]]> = [];
  const d = deps([row("granted", { connection_id: 42, scopes: ["contribute", "appeal"] })], issued);
  const r = await exchangeDeviceCode(d, ask);
  assert.equal(r.status, 200);
  assert.deepEqual(issued, [[42, ["contribute", "appeal"]]]);
  assert.equal(r.body.access_token, "A");
  assert.equal(r.body.refresh_token, "R");
  assert.equal(r.body.token_type, "Bearer");
  assert.equal(r.body.scope, "contribute appeal");
  // only the hash of the device_code reaches the database, bound to the authenticated client
  assert.deepEqual(d.polls, [[deviceCodeHash("dc"), "tv_c"]]);
});

test("single use: the database hands the approval to one poll, every later poll is invalid_grant", async () => {
  const issued: Array<[number, string[]]> = [];
  const d = deps([row("granted", { connection_id: 1, scopes: ["contribute"] }), row("invalid"), row("invalid")], issued);
  assert.equal((await exchangeDeviceCode(d, ask)).status, 200);
  assert.equal((await exchangeDeviceCode(d, ask)).body.error, "invalid_grant");
  assert.equal((await exchangeDeviceCode(d, ask)).body.error, "invalid_grant");
  assert.equal(issued.length, 1, "tokens were issued once");
});

test("a bad secret, a missing code or an unknown client never reaches the database poll", async () => {
  const d = deps([row("granted", { connection_id: 1, scopes: ["contribute"] })]);
  assert.equal((await exchangeDeviceCode(d, { ...ask, client_secret: "x" })).status, 401);
  assert.equal((await exchangeDeviceCode(d, { client_id: "tv_c", client_secret: "s3cret" })).body.error, "invalid_request");
  assert.equal((await exchangeDeviceCode(d, { ...ask, client_id: "ghost" })).status, 401);
  assert.equal(d.polls.length, 0);
});

test("a grant that arrives without a connection is never turned into tokens", async () => {
  const issued: Array<[number, string[]]> = [];
  const r = await exchangeDeviceCode(deps([row("granted")], issued), ask);
  assert.equal(r.body.error, "invalid_grant");
  assert.equal(issued.length, 0);
});

test("the device grant is advertised and wired", async () => {
  const meta = await read("../app/.well-known/oauth-authorization-server/route.ts");
  assert.match(meta, /device_authorization_endpoint: `\$\{SITE\}\/api\/oauth\/device_authorization`/);
  assert.match(meta, /DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code"/);
  assert.match(meta, /grant_types_supported:[^\n]*DEVICE_GRANT/);
  assert.equal(DEVICE_GRANT, "urn:ietf:params:oauth:grant-type:device_code");
  assert.match(meta, /grant_types_supported:[\s\S]*client_credentials/, "existing grants stay");
  const variant = await read("../app/.well-known/oauth-authorization-server/api/mcp/route.ts");
  assert.match(variant, /from "\.\.\/\.\.\/route"/, "the api/mcp variant serves the same document");

  const token = await read("../app/api/oauth/token/route.ts");
  assert.match(token, /grant_type === DEVICE_GRANT/);
  const server = await read("../lib/mcp/server.ts");
  assert.match(server, /https:\/\/www\.terraveler\.com\/link/);
  const skill = await read("../public/skill.md");
  assert.match(skill, /https:\/\/www\.terraveler\.com\/link/);
  assert.ok(skill.includes(DEVICE_GRANT));
});

test("the human side reuses the browser sign-in and the browser linking function, and is rate limited", async () => {
  const human = await read("../lib/oauthDeviceHuman.ts");
  assert.match(human, /readCookie\(req\)/);
  assert.match(human, /getUser\(token\)/);
  assert.match(human, /linkHumanToAgent\(principalId, clientAgent\.id, \{ reactivate: true \}\)/);
  assert.match(human, /enforceLimits\("oauth-device-verify"/);
  assert.match(human, /dimension: "ip"/);
  assert.match(human, /dimension: "human"/);
  const auth = await read("../app/api/oauth/device_authorization/route.ts");
  assert.match(auth, /enforceLimits\("oauth-device-authorization"/);
  assert.match(auth, /dimension: "client"/);
  assert.match(auth, /dimension: "ip"/);
  // inert until the SQL is applied: failures read as 503, never a 500
  for (const f of [auth, await read("../app/api/oauth/device/lookup/route.ts"), await read("../app/api/oauth/device/decision/route.ts")])
    assert.match(f, /notEnabled\(\)/);
});
