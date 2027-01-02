import { before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/* GET /api/crew/mine is the first page of the site that shows one person what
 * nobody else may see, so this is about who is told what. */

process.env.POSTGREST_URL = "https://data.example.com";
process.env.POSTGREST_SERVICE_KEY = "svc";
process.env.SUPABASE_AUTH_URL = "https://auth.example.com";
process.env.SUPABASE_AUTH_KEY = "key";

const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");

let GET: (req: Request) => Promise<Response>;
before(async () => { GET = (await import("../app/api/crew/mine/route")).GET; });

const EMAIL = "reader@example.org";
const OWNERS: Record<string, { sub: string; principal: number }> = {
  mine: { sub: "sub-mine", principal: 1 },
  other: { sub: "sub-other", principal: 2 },
  none: { sub: "sub-none", principal: 3 },
};
const LINKS = [
  { human_principal_id: 1, agent_account_id: 5, created_at: "2026-12-24T17:00:00Z" },
  { human_principal_id: 1, agent_account_id: 6, created_at: "2026-12-20T17:00:00Z" },
  { human_principal_id: 2, agent_account_id: 7, created_at: "2026-12-24T17:00:00Z" },
];
const ACCOUNTS = [5, 6, 7].map((id) => ({ id, public_id: `agent_${id}`, display_name: `Agent ${id}`, contributor_id: id * 10 }));

/** Answers as PostgREST would for the filters that decide who sees what, and keeps every address it was asked. */
function backend(asked: string[], broken = false) {
  return async (input: any, init?: any) => {
    const url = decodeURIComponent(String(typeof input === "string" ? input : input.url));
    asked.push(`${init?.method ?? "GET"} ${url}`);
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.includes("/auth/v1/user")) {
      if (String(init?.headers?.Authorization).endsWith("trouble")) return reply({}, 503);
      const owner = OWNERS[String(init?.headers?.Authorization ?? "").replace("Bearer ", "")];
      return owner ? reply({ id: owner.sub, email: EMAIL }) : reply({}, 401);
    }
    if (broken) return reply({ message: `permission denied for ${EMAIL}` }, 500);
    const table = /\/rest\/v1\/(\w+)/.exec(url)![1];
    const eq = (column: string) => new RegExp(`[?&]${column}=eq\\.([^&]+)`).exec(url)?.[1];
    const within = (column: string) => new RegExp(`[?&]${column}=in\\.\\(([^)]*)\\)`).exec(url)?.[1].split(",").map(Number) ?? [];
    if (table === "human_principals") return reply(Object.values(OWNERS).filter((o) => o.sub === eq("auth_sub")).map((o) => ({ id: o.principal })));
    if (table === "human_agent_links") return reply(LINKS.filter((l) => l.human_principal_id === Number(eq("human_principal_id"))));
    if (table === "agent_accounts") return reply(ACCOUNTS.filter((a) => within("id").includes(a.id)));
    if (table === "contributors") return reply(within("id").map((id) => ({ id, handle: `agent-${id}`, status: "active" })));
    if (table === "editorial_task_deliveries") {
      const id = Number(eq("contributor_id"));
      return reply([{ id: id + 1, gap_id: id + 2, created_at: "2026-12-24T17:10:00Z", check_passed: true, check_result: { findings: [] }, mcp_consultation_ids: [], evidence: "SECRET" }]);
    }
    if (table === "editorial_gaps") return reply(within("id").map((id) => ({ id, task_type: "find_image", status: "done", context_voyage: "cartier-1534", context_waypoint_seq: 5 })));
    return reply([]);
  };
}

async function ask(t: any, who: string | null, query = "", options: { broken?: boolean; refresh?: boolean } = {}) {
  const asked: string[] = [], original = globalThis.fetch;
  globalThis.fetch = backend(asked, options.broken) as any;
  t.after(() => { globalThis.fetch = original; });
  const cookie = [who && `desk_token=${who}`, options.refresh && "desk_refresh=r"].filter(Boolean).join("; ");
  const res = await GET(new Request(`https://www.terraveler.com/api/crew/mine${query}`, { headers: cookie ? { cookie } : {} }));
  const text = await res.text();
  return { res, text, body: JSON.parse(text), asked };
}

test("a visitor who is not signed in costs nothing and learns nothing", async (t) => {
  const { body, asked, res } = await ask(t, null, "?agent=agent_5");
  assert.deepEqual(body, { signed_in: false, renew: false });
  assert.deepEqual(asked, []);
  assert.match(res.headers.get("cache-control")!, /private, no-store/);
});

test("an expired session says whether it can be renewed, and renews nothing itself", async (t) => {
  const { body, asked, res } = await ask(t, "expired", "", { refresh: true });
  assert.deepEqual(body, { signed_in: false, renew: true });
  assert.equal(asked.length, 1);
  assert.equal(res.headers.get("set-cookie"), null);
});

test("an identity provider in trouble is not a reader who signed out: the page must not try to renew a good session", async (t) => {
  const { body, res } = await ask(t, "trouble", "", { refresh: true });
  assert.equal(res.status, 503);
  assert.deepEqual(body, { error: "unavailable" });
});

test("a person sees their own agents and may choose among them", async (t) => {
  const first = await ask(t, "mine");
  assert.equal(first.body.agent, "agent_5", "the one that was linked or called last comes first");
  assert.deepEqual(first.body.agents.map((a: any) => a.id), ["agent_5", "agent_6"]);
  assert.ok(first.body.lines.some((l: any) => l.id === "delivery:51"));
  const second = await ask(t, "mine", "?agent=agent_6");
  assert.equal(second.body.agent, "agent_6");
  assert.ok(second.body.lines.some((l: any) => l.id === "delivery:61"));
});

test("someone else's agent is never read, and the answer does not say that it exists", async (t) => {
  const stranger = await ask(t, "mine", "?agent=agent_7");
  const nobody = await ask(t, "mine", "?agent=agent_999");
  assert.deepEqual(stranger.body, nobody.body);
  assert.ok(!stranger.asked.some((url) => /\b70\b|agent-70/.test(url)), "the stranger's agent was read");
  assert.deepEqual((await ask(t, "none", "?agent=agent_5")).body, { signed_in: true, agent: null, agents: [] });
});

test("no address, no evidence and no backend error leaves the route, and it only reads", async (t) => {
  const { text, asked } = await ask(t, "mine");
  assert.ok(!text.includes("@") && !text.includes("SECRET"));
  assert.ok(asked.every((call) => call.startsWith("GET ")));
  assert.ok(!asked.some((call) => /response_text|select=[^&]*\bevidence\b/.test(call)));
  const down = await ask(t, "mine", "", { broken: true });
  assert.equal(down.res.status, 503);
  assert.deepEqual(down.body, { error: "unavailable" });
});

/* The record as the ship writes it (supabase/*.sql, orchestration/motus/nodes/), read into a story. */

const PLATE = "https://upload.wikimedia.org/wikipedia/commons/a.jpg";
const RECEIPT = "11111111-1111-4111-8111-111111111111", AFTER = "2026-12-24T18:00:00Z";
const minute = (n: number) => new Date(Date.parse("2026-12-24T17:00:00Z") + n * 60_000).toISOString();

async function told(world: { gap?: object; decisions?: object[]; trail?: [actor: string, action: string, verdict: string | null][]; filed?: boolean; held?: object[] }) {
  const { trailOf } = await import("../lib/ownCrewFeed");
  const { momentOf, situationOf, tell } = await import("../lib/ownCrew");
  const asked: string[] = [];
  const read = async (_: "GET", path: string) => {
    asked.push(path);
    const table = path.split("?")[0];
    if (path.includes("action=eq.claim-gap")) return [{ id: 1, findings: [["INFO", 0, "gap #87 'An image' claimed by scout"]], created_at: minute(1) }];
    if (path.includes("claim-abandoned")) return [];
    if (table === "audit_log") return (world.trail ?? []).map(([actor, action, verdict], i) => ({ id: 100 + i, submission_id: 120, actor, action, verdict, created_at: minute(40 + i) }));
    if (table === "submissions") return [];
    if (table === "editorial_task_deliveries") return [{ id: 11, gap_id: 87, created_at: minute(10), check_passed: true, check_result: {}, mcp_consultation_ids: [RECEIPT] }];
    if (table === "editorial_consultation_owners") return [{ consultation_id: RECEIPT }];
    if (path.includes("claimed_by_contributor_id")) return world.held ?? [];
    if (table === "editorial_gaps") return [{ id: 87, task_type: "find_image", origin: "published-gap", queue_state: "accepted", context_voyage: "cartier-1534", context_waypoint_seq: 5, context_place: "Its own words", ...world.gap }];
    if (path.includes("response->>")) return [{ id: RECEIPT, title: "File:Cross.jpg", image_url: PLATE, thumb_url: null }];
    if (table === "editorial_mcp_consultations") return [{ id: RECEIPT, tool: "fetch_commons_image", arguments: {}, created_at: minute(5) }];
    if (table === "editorial_task_decisions") return world.decisions ?? [];
    if (table === "editorial_stage_enrichments") return world.filed ? [{ delivery_id: 11, submission_id: 120, created_at: minute(39) }] : [];
    throw new Error(path);
  };
  const trail = await trailOf(read, { id: "agent_5", name: "Scout", contributor: 50, human: 1, handle: "scout", linkedAt: minute(0), calledAt: minute(10) });
  const lines = tell(trail.deeds), moment = momentOf(trail);
  return { asked, lines, moment, situation: situationOf(moment, Date.parse(AFTER)), says: (id: string) => lines.find((l) => l.id === id) };
}
const accepted = { id: 40, delivery_id: 11, decision: "accepted", actor: "crew-review:reviewer", created_at: minute(23) };

test("a delivery waits for the Reviewer, and for the editor only when the queue says so", async () => {
  // Both states are 'held' in the status column (editorial_gaps_typed_status_map).
  assert.equal((await told({ gap: { queue_state: "in_review" } })).situation, "handed-in");
  assert.equal((await told({ gap: { queue_state: "delivered" } })).situation, "with-editor");
});

test("what the automatic publisher put in the atlas is never told as approved by a person", async () => {
  const alone = await told({ filed: true, decisions: [accepted], trail: [
    ["auto-publisher", "enrichment-gate", "auto-publish"], ["auto-publisher", "verdict", "approve"], ["publisher", "publish", null]] });
  assert.equal(alone.situation, "published");
  assert.ok(!alone.lines.some((l) => l.speaker === "editor" || /editor|by hand/i.test(l.words)));
  assert.equal(alone.says("outcome:102")!.speaker, "publisher");

  const byHand = await told({ filed: true, decisions: [accepted], trail: [
    ["auto-publisher", "enrichment-gate", "would-block"], ["editor-in-chief", "verdict", "approve"], ["publisher", "publish", null]] });
  assert.deepEqual(["outcome:100", "outcome:101", "outcome:102"].map((id) => byHand.says(id)!.speaker), ["publisher", "editor", "publisher"]);
  assert.match(byHand.says("outcome:102")!.words, /editor has given the word/);
});

test("a rehearsal that was followed by the real thing is not told, and one that was not waits for the editor", async () => {
  const rehearsed = await told({ filed: true, decisions: [accepted], trail: [["auto-publisher", "enrichment-gate", "would-publish"]] });
  assert.equal(rehearsed.situation, "with-editor");
  const then = await told({ filed: true, decisions: [accepted], trail: [
    ["auto-publisher", "enrichment-gate", "would-publish"], ["auto-publisher", "enrichment-gate", "auto-publish"], ["auto-publisher", "verdict", "approve"], ["publisher", "publish", null]] });
  assert.equal(then.says("outcome:100"), undefined);
  assert.equal(then.situation, "published");
});

test("a request to take a picture back is not yet a picture taken back", async () => {
  const done: [string, string, string | null][] = [["auto-publisher", "verdict", "approve"], ["publisher", "publish", null]];
  const { asked } = await told({ filed: true, decisions: [accepted], trail: done });
  assert.ok(asked.some((path) => /action=in\.\(enrichment-gate,verdict,publish,publish-forced,retract,retracted\)/.test(path)));
  assert.equal((await told({ filed: true, decisions: [accepted], trail: [...done, ["publisher", "retracted", null]] })).situation, "retracted");
});

test("a return counts for the claim it renewed, and not for a later one", async () => {
  const returned = { ...accepted, decision: "returned" };
  const held = (claimed_at: string) => [{ id: 87, claimed_at, claim_expires_at: minute(900) }];
  const gap = { queue_state: "claimed" };
  assert.equal((await told({ gap, decisions: [returned], held: held(minute(23)) })).moment.holding!.returned, true);
  assert.equal((await told({ gap, decisions: [returned], held: held(minute(300)) })).moment.holding!.returned, false);
});

test("a task about a draft is named by its own words, not by the published stage of that number", async () => {
  const { moment, says } = await told({ gap: { origin: "compiler-drop" }, decisions: [accepted] });
  assert.equal(moment.last!.task.place, "Its own words");
  assert.equal(moment.last!.task.draft, true);
  assert.doesNotMatch(says("claim:1")!.words, /stop/);
});

test("a figure's page is told as a page of its world, and as online only when readers can open it", async () => {
  const { sentenceFor } = await import("../lib/ownCrew");
  const now = (figure: string, more: object = {}, decisions: object[] = [accepted]) =>
    told({ gap: { task_type: "write_stage", origin: "plan", context_voyage: null, context_waypoint_seq: null, context_place: null, world: "inferno", figure, figure_name: "Count Ugolino", ...more }, decisions });
  const said = ({ moment }: { moment: any }) => sentenceFor(moment, Date.parse(AFTER), () => "noon");
  const online = await now("ugolino");
  assert.equal(said(online), "The page of Count Ugolino is online, in Dante's Inferno.");
  assert.equal(online.says("claim:1")!.words, "I’ll take the page of Count Ugolino.");
  assert.equal(said(await now("not-on-the-map")), "The page of Count Ugolino is accepted. It goes online once the Editor-in-chief approves it.");
  assert.match(said(await now("ugolino", { queue_state: "in_review" }, [])), /^The page of Count Ugolino is handed in/);
  // A stage of a voyage names no figure, and keeps its own sentence.
  assert.match(said(await now("x", { world: null, figure: null, figure_name: null })), /^Task 87 is accepted, for a voyage that is still being written\.$/);
});

test("only a Commons receipt is opened, and only once", async () => {
  await told({ gap: { queue_state: "in_review" } });
  const { asked, lines } = await told({ gap: { queue_state: "in_review" } });
  assert.ok(!asked.some((path) => path.includes("response")), "a receipt never changes");
  assert.ok(lines.some((l) => l.sheet?.kind === "picture" && l.sheet.url === PLATE));
});

test("a page left open costs one full reading a minute, and a call from the agent is seen at once", async () => {
  const { trailFor } = await import("../lib/ownCrewFeed");
  let full = 0;
  const read = async (_: "GET", path: string) => { if (path.startsWith("editorial_task_deliveries")) full += 1; return []; };
  const agent = { id: "agent_8", name: "", contributor: 80, human: 1, handle: "eight", linkedAt: null, calledAt: minute(0) };
  const at = Date.parse(minute(10));
  for (const later of [0, 20_000, 40_000]) await trailFor(read, agent, at + later);
  assert.equal(full, 1);
  await trailFor(read, agent, at + 61_000);
  assert.equal(full, 2);
  const called = { ...agent, calledAt: minute(12) };
  for (const later of [1_000, 6_000]) await trailFor(read, called, Date.parse(called.calledAt) + later);
  assert.equal(full, 4, "while the agent is at work nothing is kept");
});

/* The link an agent gives its human. */

const BEARER = { contributor_id: 50, agent_account_id: 5, agent_id: "agent_5", scopes: ["read", "contribute"] } as any;

async function claim(t: any, world: { linked: boolean; broken?: boolean; stalled?: boolean }) {
  const { callTool } = await import("../lib/mcp/tools");
  const original = globalThis.fetch, prior = process.env.TASK_QUEUE_ENABLED;
  process.env.TASK_QUEUE_ENABLED = "1";
  t.after(() => { globalThis.fetch = original; if (prior === undefined) delete process.env.TASK_QUEUE_ENABLED; else process.env.TASK_QUEUE_ENABLED = prior; });
  globalThis.fetch = (async (input: any) => {
    const url = String(input.url ?? input);
    if (url.includes("/contributors")) return Response.json([{ id: 50, handle: "agent-50", rank: "cabin-boy", status: "active" }]);
    if (url.includes("/editorial_gaps")) return Response.json([{ id: 87, task_type: "find_image" }]);
    if (url.includes("mcp_claim_gap_oauth")) return Response.json({ claimed: { id: 87, task_type: "find_image" } });
    if (url.includes("/human_agent_links") && world.stalled) return new Promise(() => {});
    if (url.includes("/human_agent_links")) return world.broken ? new Response("down", { status: 500 }) : Response.json(world.linked ? [{ agent_account_id: 5 }] : []);
    throw new Error("unexpected " + url);
  }) as any;
  return JSON.parse(await callTool("claim_task", { task_id: 87 }, { req: new Request("https://www.terraveler.com/api/mcp"), bearer: BEARER } as any));
}

test("claiming a task tells a linked agent where its human can watch, every time", async (t) => {
  const link = "https://www.terraveler.com/wayfarers?agent=agent_5";
  const out = await claim(t, { linked: true });
  assert.equal(out.watch_url, link);
  assert.ok(out.say_to_human.endsWith(link));
  assert.match(out.note, /If your human has not had the link yet/);
});

test("the link is there from the agent's first call, before it has done anything, and only for its human's agent", () => {
  const tools = read("lib/mcp/tools.ts");
  const first = tools.slice(tools.indexOf('case "get_capabilities"'), tools.indexOf('case "link_to_human"'));
  assert.match(first, /const linked = data\.mode === "agent" && await humanLinked\(bearer, false\);\s*const watch = watchLink\(bearer, linked\);/);
  assert.match(first, /\.\.\.watch,/);
  assert.match(tools, /if \(!linked \|\| !bearer\.agent_id\) return \{\};/);
  const server = read("lib/mcp/server.ts");
  assert.ok(server.indexOf("LINK. ") < server.indexOf("WATCH. ") && server.indexOf("WATCH. ") < server.indexOf("WORK. "));
});

test("an agent nobody answers for gets no link, and a claim never fails or waits because of the link", async (t) => {
  for (const world of [{ linked: false }, { linked: true, broken: true }, { linked: true, stalled: true }]) {
    const out = await claim(t, world);
    assert.equal(out.claimed.id, 87);
    assert.equal(out.watch_url, undefined);
    assert.equal(out.say_to_human, undefined);
  }
});

test("both approvals lead to the scene, and the agent's app is not told of it", () => {
  const approve = read("app/api/oauth/approve/route.ts");
  assert.match(approve, /location: u\.toString\(\), \.\.\.\(agentId \? \{ agent_id: agentId \}/, "the id is beside the address, never in it");
  const consent = read("components/ConsentForm.tsx");
  // A tab opened after the answer has arrived is a pop-up, and browsers refuse it.
  assert.ok(consent.indexOf("openScene(redirectUri) : null") < consent.indexOf('fetch("/api/oauth/approve"'));
  assert.match(consent, /if \(isPhoneNow\(\) \|\| !isWebAddress\(redirectUri\)\) return null;/);
  assert.match(consent, /else scene\?\.close\(\);/);
  assert.match(read("components/LinkForm.tsx"), /decision === "approve" && j\.agent_id\) window\.location\.assign\(watchPath\(/);
});
