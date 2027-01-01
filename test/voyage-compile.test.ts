// An accepted voyage draft becomes one new-voyage submission (lib/voyageCompile.ts), and the Publisher can assemble it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compileVoyage, submitAcceptedDrafts } from "../lib/voyageCompile";
import { CARTA_VERSION } from "../lib/carta";

const CID = "11111111-1111-4111-8111-111111111111", SHA = "a".repeat(64), URL_OK = "https://en.wikisource.org/wiki/Voyage";
const passage = (text: string, rights_class = "public_domain", url = URL_OK) => ({ consultation_id: CID, url, title: "Voyage", text, start_offset: 0, length: text.length, source_offset: 0, source_response_sha256: SHA, rights_class });
const para = (text: string, ...passages: any[]) => ({ kind: "draft-paragraph", text, passages });
const stage = (seq: number, place: string, date: string, ...ps: any[]) => ({ agent_key: "ag_1", model: "kimi", contract: { waypoint_seq: seq, place_historical: place, place_modern: null },
  items: [...ps, { kind: "draft-facts", facts: { arrival_date: date, latitude: -17.6, longitude: -149.4, confidence: "certain" } }] });
const page = () => ({ agent_key: "ag_1", model: "kimi", contract: { waypoint_seq: 0, part: "voyage" }, items: [para("The voyage in brief.", passage("we sailed")), para("What followed.", passage("we sailed")),
  { kind: "draft-facts", facts: { navigator: "Anna Test", evidence_basis: "contemporary-journal", what_was_lost: "The crew's own letters are lost." } }] });
const input = (over: any = {}): any => ({ draft_id: 3, topic_id: 5, voyage: "test-voyage-1768", title: "A test voyage", carta: CARTA_VERSION, ideator: "anna", receipts: { [CID]: SHA }, review: { id: 9, reviewer: "terraveler-reviewer" },
  parts: [stage(2, "Taïti", "1768-04-06", para("They wrote “we anchored”.", passage("a calm night"), passage("we anchored at TAITI")), para("Then more.", passage("a calm night"))), page(), stage(1, "Brest", "1766-12", para("They left.", passage("we left Brest")))], ...over });

test("stages in order, prose whole, the excerpt names the place, one reference per source", () => {
  const { payload, problems } = compileVoyage(input());
  assert.deepEqual(problems, []);
  assert.deepEqual(payload.waypoints.map((w: any) => w.place_historical), ["Brest", "Taïti"]);
  assert.equal(payload.waypoints[1].claims[0].text, "They wrote “we anchored”.\n\nThen more.");
  assert.equal(payload.waypoints[1].claims[0].evidence.excerpt, "we anchored at TAITI");
  assert.equal(payload.references.length, 1); assert.equal(payload.meta.ideator, "anna");
  assert.equal(payload.voyage.summary, "The voyage in brief."); assert.equal(payload.voyage.ships, null);
});

test("what cannot stand is reported, and an unclear licence keeps its excerpt brief", () => {
  assert.match(compileVoyage(input({ parts: [stage(1, "Brest", "1766", para("x", passage("Brest")))] })).problems[0], /opening page/);
  assert.match(compileVoyage(input({ receipts: {} })).problems.join(), /receipt of .* is missing/);
  const long = `Brest ${"word ".repeat(100)}`.trim();
  const { payload, problems } = compileVoyage(input({ parts: [page(), stage(1, "Brest", "1766", para("x", passage(long, "cc_by_sa")))] }));
  assert.deepEqual(problems, []); assert.equal(payload.waypoints[0].claims[0].evidence.license, "unknown");
  assert.equal(payload.waypoints[0].claims[0].evidence.excerpt.split(" ").length, 80);
  const cjk = compileVoyage(input({ parts: [page(), stage(1, "Brest", "1766", para("x", passage("船".repeat(152), "cc_by_sa")))] }));
  assert.deepEqual(cjk.problems, []); assert.equal(cjk.payload.waypoints[0].claims[0].evidence.excerpt.length, 80);
  assert.match(compileVoyage(input({ parts: [page(), stage(1, "Brest", "1766", para("x", passage("Brest", "public_domain", "https://blog.example.com/x")))] })).problems.join(), /not whitelisted/);
});

// orchestration/test_publisher.py runs this same payload through the whole Publisher graph.
test("the payload is the one the Publisher's own test publishes", () => {
  const file = join(__dirname, "../orchestration/fixtures/voyage_draft_payload.json"), { payload } = compileVoyage(input());
  if (process.env.UPDATE_FIXTURE === "1") writeFileSync(file, JSON.stringify(payload, null, 1) + "\n");
  const stored = JSON.parse(readFileSync(file, "utf8")); stored.meta.carta_version = CARTA_VERSION;
  assert.deepEqual(stored, JSON.parse(JSON.stringify(payload)));
});

function world(o: { answer?: any; lost?: boolean } = {}) {
  const rpcs: any[] = [], p = input();
  const parts = p.parts.map((x: any, i: number) => ({ ...x, id: i + 1 }));
  return { rpcs, deps: { carta: CARTA_VERSION, rpc: async (n: string, a: any) => { rpcs.push([n, a]); return o.answer ?? { submission_id: 44 }; },
    sb: async (_m: string, q: string): Promise<any> => {
      if (q.startsWith("editorial_voyage_drafts?")) return [{ id: 3, topic_id: 5, voyage: p.voyage, title: p.title, proposer_contributor_id: 1 }];
      if (q.startsWith("editorial_gaps?")) return parts.map((x: any) => ({ contract: x.contract, accepted_delivery_id: x.id }));
      if (q.startsWith("editorial_task_deliveries?")) return parts.slice(o.lost ? 1 : 0).map((x: any) => ({ id: x.id, contributor_id: 1, declared_model: "kimi", evidence: { items: x.items }, mcp_consultation_ids: [CID] }));
      if (q.startsWith("agent_accounts?")) return [{ contributor_id: 1, public_id: "ag_1" }];
      if (q.startsWith("editorial_mcp_consultations?")) return [{ id: CID, response_sha256: SHA }];
      if (q.startsWith("contributors?")) return [{ handle: q.includes("id=eq.1&") ? "anna" : "terraveler-reviewer" }];
      return [{ id: 9, reviewer_contributor_id: 2 }]; } } };
}
test("accepted drafts are sent once each; a dry run sends nothing; a problem is reported, not dropped", async () => {
  let w = world(); assert.equal((await submitAcceptedDrafts(w.deps))[0].submission_id, 44);
  assert.equal(w.rpcs[0][0], "editorial_submit_voyage_draft"); assert.match(w.rpcs[0][1].p_fingerprint, /^[0-9a-f]{64}$/); assert.equal(w.rpcs[0][1].p_payload.meta.ideator, "anna");
  w = world(); assert.ok((await submitAcceptedDrafts(w.deps, { dryRun: true }))[0].payload); assert.equal(w.rpcs.length, 0);
  w = world({ lost: true }); assert.match((await submitAcceptedDrafts(w.deps))[0].problems![0], /no accepted delivery/); assert.equal(w.rpcs.length, 0);
  w = world({ answer: { error: "already published" } }); assert.match((await submitAcceptedDrafts(w.deps))[0].problems![0], /already published/);
});
