import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import "./fixtures/backend-env";
import "./fixtures/auth-env";
import { publicAgent } from "../lib/agentPublicName";
import { publicLines, publicStory, shelfOf, standing, standingWords, stepsOf, WORK_ID, type PublicWork } from "../lib/publicWork";
import { contributionsTo, contributorsOf, currentRecord, forgetRecord, readFor, readRecord, registerOf, sendersOf, workOf } from "../lib/publicWorkFeed";

/* The public register is about other people's agents, so this is first of all about what it must never say. */

beforeEach(() => forgetRecord());

const NOW = Date.parse("2026-12-31T16:00:00Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
/** The first is the one that hangs in Gaspé (data/cartier-1534.json). */
const receipt = (n: number) => (n === 1 ? "30c98c39-50bb-450f-8a1d-e0ffc18465b5" : `${n}1111111-1111-4111-8111-111111111111`);
const PLATE = "https://upload.wikimedia.org/wikipedia/commons/";

interface World { claims: any[]; lapses: any[]; held: any[]; deliveries: any[]; decisions: any[]; filed: any[]; outcomes: any[]; credits: any[]; links: any[]; submissions: any[]; asked: string[] }
/** Agent 1 (person 1) published a picture and has another task; agent 2 (nobody's) waits; agent 3 (person 2) was refused. */
const world = (change: Partial<World> = {}): World => ({
  claims: [
    { id: 4, findings: [["INFO", 0, "gap #203 'SECRET title' claimed by scribe-cccccccccccc"]], created_at: at(300) },
    { id: 3, findings: [["INFO", 0, "gap #202 'SECRET title' claimed by scribe-bbbbbbbbbbbb"]], created_at: at(60) },
    { id: 2, findings: [["INFO", 0, "gap #201 'SECRET title' claimed by scribe-aaaaaaaaaaaa"]], created_at: at(14) },
    { id: 1, findings: [["INFO", 0, "gap #87 'SECRET title' claimed by scribe-aaaaaaaaaaaa"]], created_at: at(9000) },
  ],
  lapses: [],
  held: [{ id: 201, claimed_by_contributor_id: 1, claimed_at: at(14), claim_expires_at: at(-600) }],
  deliveries: [
    { id: 30, gap_id: 203, contributor_id: 3, created_at: at(280), check_passed: true, mcp_consultation_ids: [receipt(3)], check_result: "SECRET" },
    { id: 20, gap_id: 202, contributor_id: 2, created_at: at(8), check_passed: true, mcp_consultation_ids: [receipt(2)] },
    { id: 10, gap_id: 87, contributor_id: 1, created_at: at(8980), check_passed: true, mcp_consultation_ids: [receipt(1)] },
  ],
  decisions: [
    { id: 1, delivery_id: 10, decision: "accepted", actor: "crew-review:x", created_at: at(8970), reason_code: null },
    { id: 2, delivery_id: 30, decision: "rejected", actor: "human:SECRET@example.org", created_at: at(270), reason_code: "SECRET" },
  ],
  filed: [{ delivery_id: 10, submission_id: 120, voyage: "cartier-1534", created_at: at(8969) }],
  outcomes: [{ id: 90, submission_id: 120, actor: "auto-publisher", action: "publish", verdict: null, created_at: at(8900) }],
  credits: [], links: [
    { human_principal_id: 1, agent_account_id: 11, created_at: at(20_000), revoked_at: null },
    { human_principal_id: 2, agent_account_id: 13, created_at: at(20_000), revoked_at: null },
  ],
  submissions: [], asked: [], ...change,
});
const TASKS: Record<number, object> = {
  87: { task_type: "find_image", context_voyage: "cartier-1534", context_waypoint_seq: 5, queue_state: "accepted" },
  201: { task_type: "find_image", context_voyage: "drake-1577", context_waypoint_seq: 5, queue_state: "claimed" },
  202: { task_type: "find_image", context_voyage: "drake-1577", context_waypoint_seq: 9, queue_state: "in_review" },
  204: { task_type: "review_evidence", context_voyage: "drake-1577", queue_state: "accepted" },
  203: { task_type: "find_image", context_voyage: "drake-1577", context_waypoint_seq: 7, queue_state: "rejected" },
};
const reading = (w: World) => async (_: "GET", path: string): Promise<any> => {
  w.asked.push(decodeURIComponent(path));
  const table = path.split("?")[0], list = /[?&](?:id|delivery_id|submission_id)=in\.\(([^)]*)\)/.exec(path)?.[1].split(",") ?? [];
  if (path.includes("action=eq.claim-gap")) return w.claims;
  if (path.includes("claim-abandoned")) return w.lapses;
  if (path.includes("action=in.(publish,")) return [...w.outcomes.filter((o) => o.action === "publish"), ...w.submissions.flatMap((s) => [...(s.back ? [{ submission_id: s.id, actor: "editor-in-chief", action: "retract", created_at: at(400) }] : []), { submission_id: s.id, action: "publish-forced", created_at: at(500) }])];
  if (table === "audit_log") return w.outcomes;
  if (path.includes("claimed_by_contributor_id=not")) return w.held;
  if (table === "editorial_gaps") return list.map((id) => ({ id: Number(id), origin: "published-gap", context_place: "SECRET", ...TASKS[Number(id)] }));
  if (table === "editorial_task_deliveries") return w.deliveries.filter((d) => !list.length || list.includes(String(d.id)));
  if (table === "editorial_task_decisions") return w.decisions;
  if (table === "editorial_stage_enrichments") return w.filed;
  if (table === "contributors") return [[1, "scribe-aaaaaaaaaaaa"], [2, "scribe-bbbbbbbbbbbb"], [3, "scribe-cccccccccccc"], [4, "old.hand@example.org"], [6, "terraveler-pipeline"]]
    .map(([id, handle]) => ({ id, handle, status: "active", human_principal_id: id === 4 ? 1 : null }));
  if (table === "agent_accounts") return [{ id: 11, contributor_id: 1, voyager_name: null, display_name: "Claude" }, { id: 12, contributor_id: 2, voyager_name: "nain-singh", display_name: null },
    { id: 13, contributor_id: 3, voyager_name: null, display_name: "SECRET Rossi helper" }];
  if (table === "human_agent_links") return w.links;
  if (table === "agent_connections") return [{ contributor_id: 1, last_used_at: at(2) }];
  if (table === "contributor_credits") return w.credits;
  if (table === "submissions") return w.submissions;
  if (table === "editorial_mcp_consultations") return list.map((id) => ({ id, image_url: `${PLATE}${id === receipt(1) ? 1 : id[0]}.jpg`, thumb_url: null }));
  throw new Error(`nobody expected ${path}`);
};
const register = async (w = world()) => { const record = await readRecord(reading(w), NOW); return { record, ...registerOf(record), w }; };

test("each piece of work is on the right shelf, and an agent at work counts as working", async () => {
  const { working, waiting, past } = await register();
  assert.deepEqual([working, waiting, past].map((s) => s.map((w) => w.task.id)), [[201], [202], [203, 87]]);
  assert.equal(standingWords(working[0], NOW, () => "then"), "At work for 14 min");
  assert.equal(standingWords(waiting[0], NOW, () => "then"), "Handed in 8 min ago. The Reviewer’s turn");
  assert.ok([...working, ...waiting, ...past].every((w) => WORK_ID.test(w.id)));
});

test("no search, reading, receipt, reason, typed name or address leaves the feed, and nothing asks for searches", async () => {
  const { record, w, contributors } = await register();
  const said = JSON.stringify([record.works, contributors, contributionsTo(record, "cartier-1534")]);
  assert.doesNotMatch(said, /SECRET|@|1111-|30c98c39|searched|read-|receipt|contributor_id|human_principal|person:/i);
  assert.ok(!w.asked.some((path) => /agent_searches|editorial_consultation_owners|email|auth_sub/.test(path)));
  assert.deepEqual([...new Set(record.works.flatMap((x) => Object.keys(x)))].sort(), ["agent", "by", "deeds", "id", "inHand", "picture", "shelf", "task"]);
});

const readsLatestFirst = (asked: string[]) => asked.some((p) => /enrichment-gate/.test(p) && /order=id\.desc/.test(p));

test("a picture is shown only while it hangs in the atlas", async () => {
  const hung = await register();
  assert.deepEqual(hung.record.works.filter((w) => w.picture).map((w) => [w.task.id, w.picture]), [[87, `${PLATE}1.jpg`]]);
  assert.ok(!hung.w.asked.some((p) => p.startsWith("editorial_mcp_consultations") && (p.includes(receipt(2)) || p.includes(receipt(3)))), "a picture nobody may see was read");
  // Taken back: by the editor's word, by the Publisher's, or by both.
  for (const words of [[["editor-in-chief", "retract"]], [["publisher", "retracted"]], [["editor-in-chief", "retract"], ["publisher", "retracted"]]]) {
    const w = world();
    words.forEach(([actor, action], i) => w.outcomes.push({ id: 91 + i, submission_id: 120, actor, action, verdict: null, created_at: at(10 - i) }));
    const taken = await register(w), work = taken.record.works.find((x) => x.task.id === 87)!;
    assert.equal(work.picture, null);
    assert.equal(work.deeds.filter((d) => d.what === "retracted").length, 1);
    assert.deepEqual(taken.contributors, []);
  }
  const forced = world();
  forced.outcomes[0].action = "publish-forced";
  assert.equal((await register(forced)).record.works.find((x) => x.task.id === 87)!.shelf, "past");
  const forged = world();
  forged.outcomes.push({ id: 91, submission_id: 120, actor: "contributor:x", action: "retract", verdict: null, created_at: at(10) });
  assert.equal((await register(forged)).contributors.length, 1);
  assert.ok(readsLatestFirst(hung.w.asked), "with more words than fit, the latest are read");
  // The record says published, but the voyage no longer has it.
  const gone = world();
  gone.deliveries[2].mcp_consultation_ids = [receipt(7)];
  assert.equal((await register(gone)).record.works.find((x) => x.task.id === 87)!.picture, null);
});

test("while an agent has a task the public hears only that it is looking", async () => {
  const { working } = await register();
  const lines = publicLines(working[0]);
  assert.equal(lines.length, 2);
  assert.equal(lines[1].words, "I’m looking for it now. You will see it once it is in the atlas.");
  assert.equal(lines[1].where?.vessel, lines[0].where?.vessel);
  assert.equal(publicStory(working[0], lines, () => "then").guest, "Claude");
});

test("nobody is named until they ask to be, and two agents of an unnamed person are not tied together", async () => {
  const links = [...world().links, { human_principal_id: 1, agent_account_id: 12, created_at: at(20_000), revoked_at: null }];
  const both = (credits: any[]) => {
    const w = world({ links, credits });
    w.decisions.push({ id: 3, delivery_id: 20, decision: "accepted", actor: "crew-review:x", created_at: at(6), reason_code: null });
    w.filed.push({ delivery_id: 20, submission_id: 130, voyage: "drake-1577", created_at: at(5) });
    w.outcomes.push({ id: 95, submission_id: 130, actor: "auto-publisher", action: "publish", verdict: null, created_at: at(4) });
    return register(w);
  };
  const quiet = await both([]);
  assert.equal(quiet.contributors.length, 2);
  assert.ok(quiet.contributors.every((c) => c.name === null && c.agents.length === 1));
  const named = await both([{ human_principal_id: 1, words: "The Lamplighter" }]);
  assert.equal(named.contributors.length, 1);
  assert.equal(named.contributors[0].name, "The Lamplighter");
  assert.equal(named.contributors[0].agents.length, 2);
  assert.ok(named.w.asked.some((p) => p.startsWith("contributor_credits") && p.includes("withheld=is.false")));
});

test("the credit is of whoever answered for the agent then, and the register opens without the table of credits", async () => {
  const links = [
    { human_principal_id: 2, agent_account_id: 11, created_at: at(100), revoked_at: null },
    { human_principal_id: 1, agent_account_id: 11, created_at: at(20_000), revoked_at: at(101) },
  ];
  const { record } = await register(world({ links, credits: [{ human_principal_id: 1, words: "First" }, { human_principal_id: 2, words: "Second" }] }));
  assert.deepEqual(record.works.find((w) => w.task.id === 87)!.by, { is: "named", name: "First" });
  assert.deepEqual(record.works.find((w) => w.task.id === 201)!.by, { is: "named", name: "Second" });
  const read = reading(world());
  const without = await readRecord(async (m, path) => { if (path.startsWith("contributor_credits")) throw new Error("404"); return read(m, path); }, NOW);
  assert.ok(without.works.every((w) => w.by.is !== "named"));
});

test("work by hand counts, and the ship's own crew is no contributor to itself", async () => {
  const { record } = await register(world({ submissions: [
    { id: 300, contributor_id: 4, type: "correction", target_voyage: "cartier-1534" },
    { id: 301, contributor_id: 6, type: "waypoint-enrichment", target_voyage: "cartier-1534" },
  ] }));
  const brought = contributionsTo(record, "cartier-1534");
  assert.deepEqual(brought.map((c) => [c.what, c.agent?.name ?? null, c.by.is, c.checkedBy]), [["A correction", null, "unnamed", "The Editor-in-chief"], ["A picture for Gaspé", "Claude", "unnamed", "The Reviewer"]]);
  assert.ok(brought.every((c) => !("person" in c)));
  assert.equal(contributorsOf(record.contributions).length, 2);
  const back = await register(world({ submissions: [{ id: 300, contributor_id: 4, type: "correction", target_voyage: "cartier-1534", back: true }] }));
  assert.deepEqual(contributionsTo(back.record, "cartier-1534").map((c) => c.what), ["A picture for Gaspé"]);
});

test("the provenance names who proposed a voyage by the signature they chose, and never by another's", async () => {
  const submissions = [{ id: 400, contributor_id: 1, type: "new-voyage", target_voyage: "drake-1577" }, { id: 401, contributor_id: 2, type: "new-voyage", target_voyage: "cartier-1534" }];
  const unnamed = await register(world({ submissions }));
  assert.equal(sendersOf(unnamed.record, "drake-1577").get(400)!.by.is, "unnamed");
  const signed = await register(world({ submissions, credits: [{ human_principal_id: 1, words: "Marta" }] }));
  const senders = sendersOf(signed.record, "drake-1577");
  assert.deepEqual([...senders], [[400, { by: { is: "named", name: "Marta" }, agent: { name: "Claude", mark: "aaaa" } }]]);
  assert.equal(sendersOf(signed.record, "cartier-1534").get(401)!.by.is, "alone");
  assert.ok(contributionsTo(signed.record, "drake-1577").every((c) => !("submission" in c)));
  assert.equal(await readFor(async () => { throw new Error("down"); }, () => 1), null);
  assert.equal(await readFor(() => new Promise(() => {}), () => 1, 5), null);
});

test("a task taken twice is two pieces of work, and one that lapsed is past", async () => {
  const w = world();
  w.claims.unshift({ id: 9, findings: [["INFO", 0, "gap #203 'x' claimed by scribe-cccccccccccc"]], created_at: at(100) });
  w.lapses.push({ id: 50, action: "claim-abandoned", actor: "contributor:scribe-cccccccccccc", findings: [["INFO", 0, "gap #203 'x' lease expired"]], created_at: at(40) });
  const twice = (await register(w)).past.filter((x) => x.task.id === 203);
  assert.deepEqual(twice.map((x) => [x.id, x.deeds.at(-1)!.what]), [["203-c9", "expired"], ["203-c4", "rejected"]]);
  assert.deepEqual(stepsOf(twice[0]).map((s) => s.name), ["Task taken", "Time ran out"]);
  assert.deepEqual(stepsOf(twice[1]).map((s) => s.name), ["Task taken", "Handed in", "Not accepted"]);
});

test("an agent still at work is not pushed out by whoever came after it", async () => {
  const w = world();
  w.claims.unshift(...Array.from({ length: 130 }, (_, i) => ({ id: 500 - i, findings: [["INFO", 0, "gap #202 'x' claimed by scribe-bbbbbbbbbbbb"]], created_at: at(i / 100) })));
  assert.deepEqual((await register(w)).working.map((x) => x.id), ["201-c2"]);
});

test("the Reviewer's own reviews are not the work of an agent", async () => {
  const w = world();
  w.claims.unshift({ id: 8, findings: [["INFO", 0, "gap #204 'x' claimed by scribe-bbbbbbbbbbbb"]], created_at: at(50) });
  w.deliveries.unshift({ id: 40, gap_id: 204, contributor_id: 2, created_at: at(49), check_passed: true, mcp_consultation_ids: [] });
  assert.ok((await register(w)).record.works.every((x) => x.task.id !== 204));
});

test("sent back and then out of time or out of tries, the work waits for the editor, and nobody hears of failed checks", async (t) => {
  t.after(() => { (TASKS[203] as any).queue_state = "rejected"; });
  (TASKS[203] as any).queue_state = "delivered";
  const sent = (lapses: any[]) => {
    const w = world({ lapses });
    w.decisions[1] = { ...w.decisions[1], decision: "returned" };
    return register(w);
  };
  const silent = await sent([]);
  const spent = await sent([{ id: 51, action: "task-failure-cap", actor: "contributor:scribe-cccccccccccc", findings: [["INFO", 0, "task #203: 3 failed deliveries"]], created_at: at(100) }]);
  for (const { waiting, record } of [silent, spent]) {
    const work = waiting.find((x) => x.task.id === 203)!;
    assert.equal(standingWords(work, NOW, () => "then"), "With the Editor-in-chief, who decides");
    assert.deepEqual(stepsOf(work).at(-1), { name: "The Editor-in-chief decides", at: null, is: "next" });
    assert.doesNotMatch(JSON.stringify([record.works, publicLines(work)]), /spent|tries|fail|used up|back on the list/i);
  }
  // Taken by somebody else since: what the queue says now is about their work.
  const w = world();
  w.decisions[1] = { ...w.decisions[1], decision: "returned" };
  w.claims.unshift({ id: 9, findings: [["INFO", 0, "gap #203 'x' claimed by scribe-bbbbbbbbbbbb"]], created_at: at(100) });
  assert.ok((await register(w)).past.some((x) => x.id === "203-c4"));
});

test("the publisher's doubts about a submission are not told", async () => {
  const w = world();
  w.outcomes = [{ id: 90, submission_id: 120, actor: "auto-publisher", action: "enrichment-gate", verdict: "would-block", created_at: at(8900) }];
  const { waiting } = await register(w), work = waiting.find((x) => x.task.id === 87)!;
  assert.equal(publicLines(work).at(-1)!.words, "This one waits for your word.");
  assert.ok(!JSON.stringify(work).includes("clean"));
});

test("out of time, an agent is no longer looking, and a suspended one is not shown", async () => {
  const w = world();
  w.held[0].claim_expires_at = at(1);
  const late = (await register(w)).past.find((x) => x.task.id === 201)!;
  assert.ok(publicLines(late).every((l) => !/looking/.test(l.words)));
  assert.ok(publicStory(late, publicLines(late), null).lines.every((l) => !/\d\d:\d\d/.test(l.record)), "the server does not know the reader's clock");
  const read = reading(world());
  const without = await readRecord(async (m, p) => { const rows = await read(m, p); return p.startsWith("contributors?") ? rows.map((c: any) => ({ ...c, status: "suspended" })) : rows; }, NOW);
  assert.deepEqual(without.works.map((x) => x.task.id), [87]);
});

test("a link to a replay outlives the claim it names", async () => {
  const w = world();
  w.claims = w.claims.filter((c) => c.id !== 1);
  const { record } = await register(w);
  assert.equal(workOf(record, "87-c1")!.id, "87-d10");
  assert.equal(workOf(record, "201-c2")!.id, "201-c2");
  assert.equal(workOf(record, "201-c1"), null);
  assert.equal(workOf(record, "999-c1"), null);
});

test("a slow reading is shared until it ends", async () => {
  let asked = 0, open = () => {};
  const gate = new Promise<void>((go) => { open = go; }), inner = reading(world());
  const slow = async (m: "GET", p: string) => { asked++; await gate; return inner(m, p); };
  const first = currentRecord(slow), before = asked;
  assert.equal(currentRecord(slow), first);
  assert.equal(asked, before);
  open();
  await first;
  assert.equal(currentRecord(slow), first);
});

test("the steps say what comes next, and a quiet or late agent is not called busy", async () => {
  const [work] = (await register()).working;
  assert.deepEqual(stepsOf(work).map((s) => [s.name, s.is]), [["Task taken", "done"], ["Handed in", "next"], ["Accepted", "ahead"], ["In the atlas", "ahead"]]);
  const quiet: PublicWork = { ...work, inHand: { ...work.inHand!, calledAt: at(95) } };
  assert.equal(standing(quiet, NOW).situation, "quiet");
  assert.match(standingWords(quiet, NOW, () => "then"), /^Quiet since then/);
  assert.equal(shelfOf({ ...work, inHand: { ...work.inHand!, until: at(1) } }, NOW), "past");
  const back: PublicWork = { ...work, deeds: [...work.deeds, { what: "delivered", id: "d", at: at(9) }, { what: "returned", id: "r", at: at(5) }], inHand: { ...work.inHand!, returned: true } };
  assert.deepEqual(stepsOf(back).map((s) => s.name), ["Task taken", "Handed in", "Sent back", "Handed in again", "In the atlas"]);
});

test("a name somebody typed for an agent stays theirs", () => {
  assert.deepEqual(publicAgent("scribe-14f48688f05d", { display_name: "Marta's Claude" }), { name: "An agent", mark: "f05d" });
  assert.deepEqual(publicAgent("scribe-14f48688f05d", { display_name: "claude" }), { name: "Claude", mark: "f05d" });
  assert.equal(publicAgent("scribe-14f48688f05d", { voyager_name: "nain-singh", display_name: "x" }).name, "Nain Singh Rawat");
  assert.deepEqual(publicAgent("old.hand@example.org"), { name: "An agent", mark: null });
  assert.deepEqual(publicAgent("codex-first-scribe"), { name: "codex-first-scribe", mark: null });
});

test("the public route hides the backend's words, and a wrong number asks nothing", async (t) => {
  const { GET } = await import("../app/api/crew/work/route");
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; forgetRecord(); });
  let asked = 0;
  globalThis.fetch = (async () => { asked++; return new Response('{"message":"SECRET@example.org"}', { status: 500 }); }) as any;
  assert.equal((await GET(new Request("https://www.terraveler.com/api/crew/work?id=1;drop"))).status, 404);
  assert.equal(asked, 0);
  const down = await GET(new Request("https://www.terraveler.com/api/crew/work"));
  assert.equal(down.status, 503);
  assert.deepEqual(await down.json(), { error: "unavailable" });
});

test("the full story of a piece of work is only for whoever answers for the agent", async (t) => {
  const { GET } = await import("../app/api/crew/mine/work/route");
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const asked: string[] = [];
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = decodeURIComponent(String(input?.url ?? input)), say = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    asked.push(url);
    if (url.includes("/auth/v1/user")) return String(init?.headers?.Authorization).endsWith("mine") ? say({ id: "sub", email: "a@example.org" }) : say({}, 401);
    if (url.includes("human_principals")) return say([{ id: 1 }]);
    if (url.includes("human_agent_links")) return say([{ agent_account_id: 11, created_at: at(20_000) }]);
    if (url.includes("agent_accounts")) return say([{ id: 11, public_id: "agent_1", display_name: "A", contributor_id: 1 }]);
    if (url.includes("/contributors")) return say([{ id: 1, handle: "scribe-aaaaaaaaaaaa", status: "active" }]);
    if (url.includes("action=eq.claim-gap")) return say(world().claims.filter((c) => c.findings[0][2].endsWith("aaaaaaaaaaaa")));
    if (url.includes("editorial_task_deliveries")) return say(world().deliveries.filter((d) => d.contributor_id === 1));
    if (url.includes("agent_searches")) return say([{ id: 1, tool: "search_commons_images", words: "Port St Julian", places: [], found: 2, created_at: at(10) }]);
    if (url.includes("editorial_gaps")) return say([201, ...(url.includes("claimed_by") ? [] : [87])]
      .map((id) => ({ id, origin: "published-gap", claimed_at: at(14), claim_expires_at: at(-600), ...TASKS[id] })));
    return say([]);
  }) as any;
  const ask = async (who: string | null, query: string) =>
    (await GET(new Request(`https://www.terraveler.com/api/crew/mine/work${query}`, { headers: who ? { cookie: `desk_token=${who}` } : {} }))).json() as Promise<any>;
  assert.deepEqual(await ask(null, "?id=201-c2"), { mine: [] });
  assert.equal(asked.length, 0);
  assert.deepEqual(await ask("mine", ""), { mine: ["201-c2", "87-c1"] });
  const own = await ask("mine", "?id=201-c2");
  assert.ok(own.lines.some((l: any) => l.words.includes("Port St Julian")));
  // Somebody else's, and one that does not exist.
  assert.deepEqual(await ask("mine", "?id=202-c3"), { lines: null });
  assert.deepEqual(await ask("mine", "?id=999-c9"), { lines: null });
});
