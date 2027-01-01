// An approved voyage opens to its Scribes by itself (lib/voyageOpening.ts), only where it is switched on.
import test from "node:test";
import assert from "node:assert/strict";
import { namedArticles, openApprovedVoyages, openingDailyCap, openingTopics, orientVoyage, planOpening, voyageSlug } from "../lib/voyageOpening";

const ROUTE = { kind: "space", sources: [{ url: "https://en.wikisource.org/wiki/P", title: "Pioneer Odyssey" }],
  stops: [{ place: "Cape Canaveral", date: "1972-03-03", sources: [1] }, { place: "The asteroid belt" }, { place: "Jupiter", modern_name: "Jupiter", date: "1973-12-04" }] };

test("the switch: unset or mistyped opens nothing", () => {
  for (const bad of [undefined, "", " ", "0", "1;2", "ALL", "21,x"]) assert.deepEqual(openingTopics(bad), [], String(bad));
  assert.equal(openingTopics("all"), null); assert.deepEqual(openingTopics("21, 22,21"), [21, 22]);
  assert.equal(openingDailyCap(undefined), 2); assert.equal(openingDailyCap("0"), 0); assert.equal(openingDailyCap("-1"), 2); assert.equal(openingDailyCap("99"), 20);
});

test("the address is one the database and the Publisher accept", () => {
  const at = (date?: string): any => [{ place: "x", ...(date && { date }) }];
  for (const [title, date, slug] of [["Pioneer 10: first to Jupiter", "1972-03", "pioneer-10-1972"], ["The Voyage of Ibn Faḍlān (921)", "921", "voyage-of-ibn-fadlan-921"], ["Stanley's march — 1887", "1887", "stanleys-march-1887"],
    ["1519", "1519", "voyage-1519"], ["鄭和", "1405", "voyage-1405"], ["Expedition 1887", "1887-01", "expedition-1887"], ["No date", undefined, "no-date"], [`${"very ".repeat(30)}long`, "1700", ""]] as const) {
    const s = voyageSlug(title, at(date)); if (slug) assert.equal(s, slug); assert.match(s, /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/); assert.ok(s.length <= 80);
  }
});

test("the route becomes stages, marked as proposed; what cannot be drawn waits with a reason", () => {
  const p: any = planOpening("Pioneer 10", ROUTE);
  assert.deepEqual([p.kind, p.body, p.stages.length], ["space", null, 3]);
  assert.match(p.stages[0].brief, /^As proposed, not verified\. .*Pioneer Odyssey/); assert.match(p.stages[1].brief, /Gap: the proposal names no source/); assert.ok( !("arrival_date" in p.stages[1]));
  assert.equal((planOpening("x", { kind: "earth", sources: [], stops: [{ place: "a", date: "921-05" }] }) as any).stages[0].arrival_date, "0921-05");
  assert.equal((planOpening("x", { kind: "surface", body: "The Moon", stops: [{ place: "a" }] }) as any).body, "moon");
  assert.match(String(planOpening("x", { kind: "surface", body: "Titan", stops: [{ place: "a" }] })), /no map of Titan/);
  assert.match(String(planOpening("x", { kind: "earth", stops: [{ place: "a", date: "-0300" }] })), /common era/);
  assert.match(String(planOpening("x", null)), /no route/); assert.match(String(planOpening("x", { kind: "dream", stops: [] })), /cannot be read/);
});

const ARTICLE = { consultation: { id: "r1" }, revision_id: 9, sections: [{ title: "Launch" }] };
const search = (...titles: string[]) => JSON.stringify({ candidates: titles.map((title) => ({ kind: "wikipedia", title, url: `https://en.wikipedia.org/wiki/${title.replace(/ /g, "_")}` })) });

function world(o: any = {}) {
  const calls: any[] = [], reads: string[] = [];
  const read = async (name: string, args: any) => { reads.push(name); return name === "search_sources" ? (o.search ?? search(args.subject)) : JSON.stringify(o.article ?? ARTICLE); };
  const sb = async (_m: string, q: string): Promise<any> => {
    if (q.startsWith("editorial_idea_dispatch?decision=eq.commission")) return [{ submission_id: 117, same: null }, { submission_id: 118, same: o.same ?? null }].filter((d) => d.submission_id > Number(/submission_id=gt\.(\d+)/.exec(q)![1])).slice(0, o.page ?? 1000);
    if (q.startsWith("editorial_topic_submissions?")) return [{ submission_id: 117, topic_id: 21 }, { submission_id: 118, topic_id: 22 }];
    if (q.startsWith("editorial_voyage_drafts?topic_id")) return (o.drafted ?? []).map((topic_id: number) => ({ topic_id }));
    if (q.startsWith("editorial_voyage_drafts?created_at")) return Array.from({ length: o.today ?? 0 }, (_, id) => ({ id }));
    if (q.startsWith("editorial_idea_dispatch?decision=eq.merge")) return [{ submission_id: 124, merge_into: 117 }];
    if (q.startsWith("submissions?")) return [{ id: 117, contributor_id: 1, status: o.status ?? "approved", title: "Pioneer 10", itinerary: null }, { id: 124, contributor_id: o.other ?? 1, status: "rejected", title: "Pioneer 10", itinerary: ROUTE }, { id: 118, contributor_id: 2, status: "approved", title: "Ibn Fadlan", itinerary: o.second ?? null }];
    if (q.startsWith("audit_log?")) return (o.ruled ?? [[117, "approve"], [124, "approve"], [118, "approve"]]).map(([submission_id, verdict]: any) => ({ submission_id, verdict }));
    if (q.startsWith("editorial_mcp_consultations?")) return o.kept ? [{ id: "r0", response: ARTICLE }] : [];
    throw new Error(q);
  };
  return { calls, reads, deps: { sb, read, carta: "0.12", rpc: async (n: string, a: any) => { calls.push([n, a]); if (o.fail) throw new Error("already published"); return { draft_id: 7, stages: 3 }; } } };
}
const run = (w: any, opts: any = {}) => openApprovedVoyages(w.deps, { topics: null, dailyCap: 2, ...opts });

test("an approved voyage opens once, from its own route or a merged proposal's", async () => {
  let w = world(), r = await run(w);
  assert.deepEqual(r.map((x) => [x.topic_id, x.draft_id ?? null]), [[21, 7], [22, null]]); assert.match(r[1].waiting!, /no route/);
  assert.equal(w.calls.length, 1); assert.equal(w.calls[0][1].p_voyage, "pioneer-10-1972"); assert.equal(w.calls[0][1].p_kind, "space");
  for (const [o, opts] of [[{ drafted: [21] }, {}], [{ status: "withdrawn" }, {}], [{ today: 2 }, {}], [{}, { topics: [22] }], [{}, { topics: [] }], [{}, { dailyCap: 0 }], [{}, { dryRun: true }]] as any[]) { w = world(o); await run(w, opts); assert.equal(w.calls.length, 0, JSON.stringify([o, opts])); }
  // the dispatcher's own "approved" is not the Editor-in-chief's; a stranger's merged route is not the proposer's
  w = world({ ruled: [] }); r = await run(w); assert.equal(w.calls.length, 0); assert.match(r[0].waiting!, /has not approved/);
  w = world({ ruled: [[117, "approve"], [124, "approve"], [124, "reject"]] }); await run(w); assert.equal(w.calls.length, 0);
  w = world({ other: 9 }); r = await run(w); assert.equal(w.calls.length, 0); assert.match(r[0].waiting!, /no route/);
  w = world({ ruled: [[124, "approve"]] }); await run(w); assert.equal(w.calls.length, 1);
  w = world({ fail: true }); r = await run(w); assert.match(r[0].waiting!, /already published/);
});

test("one voyage kept as two ideas opens once, whichever opens first", async () => {
  const two = { same: 117, second: ROUTE };
  let w = world(two), r = await run(w);
  assert.equal(w.calls.length, 1); assert.deepEqual([r[0].draft_id, r[1].draft_id], [7, undefined]); assert.match(r[1].waiting!, /project 21 already has this voyage/);
  w = world({ ...two, drafted: [21] }); await run(w, { topics: [22] }); assert.equal(w.calls.length, 0, "the other project counts even when the switch does not name it");
  w = world({ ...two, other: 9 }); r = await run(w); assert.deepEqual(w.calls.map((c) => c[1].p_topic_id), [22], "a first idea with no route does not hold back the second");
  w = world({ second: ROUTE }); await run(w); assert.equal(w.calls.length, 2, "two different voyages");
});

test("a title or a stop that is not plain text waits for a person", () => {
  const at = (place: string, modern_name?: string) => planOpening("x", { kind: "earth", stops: [{ place: "a" }, { place, ...(modern_name && { modern_name }) }] });
  for (const bad of ["Rome \u202Ex", "<b>Rome</b>", "Rome www.evil.example"]) { assert.equal(at(bad), "the name of stop 2 is not plain text"); assert.equal(at("b", bad), "the name of stop 2 is not plain text"); }
  assert.equal(planOpening("<i>x</i>", { kind: "earth", stops: [{ place: "a" }] }), "the title is not plain text");
  assert.equal(typeof at("Rio de la Plata", "鄭和"), "object");
});

test("nothing opens before its Wikipedia article is read and recorded", async () => {
  let w = world(), r = await run(w);
  assert.deepEqual(w.reads, ["search_sources", "get_wikipedia_outline"]);
  for (const s of w.calls[0][1].p_stages) assert.match(s.brief, /wikipedia\.org\/wiki\/Pioneer_10 \(revision 9\)/);
  for (const [o, why] of [[{ search: search("Pioneer program", "Pioneer 11") }, /no Wikipedia article is certain/], [{ search: search() }, /no Wikipedia article is certain/], [{ search: "ERROR: down" }, /could not be looked for: down/],
    [{ article: { ...ARTICLE, consultation: null } }, /not recorded/], [{ article: { ...ARTICLE, sections: [] } }, /too thin/]] as any[]) {
    w = world(o); r = await run(w); assert.equal(w.calls.length, 0); assert.match(r[0].waiting!, why);
  }
  w = world(); await run(w, { dryRun: true }); assert.deepEqual(w.reads, [], "a dry run records nothing");
  w = world({ fail: true, kept: true }); r = await run(w); assert.deepEqual(w.reads, ["search_sources"], "a recent receipt is used again"); assert.equal(r[0].orientation!.receipt, "r0");
  w = world({ article: { ...ARTICLE, text: "Endurance may refer to: a ship" } }); r = await run(w); assert.match(r[0].waiting!, /list of meanings/);
});

const wiki = (...pages: string[]) => [null, { ...ROUTE, sources: pages.map((p) => ({ url: `https://en.wikipedia.org/wiki/${p}`, title: p })) }];
test("the article a proposal names is used only when it can be the voyage's own", async () => {
  const at = (title: string, ...pages: string[]) => namedArticles(title, wiki(...pages)).map((u) => u.split("/wiki/")[1]);
  assert.deepEqual(at("Pioneer 10: first to Jupiter", "Cape_Canaveral", "Jupiter", "Pioneer_10"), ["Pioneer_10", "Jupiter"]);
  for (const bad of ["User:Mallory/Pioneer_10", "Talk:Pioneer_10", "Draft:Pioneer_10", "User%3APioneer_10", "Pioneer_(disambiguation)", "First_Voyage"]) assert.deepEqual(at("Pioneer 10, the first voyage", bad), [], bad);
  assert.deepEqual(at("A Space Odyssey", "2001:_A_Space_Odyssey"), ["2001:_A_Space_Odyssey"]);
  const orient = (pages: string[], read: any) => orientVoyage("Pioneer 10: first to Jupiter", wiki(...pages), { sb: async () => [], read });
  const asked: string[] = [], read = async (n: string, a: any) => { asked.push(a.url ?? a.subject); if (/Typo/.test(a.url ?? "")) throw new Error("missing"); return n === "search_sources" ? search("Pioneer 10") : JSON.stringify(ARTICLE); };
  assert.equal((await orient(["Pioneer_10_Typo", "Pioneer_10"], read) as any).url, "https://en.wikipedia.org/wiki/Pioneer_10"); assert.equal(asked.length, 2, "a wrong address does not stop the next one");
  asked.length = 0; assert.equal((await orient([], read) as any).revision, 9); assert.equal(asked[0], "Pioneer 10", "looked for without its subtitle");
});

test("a source is named whole in the brief, or not at all", () => {
  const sources = ["a", "b", "c"].map((c) => ({ url: `https://example.org/${c.repeat(180)}`, title: c }));
  const p: any = planOpening("x", { kind: "earth", sources, stops: [{ place: "a", sources: [1, 2, 3] }] }, { url: `https://en.wikipedia.org/wiki/${"x".repeat(150)}`, revision: 1, receipt: "r" });
  const brief: string = p.stages[0].brief; assert.ok(brief.length <= 600); assert.ok(brief.endsWith("a".repeat(180))); assert.ok(!brief.includes("bb"));
});

test("a round reads a few articles, not always for the same voyages", async () => {
  const ids = Array.from({ length: 20 }, (_, i) => i + 1), started = (at: number) => { const asked: string[] = []; return openApprovedVoyages({ carta: "0.12", now: () => new Date(at), rpc: async () => { throw new Error("no"); },
    read: async (_n, a) => { asked.push(String(a.subject)); return search(); },
    sb: async (_m, q) => q.startsWith("editorial_idea_dispatch?decision=eq.commission") ? (q.includes("gt.0&") ? ids.map((submission_id) => ({ submission_id })) : []) : q.startsWith("editorial_topic_submissions?") ? ids.map((n) => ({ submission_id: n, topic_id: n }))
      : q.startsWith("submissions?") ? ids.map((id) => ({ id, contributor_id: 1, status: "approved", title: `Ship ${id}`, itinerary: ROUTE })) : q.startsWith("audit_log?") ? ids.map((n) => ({ submission_id: n, verdict: "approve" })) : [] },
    { topics: null, dailyCap: 2 }).then(() => asked); };
  const one = await started(0), two = await started(6 * 600_000); assert.equal(one.length, 6); assert.equal(two.length, 6); assert.notDeepEqual(one, two);
});

test("later proposals are not hidden behind a full first page", async () => {
  const w = world({ page: 1, second: ROUTE }); await run(w); assert.deepEqual(w.calls.map((c) => c[1].p_topic_id), [21, 22]);
});
