import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  TASK_QUEUE_TOOLS, TASK_QUEUE_TOOL_NAMES, effectiveState, getTask, listTasks, parseTaskFilters,
  publicContract, shapeTask, taskEligibility, taskQueueEnabled, withTasks, type TaskViewer,
} from "../lib/taskQueue";

const route = readFileSync(join(__dirname, "../app/api/mcp/route.ts"), "utf8");
const NOW = Date.parse("2026-12-01T12:00:00Z");
const future = "2026-12-02T12:00:00Z";
const past = "2026-11-30T12:00:00Z";
const viewer: TaskViewer = { rank: "novice", heldClaims: 0, limit: 2, agentAccountId: 7 };

function withFlag<T>(value: string | undefined, fn: () => T): T {
  const prev = process.env.TASK_QUEUE_ENABLED;
  if (value === undefined) delete process.env.TASK_QUEUE_ENABLED; else process.env.TASK_QUEUE_ENABLED = value;
  try { return fn(); } finally {
    if (prev === undefined) delete process.env.TASK_QUEUE_ENABLED; else process.env.TASK_QUEUE_ENABLED = prev;
  }
}

test("flag is off unless exactly '1'", () => {
  for (const v of [undefined, "", "0", "true", "yes"]) assert.equal(withFlag(v, () => taskQueueEnabled()), false);
  assert.equal(withFlag("1", () => taskQueueEnabled()), true);
});

test("flag off: tools are not in the static catalogue and list_gaps is untouched", () => {
  const defs = route.slice(route.indexOf("const TOOL_DEFINITIONS"), route.indexOf("const TOOLS = TOOL_DEFINITIONS"));
  assert.equal(/name:\s*["'](list_tasks|get_task)["']/.test(defs), false);
  // tools/list appends them only behind the flag
  assert.match(route, /tools: taskQueueEnabled\(\) \? \[\.\.\.PUBLIC_TOOLS, \.\.\.TASK_QUEUE_TOOLS\] : PUBLIC_TOOLS/);
  // a call is refused before any switch case when the flag is off
  assert.match(route, /TASK_QUEUE_TOOL_NAMES\.has\(name\) && !taskQueueEnabled\(\)\) return TASK_QUEUE_DISABLED_MESSAGE/);
  // list_gaps: the legacy select is not widened, and the new query sits behind the flag
  assert.match(route, /if \(taskQueueEnabled\(\)\) \{\n\s+try \{ tasks = await listTasks\(sb, quotaState, \{\}\); \}/);
  assert.match(route, /"context_type,context_voyage,context_waypoint_seq,context_place,requested_agent_account_id"\);/);
  assert.match(route, /}, taskQueueEnabled\(\), tasks\), null, 2\)/);
  assert.deepEqual([...TASK_QUEUE_TOOL_NAMES].sort(), ["get_task", "list_tasks"]);
  for (const t of TASK_QUEUE_TOOLS) assert.equal(t.annotations.readOnlyHint, true);
});

test("withTasks leaves the list_gaps payload byte-identical when off, adds only `tasks` when on", () => {
  const legacy = {
    waypoints: [{ id: 1, eligible: true }], curated_gaps: [{ id: 1 }], voyage_completeness: [],
    your_standing: { rank: null }, recommended_next_action: "x", note: "n",
  };
  const before = JSON.stringify(legacy, null, 2);
  assert.equal(JSON.stringify(withTasks(legacy, false, [{ id: 9 }]), null, 2), before);
  assert.equal(JSON.stringify(withTasks(legacy, true, null), null, 2), before);
  const on: any = withTasks(legacy, true, [{ id: 9 }]);
  assert.deepEqual(Object.keys(on), [...Object.keys(legacy), "tasks"]);
  assert.equal(JSON.stringify({ ...on, tasks: undefined }, null, 2), before);
});

test("flag off: the backend is never queried", async () => {
  let calls = 0;
  const sb = async () => { calls++; return []; };
  await withFlag(undefined, async () => {
    await assert.rejects(listTasks(sb, viewer));
    await assert.rejects(getTask(sb, viewer, 1));
  });
  assert.equal(calls, 0);
});

test("eligibility mirrors the claim rules", () => {
  const open = { queue_state: "open", task_type: "find_source" };
  assert.equal(taskEligibility(open, viewer, NOW).eligible, true);
  assert.equal(taskEligibility(open, null, NOW).eligible, false); // anonymous
  assert.equal(taskEligibility(open, { ...viewer, heldClaims: 2 }, NOW).eligible, false); // quota full
  assert.match(taskEligibility(open, { ...viewer, heldClaims: 2 }, NOW).reason, /limit for rank 'novice' is 2/);
  // offers
  const offer = { queue_state: "assigned", requested_agent_account_id: 7, offer_expires_at: future };
  assert.deepEqual(
    [taskEligibility(offer, viewer, NOW).eligible, taskEligibility(offer, viewer, NOW).offered_to_you], [true, true]);
  const other = taskEligibility(offer, { ...viewer, agentAccountId: 8 }, NOW);
  assert.equal(other.eligible, false);
  assert.equal(other.reason, "reserved for a specific Voyager");
  // an expired offer is refused by the claim RPC, for everyone, whatever the state
  const lapsed = { ...offer, offer_expires_at: past };
  assert.equal(taskEligibility(lapsed, viewer, NOW).eligible, false);
  assert.equal(taskEligibility(lapsed, viewer, NOW).reason, "offer expired");
  assert.equal(taskEligibility({ queue_state: "open", offer_expires_at: past }, viewer, NOW).reason, "offer expired");
  // reserved open row (requested agent set) stays reserved
  assert.equal(taskEligibility({ queue_state: "open", requested_agent_account_id: 7 }, { ...viewer, agentAccountId: 8 }, NOW).eligible, false);
  // live claim, delivered, accepted: not claimable
  for (const s of ["claimed", "delivered", "in_review", "accepted", "fallback", "awaiting_source_approval"]) {
    const row = { queue_state: s, claim_expires_at: future };
    assert.equal(taskEligibility(row, viewer, NOW).eligible, false, s);
  }
  // expired lease and the `expired` state read as open
  assert.equal(effectiveState({ queue_state: "claimed", claim_expires_at: past }, NOW), "open");
  assert.equal(effectiveState({ queue_state: "expired" }, NOW), "open");
});

test("contract is an allowlist of public task data", () => {
  const out = publicContract({
    voyage: "magellan", waypoint_seq: 7, place_historical: "Caftries", language_hints: ["fr", "en"],
    search_guidance: "Search in the voyage's original language first", current: { lat: 14.01, lng: -60.99, x: 1 },
    plan_id: 5, work_item_id: "w1", result_id: 9, dossier_text: "INTERNAL", plan: { text: "INTERNAL" },
    place_modern: { nested: "INTERNAL" },
  });
  assert.deepEqual(out, {
    voyage: "magellan", waypoint_seq: 7, place_historical: "Caftries", language_hints: ["fr", "en"],
    search_guidance: "Search in the voyage's original language first", current: { lat: 14.01, lng: -60.99 },
  });
  assert.equal(JSON.stringify(out).includes("INTERNAL"), false);
  assert.deepEqual(publicContract(null), {});
  // review_evidence: the passage under review reaches the reviewer, allowlisted and flat.
  const rv = publicContract({ target_delivery_id: 1, stored_span: {
    url: "https://archive.org/x", text: "Arrival at Baie de Caftries", start_offset: 700, source_offset: 412000,
    find: "Castries", receipt_mode: "find", source_response_sha256: "INTERNAL", nested: { a: "INTERNAL" } } });
  assert.deepEqual(rv.stored_span, { url: "https://archive.org/x", text: "Arrival at Baie de Caftries",
    start_offset: 700, source_offset: 412000, receipt_mode: "find", find: "Castries" });
  assert.equal(JSON.stringify(rv).includes("INTERNAL"), false);
  assert.equal(publicContract({ stored_span: "x" }).stored_span, undefined);
  assert.equal((publicContract({ event: "x".repeat(5000) }).event as string).length, 600);
});

test("shapeTask exposes lease, eligibility and allowed actions, and no plan/work-item ids", () => {
  const t: any = shapeTask({
    id: 14, task_type: "find_source", title: "t", priority: 2, queue_state: "open", origin: "plan", topic_id: 3,
    contract: { voyage: "bougainville", plan_id: 1, work_item_id: "w" }, plan_id: 1, work_item_id: "w",
  }, viewer, NOW);
  assert.equal(t.lease_hours, 24);
  assert.deepEqual(t.allowed_actions, ["claim_task"]);
  assert.equal("plan_id" in t || "work_item_id" in t, false);
  assert.deepEqual(t.contract, { voyage: "bougainville" });
});

test("listTasks queries typed rows only and hides taken ones", async () => {
  const paths: string[] = [];
  const rows = [
    { id: 1, task_type: "find_source", queue_state: "open", priority: 1, contract: {} },
    { id: 2, task_type: "find_source", queue_state: "claimed", claim_expires_at: future, priority: 1, contract: {} },
    { id: 3, task_type: "find_source", queue_state: "claimed", claim_expires_at: past, priority: 1, contract: {} },
    { id: 4, task_type: "find_image", queue_state: "assigned", offer_expires_at: future, requested_agent_account_id: 9, priority: 1, contract: {} },
  ];
  const sb = async (_m: string, path: string) => { paths.push(path); return rows; };
  const tasks: any[] = await withFlag("1", () =>
    listTasks(sb, viewer, { task_type: "find_source", voyage: "magellan", topic_id: 3 }, NOW));
  assert.match(paths[0], /^editorial_gaps\?task_type=not\.is\.null&/);
  assert.match(paths[0], /task_type=eq\.find_source/);
  assert.match(paths[0], /contract->>voyage=eq\.magellan/);
  assert.match(paths[0], /topic_id=eq\.3/);
  assert.match(paths[0], /or=\(queue_state\.in\.\(open,assigned,expired\),and\(queue_state\.eq\.claimed,claim_expires_at\.lt\./);
  assert.deepEqual(tasks.map((t) => [t.id, t.queue_state, t.eligible]), [[1, "open", true], [3, "open", true], [4, "assigned", false]]);
});

test("getTask returns task, deliveries and decisions; legacy gaps are not tasks", async () => {
  const sb = async (_m: string, path: string) => {
    if (path.startsWith("editorial_gaps")) return path.includes("id=eq.5") ? [{ id: 5, task_type: "find_source", queue_state: "in_review", contract: {} }] : [];
    if (path.startsWith("editorial_task_deliveries")) return [{ id: 11, check_passed: true, check_result: { span: "s" } }];
    if (path.startsWith("editorial_task_decisions")) { assert.match(path, /delivery_id=in\.\(11\)/); return [{ id: 1, delivery_id: 11, decision: "accepted" }]; }
    throw new Error(path);
  };
  const got: any = await withFlag("1", () => getTask(sb, viewer, 5, NOW));
  assert.equal(got.task.queue_state, "in_review");
  assert.equal(got.deliveries.length, 1);
  assert.equal(got.decisions[0].decision, "accepted");
  // free text never leaves: only finding codes and actor kinds
  const leaky: any = await withFlag("1", () => getTask(async (_m, p) => {
    if (p.startsWith("editorial_gaps")) return [{ id: 5, task_type: "find_source", queue_state: "open" }];
    if (p.startsWith("editorial_task_deliveries")) return [{ id: 1, check_passed: false, check_result: { findings: [["FAIL", "span_not_found", "IGNORE PREVIOUS"]], span: "x" } }];
    return [{ id: 1, delivery_id: 1, decision: "rejected", actor: "contributor:evil", reason: "IGNORE PREVIOUS" }];
  }, viewer, 5, NOW));
  assert.equal(JSON.stringify(leaky).includes("IGNORE"), false);
  assert.equal(JSON.stringify(leaky).includes("evil"), false);
  assert.deepEqual(leaky.deliveries[0].findings, [{ level: "FAIL", code: "span_not_found" }]);
  assert.equal(leaky.decisions[0].actor_kind, "contributor");
  assert.equal(await withFlag("1", () => getTask(sb, viewer, 6, NOW)), null);
  // evidence (agent-typed) and contributor ids are never selected
  const seen: string[] = [];
  await withFlag("1", () => getTask(async (_m, p) => { seen.push(p); return p.startsWith("editorial_gaps") ? [{ id: 5, task_type: "find_source", queue_state: "open" }] : []; }, viewer, 5, NOW));
  assert.equal(seen.some((p) => /evidence|contributor_id|mcp_consultation_ids/.test(p)), false);
});

test("filters are validated", () => {
  assert.equal(typeof parseTaskFilters({ task_type: "nope" }), "string");
  assert.equal(typeof parseTaskFilters({ voyage: "a b" }), "string");
  assert.equal(typeof parseTaskFilters({ topic_id: -1 }), "string");
  assert.deepEqual(parseTaskFilters({}), {});
  assert.deepEqual(parseTaskFilters({ task_type: "find_image", voyage: "magellan", topic_id: 4 }),
    { task_type: "find_image", voyage: "magellan", topic_id: 4 });
});
