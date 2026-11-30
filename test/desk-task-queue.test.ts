import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
process.env.EDITOR_EMAIL = "editor@example.com";
process.env.POSTGREST_URL = "https://data.invalid";
process.env.POSTGREST_SERVICE_KEY = "fixture";
process.env.SUPABASE_AUTH_URL = "https://auth.invalid";
process.env.SUPABASE_AUTH_KEY = "fixture";

import { readTopicTaskQueue, readHumanQueueCounts, readTriageFor, shapeDeskTasks } from "../lib/deskTaskQueue";
import { TaskQueuePanel } from "../components/desk/TaskQueuePanel";
import TriageCard from "../components/desk/TriageCard";
import { PendingSourceProposals, isItemOnlyHost } from "../components/desk/SourceGovernance";
import { contributorCredits } from "../lib/attributionCredits";

const ON = { TASK_QUEUE_ENABLED: "1" };
const NOW = Date.parse("2026-11-30T12:00:00Z");
const recorder = (answers: Record<string, any> = {}) => {
  const paths: string[] = [];
  const read = async (_m: string, path: string) => { paths.push(path); const k = Object.keys(answers).find(x => path.startsWith(x)); return k ? answers[k] : []; };
  return { paths, read };
};

test("flag off: the task queue helpers read nothing", async () => {
  const r = recorder();
  assert.equal(await readTopicTaskQueue(14, r.read, {}), null);
  assert.equal(await readHumanQueueCounts(r.read, {}), null);
  assert.equal(await readTriageFor([1, 2], r.read, {}), null);
  assert.deepEqual(r.paths, []);
});

test("flag off: projects and submissions keep their old shape and issue no new query", async () => {
  const { readEditorialProject } = await import("../lib/editorialProjects");
  const seen: string[] = [];
  const read = async (_m: string, path: string) => { seen.push(path);
    if (path.startsWith("editorial_topics?")) return [{ id: 14, topic_key: "k", title: "t", objective: "o" }];
    return []; };
  delete process.env.TASK_QUEUE_ENABLED;
  const project: any = await readEditorialProject(14, read);
  assert.equal("task_queue" in project, false);
  assert.ok(!seen.some(p => /editorial_gaps|editorial_task_deliveries|editorial_task_decisions|editorial_proposal_triage|agent_accounts/.test(p)));
});

test("flag on: a topic's tasks carry the spec labels, lease, awaiting-source link and fallback copy", async () => {
  const rows = [
    { id: 1, title: "Find a source for Castries", task_type: "find_source", queue_state: "claimed", claimed_by: "pelican", claim_expires_at: "2026-12-01T00:00:00Z", contract: { voyage: "boussole-1785", waypoint_seq: 3, place: "Castries" }, topic_id: 14 },
    { id: 2, title: "x", task_type: "find_source", queue_state: "claimed", claim_expires_at: "2026-11-29T00:00:00Z", contract: {}, topic_id: 14 },
    { id: 3, title: "y", task_type: "find_source", queue_state: "awaiting_source_approval", contract: {}, topic_id: 14 },
    { id: 4, title: "z", task_type: "find_source", queue_state: "fallback", created_at: "2026-11-20T00:00:00Z", fallback_after: "2026-11-23T00:00:00Z", contract: {}, topic_id: 14 },
    { id: 5, title: "w", task_type: "extract_passage", queue_state: "assigned", requested_agent_account_id: 9, offer_expires_at: "2026-12-02T00:00:00Z", contract: {}, topic_id: 14 },
    { id: 6, title: "flagged", task_type: "extract_passage", queue_state: "delivered", contract: {}, topic_id: 14 },
  ];
  const deliveries = [
    { id: 30, gap_id: 3, source_proposal_id: 77, check_passed: true, check_result: { findings: [] }, created_at: "2026-11-29T00:00:00Z" },
    { id: 31, gap_id: 6, check_passed: true, check_result: { findings: [{ code: "span_injection_pattern", severity: "note", message: "AGENT TEXT" }] }, evidence: { secret: "agent typed" }, created_at: "2026-11-29T00:00:00Z" },
  ];
  const r = recorder({ "editorial_gaps?topic_id=eq.14": rows, "editorial_task_deliveries?": deliveries, "source_proposals?": [{ id: 77, target_url: "https://archive.org/details/abc" }], "agent_accounts?": [{ id: 9, public_id: "voyager-nine" }] });
  const q: any = await readTopicTaskQueue(14, r.read, ON, NOW);
  const byId = (id: number) => q.tasks.find((t: any) => t.id === id);
  assert.equal(byId(1).state_label, "In hand"); assert.equal(byId(1).held_by, "pelican"); assert.equal(byId(1).place, "Castries");
  assert.equal(byId(2).state_label, "Open", "an expired lease reads as open");
  assert.deepEqual(byId(3).awaiting_source, { proposal_id: 77, label: "archive.org" });
  assert.equal(byId(4).fallback.hours, 72);
  assert.equal(byId(5).state_label, "Offered to voyager-nine");
  assert.equal(byId(6).needs_human, true); assert.deepEqual(byId(6).deliveries[0].codes, ["span_injection_pattern"]);
  assert.ok(r.paths.every(p => !/evidence[,&]|,evidence/.test(p.replace("select=", "select=,"))), "delivery evidence is never selected");
  assert.doesNotMatch(JSON.stringify(q), /AGENT TEXT|agent typed/);
  const html = renderToStaticMarkup(React.createElement(TaskQueuePanel, { queue: q, topicId: 14 }));
  for (const h of ["Task", "Waypoint", "State", "Held by", "Lease ends", "Evidence"]) assert.match(html, new RegExp(`<th scope="col">${h}</th>`));
  assert.match(html, /Waiting for you \(1\)/);
  assert.match(html, /This stop’s source is waiting for your decision: archive\.org\. Approve the item, not the whole site\./);
  assert.match(html, /href="\/desk\?tab=sources&amp;sub=pending#source-proposal-77"/);
  assert.match(html, /No agent delivered within 72 hours\. The next plan version will include it\./);
  assert.match(html, /Needs a source the internal corpus does not hold\./);
});

test("flag on but migrations missing: the panel reports it and does not throw", async () => {
  const q: any = await readTopicTaskQueue(14, async () => { throw new Error("400"); }, ON, NOW);
  assert.match(q.error, /could not be read/);
  assert.match(renderToStaticMarkup(React.createElement(TaskQueuePanel, { queue: q, topicId: 14 })), /role="alert"/);
});

test("banner counts accepted waypoints newer than the last compile", async () => {
  const rows = [
    { id: 1, title: "a", task_type: "find_source", queue_state: "accepted", accepted_delivery_id: 10, contract: { voyage: "v-1", waypoint_seq: 1 }, topic_id: 1 },
    { id: 2, title: "b", task_type: "find_source", queue_state: "accepted", accepted_delivery_id: 11, contract: { voyage: "v-1", waypoint_seq: 2 }, topic_id: 1 },
  ];
  const r = recorder({ "editorial_gaps?": rows, "editorial_task_deliveries?": [{ id: 10, gap_id: 1 }, { id: 11, gap_id: 2 }],
    "editorial_task_decisions?": [{ delivery_id: 10, decision: "accepted", created_at: "2026-11-01T00:00:00Z" }, { delivery_id: 11, decision: "accepted", created_at: "2026-11-28T00:00:00Z" }],
    "contributors?": [{ id: 5 }], "submissions?": [{ target_voyage: "v-1", created_at: "2026-11-15T00:00:00Z" }] });
  const q: any = await readTopicTaskQueue(1, r.read, ON, NOW);
  assert.equal(q.new_evidence, 1);
  const html = renderToStaticMarkup(React.createElement(TaskQueuePanel, { queue: q, topicId: 1 }));
  assert.match(html, /New evidence for 1 waypoint since the last compile\. Compile again to see what it changes\./);
  assert.match(html, /Compile again \(dry run\)/);
});

test("triage card reads as the spec says and keeps the checks shut", () => {
  const html = renderToStaticMarkup(React.createElement(TriageCard, { triage: { outcome: "needs_sources", triager: "deterministic-triage", created_at: null, checks: { sources: { hit: true } },
    reasons: [["info", "passed_deterministic_checks", "No source named."]] } }));
  assert.match(html, /Triaged by deterministic-triage: Needs sources<\/strong> — No source named\./);
  assert.match(html, /<details>/); assert.doesNotMatch(html, /<details open/);
});

test("archive.org proposals offer item-level clearance only; nothing changes without the flag", () => {
  assert.equal(isItemOnlyHost("https://archive.org/details/x"), true);
  assert.equal(isItemOnlyHost("https://www.gutenberg.org/ebooks/1"), false);
  assert.equal(isItemOnlyHost("https://example.org/a", { host_pattern: "example.org", trust_mode: "item_verified", status: "active", last_decision: null }), true);
  const proposal = { id: 5, target_url: "https://archive.org/details/x", proposed_by_actor_type: "agent", proposed_by_actor_id: 1, endpoint_id: null,
    source_proposal_intents: [{ voyage: null, waypoint: null, region: null, person: null, reason: "r", suggested_trust_mode: "domain_trusted", suggested_rights_class: null }] };
  const on = renderToStaticMarkup(React.createElement(PendingSourceProposals, { proposals: [proposal], busy: false, itemOnlyAffordance: true }));
  assert.doesNotMatch(on, /value="domain_trusted"/); assert.doesNotMatch(on, /value="collection_trusted"/);
  assert.match(on, /value="item_verified"/); assert.match(on, /Approving\s+clears this item only/);
  const off = renderToStaticMarkup(React.createElement(PendingSourceProposals, { proposals: [proposal], busy: false }));
  assert.match(off, /value="domain_trusted"/); assert.doesNotMatch(off, /cleared one item at a time/);
});

test("attribution renders contributor roles with English labels and ignores other agents", () => {
  const out = contributorCredits([{ role: "contributor:find_source", agent_key: "pelican", model: "m" }, { role: "writer", agent_key: "w" }, { role: "contributor:extract_passage", agent_key: "" }]);
  assert.deepEqual(out, [{ role: "contributor:find_source", label: "Found a source", agent_key: "pelican", model: "m" }]);
  assert.deepEqual(contributorCredits(undefined), []);
});

test("publicDelivery reads finding severity as the delivery check writes it, and still accepts level", async () => {
  const { publicDelivery } = await import("../lib/taskQueue");
  const out = publicDelivery({ id: 1, check_version: "v", check_passed: true, check_result: { findings: [
    { code: "span_injection_pattern", severity: "note", message: "never exposed" }, { code: "old_style", level: "fail" }] } });
  assert.deepEqual(out.findings, [{ level: "note", code: "span_injection_pattern" }, { level: "fail", code: "old_style" }]);
});
