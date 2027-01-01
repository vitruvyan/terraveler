// An approved voyage opens to its Scribes by itself (lib/voyageOpening.ts), only where it is switched on.
import test from "node:test";
import assert from "node:assert/strict";
import { openApprovedVoyages, openingDailyCap, openingTopics, planOpening, voyageSlug } from "../lib/voyageOpening";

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
  assert.match(p.stages[0].brief, /^As proposed, not verified\. .*Pioneer Odyssey/); assert.ok(!("brief" in p.stages[1]) && !("arrival_date" in p.stages[1]));
  assert.equal((planOpening("x", { kind: "earth", sources: [], stops: [{ place: "a", date: "921-05" }] }) as any).stages[0].arrival_date, "0921-05");
  assert.equal((planOpening("x", { kind: "surface", body: "The Moon", stops: [{ place: "a" }] }) as any).body, "moon");
  assert.match(String(planOpening("x", { kind: "surface", body: "Titan", stops: [{ place: "a" }] })), /no map of Titan/);
  assert.match(String(planOpening("x", { kind: "earth", stops: [{ place: "a", date: "-0300" }] })), /common era/);
  assert.match(String(planOpening("x", null)), /no route/); assert.match(String(planOpening("x", { kind: "dream", stops: [] })), /cannot be read/);
});

function world(o: any = {}) {
  const calls: any[] = [];
  const sb = async (_m: string, q: string): Promise<any> => {
    if (q.startsWith("editorial_idea_dispatch?decision=eq.commission")) return [{ submission_id: 117, same: null }, { submission_id: 118, same: o.same ?? null }];
    if (q.startsWith("editorial_topic_submissions?")) return [{ submission_id: 117, topic_id: 21 }, { submission_id: 118, topic_id: 22 }];
    if (q.startsWith("editorial_voyage_drafts?topic_id")) return (o.drafted ?? []).map((topic_id: number) => ({ topic_id }));
    if (q.startsWith("editorial_voyage_drafts?created_at")) return Array.from({ length: o.today ?? 0 }, (_, id) => ({ id }));
    if (q.startsWith("editorial_idea_dispatch?decision=eq.merge")) return [{ submission_id: 124, merge_into: 117 }];
    if (q.startsWith("submissions?")) return [{ id: 117, contributor_id: 1, status: o.status ?? "approved", title: "Pioneer 10", itinerary: null }, { id: 124, contributor_id: o.other ?? 1, status: "rejected", title: "Pioneer 10", itinerary: ROUTE }, { id: 118, contributor_id: 2, status: "approved", title: "Ibn Fadlan", itinerary: o.second ?? null }];
    if (q.startsWith("audit_log?")) return (o.ruled ?? [[117, "approve"], [124, "approve"], [118, "approve"]]).map(([submission_id, verdict]: any) => ({ submission_id, verdict }));
    throw new Error(q);
  };
  return { calls, deps: { sb, carta: "0.12", rpc: async (n: string, a: any) => { calls.push([n, a]); if (o.fail) throw new Error("already published"); return { draft_id: 7, stages: 3 }; } } };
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
