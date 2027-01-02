import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { MAP_EXAMPLE } from "@/lib/mapDelivery";
import { previousDelivery, readMapDelivery, submitMap, waitingMaps, wordChanges } from "@/lib/mapDeliveries";
import { questionsFor } from "@/lib/mapQuestions";
import { signedByGithub, worldsFetch, worldsLinked } from "@/lib/worldRepo";
import { decideAnyMap, letterComment, putBack, readLiveWorld, readWorldDesk, syncWorld, worldsTouched } from "@/lib/worldSync";
import { records, repository } from "./world-fakes";

const webp = (seed: number) => {
  const b = new Uint8Array(700_000).fill(seed);
  b.set(new TextEncoder().encode("RIFF"), 0); b.set(new TextEncoder().encode("WEBPVP8 "), 8);
  b.set([0x9d, 0x01, 0x2a, 1500 & 255, 1500 >> 8, 1950 & 255, 1950 >> 8], 23);
  new DataView(b.buffer).setUint32(4, b.length - 8, true);
  return b;
};
const map = { ...MAP_EXAMPLE, slug: "inferno" }, pic = (i: number) => `inferno/${MAP_EXAMPLE.stops[i].image!.file}`;
const first = { "README.md": "hello", "inferno/terraveler-map.json": JSON.stringify(map), [pic(0)]: webp(1), [pic(1)]: webp(2), [pic(2)]: webp(3) };
const yes = { verdict: "accepted", answers: questionsFor({ kind: "whole", shared: true }).map((q) => ({ question: q.id, yes: true })) };
const no = { verdict: "changes", answers: yes.answers.map((a) => a.question === "clear" ? { ...a, yes: false, stops: ["porta"], note: "Show the words." } : a) };

async function setup() {
  const db = await records(), repo = repository(first), shown: string[] = [];
  const t = { read: db.read, rpc: db.rpc, gh: repo.gh, fetchImpl: repo.fetchImpl, fault: async () => null, wait: async () => {}, published: (w: string) => { shown.push(w); } };
  const desk = () => readWorldDesk("inferno", db.read);
  return { ...db, repo, t, shown, desk, sync: () => syncWorld("inferno", t),
    /** The first map, accepted: what readers see when a test begins. */
    begin: async () => { await syncWorld("inferno", t); const id = (await desk()).waiting[0].id; assert.deepEqual(await decideAnyMap(id, yes, t), { ok: true, status: "accepted" }); return id; } };
}

test("one yes in the Desk merges the proposal and puts it before the readers", async () => {
  const s = await setup();
  try {
    await s.sync(); assert.deepEqual((await s.desk()).notes, []);
    assert.equal(await readLiveWorld("inferno", s.read), null, "main alone publishes nothing");
    const base = await s.begin();
    assert.deepEqual((await s.desk()).versions.map((v) => v.delivery_id), [base]);

    const p = s.repo.propose({ [pic(1)]: webp(9) });
    await s.sync();
    const [w] = (await s.desk()).waiting;
    assert.deepEqual([w.pull, w.author], [1, "painter"]);
    assert.equal((await previousDelivery((await readMapDelivery(w.id, s.read))!, s.read))!.id, base, "compared with what readers see");
    const reads = s.repo.state.reads; await s.sync();
    assert.equal(s.repo.state.reads, reads, "a proposal already read is not read again");

    assert.deepEqual(await decideAnyMap(w.id, yes, s.t), { ok: true, status: "accepted" });
    assert.equal(p.state, "closed"); assert.equal(s.shown.length, 2);
    const live = (await readLiveWorld("inferno", s.read))!;
    assert.match(live.pictures["img/02-porta.webp"], /^\/api\/worlds\/picture\/[0-9a-f]{64}$/);
    await s.sync();
    assert.deepEqual([(await s.desk()).versions.length, (await s.desk()).waiting.length, (await s.desk()).notes.length], [2, 0, 0], "the signal of our own merge changes nothing");

    assert.deepEqual(await putBack("inferno", base, s.t), { ok: true });
    await s.sync();
    assert.deepEqual((await s.desk()).versions.map((v) => v.delivery_id), [base, w.id, base]);
    assert.equal((await s.desk()).waiting.length, 0);
  } finally { await s.db.close(); }
});

test("nothing unseen goes online, whatever happens to main or to the proposal", async () => {
  const s = await setup();
  try {
    const base = await s.begin();
    s.repo.push({ [pic(0)]: webp(7) });
    await s.sync();
    let d = await s.desk();
    assert.deepEqual([d.versions[0].delivery_id, d.waiting.length, d.waiting[0].pull], [base, 1, null], "a push waits in the Desk");
    s.repo.push({ "inferno/terraveler-map.json": "{" });
    await s.sync(); d = await s.desk();
    assert.deepEqual([d.versions[0].delivery_id, d.waiting.length], [base, 0]); assert.match(d.notes[0].text, /cannot be used/);
    assert.deepEqual(await putBack("inferno", base, s.t), { ok: true });

    const p = s.repo.propose({ [pic(1)]: webp(9) });
    await s.sync();
    const old = (await s.desk()).waiting[0].id;
    await s.rpc("see_map_delivery", { p_id: old });
    s.repo.amend(p, { [pic(2)]: webp(8) });
    assert.equal((await decideAnyMap(old, yes, s.t) as any).status, 409, "changed after it was looked at, before any signal");
    const now = (await s.desk()).waiting[0];
    assert.equal((await readMapDelivery(now.id, s.read))!.looked_id, old);
    assert.equal((await decideAnyMap(now.id, yes, { ...s.t, faults: () => ["No."] }) as any).status, 409);
    // Main moves elsewhere: the same map, on a newer commit.
    s.repo.push({ "README.md": "more" }); await s.sync();
    assert.equal((await s.desk()).waiting[0].id, now.id);
    p.state = "closed"; await s.sync();
    assert.equal((await s.desk()).waiting.length, 0, "closed by its painter");
  } finally { await s.db.close(); }
});

test("a change merged on GitHub and a proposal built on it are told apart, and one yes settles both", async () => {
  const s = await setup();
  try {
    await s.begin();
    s.repo.push({ [pic(0)]: webp(7) }); s.repo.propose({ [pic(1)]: webp(9) });
    await s.sync();
    const two = await waitingMaps(s.read);
    assert.deepEqual(two.map((w) => w.from), ["found in the repository", "proposal 1"]);
    assert.ok((await decideAnyMap(two[1].id, yes, s.t)).ok);
    const d = await s.desk();
    assert.deepEqual([d.waiting.length, d.versions[0].delivery_id, d.notes.length], [0, two[1].id, 0]);
  } finally { await s.db.close(); }
});

test("an answer survives a GitHub that does not", async () => {
  const s = await setup();
  try {
    const base = await s.begin(), p = s.repo.propose({ [pic(1)]: webp(9) });
    await s.sync();
    const { id } = (await s.desk()).waiting[0];
    s.repo.state.refuse = (_m, path) => _m === "PATCH" && path === "git/refs/heads/main" ? 500 : undefined;
    const r = await decideAnyMap(id, yes, s.t);
    assert.ok(r.ok && /Try again/.test(r.warning!)); assert.equal((await s.desk()).versions[0].delivery_id, base);
    s.repo.state.refuse = null; await s.sync();
    assert.equal(p.state, "closed"); assert.equal((await s.desk()).versions[0].delivery_id, id);
    s.repo.state.refuse = () => 401; await s.sync();
    const d = await s.desk();
    assert.match(d.notes[0].text, /WORLDS_GITHUB_TOKEN/); assert.equal(d.main_sha, s.repo.state.main, "what we knew is kept");
  } finally { await s.db.close(); }
});

test("a key that can only read is told apart from one that expired", async () => {
  const s = await setup();
  try {
    await s.begin(); s.repo.propose({ [pic(1)]: webp(9) });
    s.repo.state.refuse = (m) => m === "GET" ? undefined : 403; await s.sync();
    const d = await s.desk();
    assert.equal(d.waiting.length, 0); assert.match(d.notes[0].text, /read and write access/);
    s.repo.state.refuse = null; await s.sync();
    assert.equal((await s.desk()).waiting.length, 1); assert.deepEqual((await s.desk()).notes, []);
  } finally { await s.db.close(); }
});

test("suggestions reach the painter, and a refusal closes the proposal", async () => {
  const s = await setup();
  try {
    await s.begin();
    const p = s.repo.propose({ [pic(1)]: webp(9) }), q = s.repo.propose({ [pic(2)]: webp(9) });
    s.repo.propose({ "tools/check.mjs": "x" }); const late = s.repo.propose({ [pic(0)]: webp(5) }); late.conflict = true;
    await s.sync();
    assert.deepEqual((await s.desk()).notes.map((n) => [n.pull, n.you]), [[3, true], [4, false]]);
    const [a, b] = (await s.desk()).waiting;
    assert.deepEqual(await decideAnyMap(a.id, no, s.t), { ok: true, status: "changes" });
    assert.match(s.repo.state.comments[0], /Show the words\./); assert.equal(p.state, "open");
    assert.deepEqual(await decideAnyMap(b.id, { verdict: "rejected", reason: "Not ours." }, s.t), { ok: true, status: "rejected" });
    assert.equal(s.repo.state.comments[1], "Not ours."); assert.equal(q.state, "closed");
    await s.sync(); assert.equal((await s.desk()).waiting.length, 0, "answered, and unchanged since");
    // Another map goes online: the answered proposal is not asked about again, until its painter changes it.
    s.repo.propose({ [pic(0)]: webp(6) }); await s.sync();
    assert.ok((await decideAnyMap((await s.desk()).waiting[0].id, yes, s.t)).ok); await s.sync();
    assert.equal((await s.desk()).waiting.length, 0);
    s.repo.amend(p, { [pic(1)]: webp(4) }); await s.sync();
    assert.deepEqual((await s.desk()).waiting.map((w) => w.pull), [1]);
    assert.deepEqual([...s.repo.refs.keys()].filter((k) => /-(2|5)$/.test(k)), [], "no scratch branch is left behind");
  } finally { await s.db.close(); }
});

test("an answer GitHub did not take is sent again", async () => {
  const s = await setup();
  try {
    await s.begin();
    const p = s.repo.propose({ [pic(1)]: webp(9) }); await s.sync();
    s.repo.state.refuse = (_m, path) => path.endsWith("/comments") ? 500 : undefined;
    const r = await decideAnyMap((await s.desk()).waiting[0].id, { verdict: "rejected", reason: "Not ours." }, s.t);
    assert.ok(r.ok && /sent again/.test(r.warning!));
    await s.sync(); assert.match((await s.desk()).notes[0].text, /has not reached GitHub/); assert.equal(p.state, "open");
    s.repo.state.refuse = null; await s.sync(); await s.sync();
    assert.deepEqual([s.repo.state.comments, p.state, (await s.desk()).notes], [["Not ours."], "closed", []]);
  } finally { await s.db.close(); }
});

test("broken proposals do not keep a good one out, and one signal at a time", async () => {
  const s = await setup();
  try {
    await s.begin();
    for (let i = 0; i < 8; i++) s.repo.propose({ "inferno/terraveler-map.json": "{" });
    s.repo.propose({ "inferno/terraveler-map.json": JSON.stringify({ ...map, title: "In\u0000ferno" }) });
    const good = s.repo.propose({ [pic(1)]: webp(9) });
    await s.sync(); await s.sync();
    let d = await s.desk();
    assert.deepEqual(d.waiting.map((w) => w.pull), [good.number]);
    assert.equal(d.notes.filter((n) => n.you).length, 0, "each fault belongs to its painter");

    // Somebody is reading: an answer is not recorded, and a signal is not lost.
    await s.rpc("lease_world", { p_world: "inferno", p_token: "other", p_seconds: 60, p_mark: false });
    assert.equal((await decideAnyMap(d.waiting[0].id, yes, s.t) as any).status, 409);
    await syncWorld("inferno", s.t);
    assert.equal(await s.rpc("release_world", { p_world: "inferno", p_token: "stranger" }), false);
    assert.equal(await s.rpc("release_world", { p_world: "inferno", p_token: "other" }), true, "read once more");
    assert.ok((await decideAnyMap(d.waiting[0].id, yes, s.t)).ok);
  } finally { await s.db.close(); }
});

test("two signals together are read three times at most", async () => {
  const s = await setup();
  try {
    await s.begin();
    let readings = 0;
    const gh: typeof s.t.gh = async (m, path, body) => { if (path.startsWith("pulls?")) { readings++; await new Promise((r) => setTimeout(r, 60)); } return s.repo.gh(m, path, body); };
    const t = { ...s.t, gh, wait: () => new Promise<void>((r) => setTimeout(r, 5)) };
    await Promise.all([syncWorld("inferno", t, 60), syncWorld("inferno", t, 60)]);
    assert.ok(readings >= 2 && readings <= 3, `${readings} readings`);
  } finally { await s.db.close(); }
});

test("a change of author, licence or name is told, though no picture moved", () => {
  const now = { ...map, license: "CC0-1.0" as const, author: { name: "Mallory" }, stops: map.stops.map((x, i) => i ? x : { ...x, name_english: "Wood" }) };
  assert.deepEqual(wordChanges({ manifest: now as any }, { manifest: map }), [
    { where: "author, name", was: "Your name", now: "Mallory" }, { where: "license", was: "CC-BY-4.0", now: "CC0-1.0" },
    { where: "selva oscura, name english", was: "The dark wood", now: "Wood" }]);
  assert.deepEqual(wordChanges({ manifest: map }, { manifest: map }), []);
});

test("what a proposal may touch, and what its words may do", () => {
  const f = (...names: string[]) => names.map((filename) => ({ filename }));
  assert.deepEqual(worldsTouched(f("inferno/terraveler-map.json", "inferno/img/a.webp")), ["inferno"]);
  for (const bad of ["README.md", "inferno/img/a.png", "inferno/img/x/a.webp", "inferno/tool.mjs", "infernoximg/a.webp", ".github/workflows/x.yml"]) assert.equal(worldsTouched(f("inferno/img/a.webp", bad)), null, bad);
  assert.equal(worldsTouched([{ filename: "inferno/img/a.webp", previous_filename: "cards/a.webp" }]), null);
  const c = letterComment({ opening: "Thank you.", notes: [{ question: "Q?", stops: ["@all ![x](y)"], note: "Look." }] });
  assert.ok(!/@all/.test(c) && !/[^\\]!\[/.test(c));
});

test("the link needs both values, a true signature, and keeps its key to GitHub", async () => {
  const env = { WORLDS_GITHUB_TOKEN: "k", WORLDS_WEBHOOK_SECRET: "s" }, sign = (b: string, k = "s") => `sha256=${createHmac("sha256", k).update(b).digest("hex")}`;
  assert.ok(worldsLinked(env)); assert.ok(!worldsLinked({ WORLDS_GITHUB_TOKEN: "k" }));
  assert.ok(signedByGithub("{}", sign("{}"), env));
  for (const bad of [null, "", sign("{ }"), sign("{}", "x")]) assert.ok(!signedByGithub("{}", bad, env));
  assert.ok(!signedByGithub("{}", sign("{}", ""), {}), "no secret, no door");
  const calls: [string, any][] = [], get = worldsFetch(env, (async (u: string, i: any) => { calls.push([u, i?.headers]); return new Response(); }) as any), c = "a".repeat(40);
  await get(`https://raw.githubusercontent.com/vitruvyan/terraveler-worlds/${c}/inferno/img/a.webp`); await get(`https://raw.githubusercontent.com/o/r/${c}/a.webp`, { headers: {} });
  assert.equal(calls[0][0], `https://api.github.com/repos/vitruvyan/terraveler-worlds/contents/inferno/img/a.webp?ref=${c}`); assert.equal(calls[0][1].Authorization, "Bearer k");
  assert.equal(calls[1][0], `https://raw.githubusercontent.com/o/r/${c}/a.webp`); assert.equal(calls[1][1].Authorization, undefined);
});

test("a world of our repository is not delivered from anybody else's", async () => {
  const host = (async (url: string) => new Response((url.endsWith(".json") ? JSON.stringify(map) : webp(1)) as BodyInit)) as any;
  const r = await submitMap({ id: 1, rank: "deckhand", refused: async () => null }, { repo: "https://github.com/o/r", commit: "a".repeat(40) }, async () => assert.fail(), { fetchImpl: host, fault: async () => null });
  assert.match((r as any).error, /one repository of its own/);
});
