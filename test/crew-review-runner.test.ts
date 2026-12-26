import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "./fixtures/backend-env";
import { CLAIM_TTL_DAYS, RANK_QUOTA, TASK_QUOTA } from "../lib/agentCapabilities";
import { contextWindow, loadCrewReviewer, parseCrewNodeOutput, reviewRequestId, runCrewReview, type CrewPorts, type CrewReviewer } from "../lib/crewReviewRunner";
import { DEFAULT_INTERNAL_HANDLES } from "../lib/internalAgents";

const URL_OK = "https://archive.org/details/voyage-la-perouse";
const TEXT = "p ".repeat(1000) + "TABLE DES CHAPITRES.\nArrivee a la Baie de Castries, sur la cote de Tartarie.\nDescription du pays.\nOr la Baie de Castries ne ressemble en rien au mouillage decrit plus haut.\n" + "x ".repeat(2000);
const SPAN = "Arrivee a la Baie de Castries, sur la cote de Tartarie.";
const OWN = "22222222-2222-4222-8222-222222222222";
const PRODUCER = "11111111-1111-4111-8111-111111111111";
const SNAP = JSON.stringify({ url: URL_OK, kind: "archive_item", lang: "fr", text: TEXT, truncated: false, total_length: TEXT.length });
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const CARTA = "test";
const contract = (over: Record<string, unknown> = {}) => ({
  target_delivery_id: 4, voyage: "la-perouse-1785", place_historical: "Baie de Castries", place_modern: "De-Kastri", arrival_date: "1787-07-12", language_hints: ["fr"],
  stored_span: { consultation_id: PRODUCER, url: URL_OK, text: SPAN }, ...over,
});
const REVIEWER: CrewReviewer = { contributor_id: 70, handle: "terraveler-reviewer", rank: "navigator", model: "gpt-5.5", agent_account_id: 12 };
const SUPPORTED = { route: "supported", verdict: { verdict: "supported", reason_code: "toc_entry_names_arrival", reason: "The table of contents names the arrival." } };

function world(over: { open?: any[]; held?: any[]; text?: string; claim?: (n: number) => any; judge?: (r: any) => unknown; ownReceipt?: boolean; producerArgs?: any; recordError?: string; fetchedUrl?: string; windows?: any[]; fetch?: "throw" | "null"; refusal?: string } = {}) {
  const open = over.open ?? [{ id: 8, contract: contract() }], held = over.held ?? [];
  const rpcs: Array<{ name: string; args: any }> = [], judged: any[] = [], fetched: any[] = [], reads: string[] = [], logs: string[] = [];
  const snap = over.text === undefined ? SNAP : JSON.stringify({ url: URL_OK, kind: "archive_item", lang: "fr", text: over.text, truncated: false, total_length: over.text.length });
  const tasks = new Map([...open, ...held].map((t) => [t.id, t]));
  const sb: CrewPorts["sb"] = async (_m, path) => {
    reads.push(path);
    if (path.startsWith("editorial_gaps?task_type=eq.review_evidence&queue_state=eq.claimed")) return held;
    if (path.startsWith("editorial_gaps?task_type=eq.review_evidence&queue_state=eq.open")) return open;
    if (path.startsWith("editorial_gaps?id=eq.")) { const t = tasks.get(Number(/id=eq\.(\d+)/.exec(path)![1])); return t ? [t] : []; }
    if (path.startsWith("editorial_task_deliveries?")) return [{ declared_model: "claude-opus-4" }];
    if (path.startsWith(`editorial_mcp_consultations?id=eq.${PRODUCER}`)) return [{ arguments: over.producerArgs ?? { url: URL_OK, kind: "archive_item", lang: "fr" } }];
    if (path.startsWith(`editorial_consultation_owners?consultation_id=eq.${OWN}`)) return over.ownReceipt === false ? [] : [{ consultation_id: OWN }];
    if (path.startsWith(`editorial_mcp_consultations?id=eq.${OWN}`))
      return [{ id: OWN, tool: "fetch_source_text", arguments: { url: URL_OK, kind: "archive_item" }, response_text: snap, response_sha256: sha(snap) }];
    return [];
  };
  let claims = 0;
  const rpc: CrewPorts["rpc"] = async (name, args) => {
    rpcs.push({ name, args });
    if (name === "editorial_review_refusal") return over.refusal ?? null;
    if (name === "mcp_claim_gap_oauth") { claims++; const r = over.claim?.(claims); if (r instanceof Error) throw r; return r ?? { claimed: { id: args.p_gap_id } }; }
    if (over.recordError) return { error: over.recordError };
    return { delivery_id: 30, check_passed: args.p_check_passed, verdict: args.p_verdict, decision: "accepted", replayed: false };
  };
  const ports: CrewPorts = {
    sb, rpc, carta: CARTA, log: (l) => logs.push(l),
    registry: async (url) => url === URL_OK ? { whitelisted: true, retained: true, rights_class: "public_domain", decision_id: 6, title: null } : null,
    fetchOwnReceipt: async (req) => {
      fetched.push(req);
      if (over.fetch === "throw") throw new Error("HTTP 503");
      if (over.fetch === "null") return null;
      return { consultation_id: req.dryRun ? null : OWN, text: JSON.parse(snap).text, url: over.fetchedUrl ?? URL_OK, ...(over.windows ? { windows: over.windows } : {}) };
    },
    judge: async (req) => { judged.push(req); return (over.judge ?? (() => SUPPORTED))(req); },
  };
  return { ports, rpcs, judged, fetched, reads, logs, record: () => rpcs.filter((r) => r.name === "editorial_record_review") };
}
const withFlags = async <T>(fn: () => Promise<T>): Promise<T> => {
  const keys = ["TASK_QUEUE_ENABLED", "TASK_QUEUE_DELIVERY_ENABLED"], prev = keys.map((k) => process.env[k]);
  keys.forEach((k) => { process.env[k] = "1"; });
  try { return await fn(); } finally { keys.forEach((k, i) => { if (prev[i] === undefined) delete process.env[k]; else process.env[k] = prev[i]; }); }
};
const run = (w: ReturnType<typeof world>, opts: { limit?: number; dryRun?: boolean } = {}) => withFlags(() => runCrewReview(w.ports, REVIEWER, opts));

test("supported: claims with the route's limits and TTL, fetches its own receipt with the producer's kind and lang, records through reviewDelivery", async () => {
  const w = world();
  const [i] = await run(w);
  assert.equal(i.action, "recorded"); assert.equal(i.verdict, "supported"); assert.equal(i.model_called, true);
  const claim = w.rpcs.find((r) => r.name === "mcp_claim_gap_oauth")!;
  assert.equal(claim.args.p_contributor_id, 70); assert.equal(claim.args.p_gap_id, 8); assert.equal(claim.args.p_ttl_days, CLAIM_TTL_DAYS);
  assert.deepEqual(claim.args.p_claim_limits, Object.fromEntries(Object.entries(RANK_QUOTA).map(([r, q]) => [r, q.active_claims])));
  assert.deepEqual(w.fetched, [{ url: URL_OK, kind: "archive_item", lang: "fr", dryRun: false }]);
  const rec = w.record();
  assert.equal(rec.length, 1);
  assert.equal(rec[0].args.p_reviewer_contributor_id, 70); assert.equal(rec[0].args.p_verdict, "supported");
  assert.equal(rec[0].args.p_declared_model, "gpt-5.5");            // the crew model, from the registry row
  assert.equal(rec[0].args.p_reviewer_family, "openai"); assert.equal(rec[0].args.p_producer_family, "anthropic");
  assert.equal(rec[0].args.p_source_consultation_id, OWN);
  assert.equal(rec[0].args.p_request_id, reviewRequestId(8, OWN)); assert.match(rec[0].args.p_request_id, /^[A-Za-z0-9_-]{16,100}$/);
  assert.equal(rec[0].args.p_counter, null);
});

test("the model is shown the contract, the stored span and about 1500 characters around it, the model name comes from the row", async () => {
  const w = world();
  await run(w);
  assert.equal(w.judged.length, 1);
  const j = w.judged[0];
  assert.equal(j.model, "gpt-5.5"); assert.equal(j.task_id, 8); assert.equal(j.span, SPAN);
  assert.deepEqual(j.contract, { voyage: "la-perouse-1785", place_historical: "Baie de Castries", place_modern: "De-Kastri", arrival_date: "1787-07-12", language_hints: ["fr"] });
  assert.ok(j.context.includes(SPAN)); assert.ok(j.context.length >= 1400 && j.context.length <= 1600, String(j.context.length));
});

test("contextWindow is centred, bounded by the text, and about the requested size", () => {
  const t = "a".repeat(5000);
  assert.equal(contextWindow(t, { start: 2000, end: 2100 }).length, 1500);
  assert.equal(contextWindow(t, { start: 0, end: 100 }).length, 800);
  assert.equal(contextWindow("short", { start: 0, end: 5 }), "short");
});

test("a refusal (asked before any work, and again by the claim trigger) is logged and the task skipped; later tasks still run", async () => {
  const w = world({
    open: [{ id: 8, contract: contract() }, { id: 9, contract: contract() }],
    claim: (n) => n === 1 ? new Error('{"message":"review claim refused: You produced this delivery; an independent reviewer is required."}') : undefined,
  });
  const items = await run(w);
  assert.deepEqual(items.map((i) => [i.task_id, i.action]), [[8, "claim_refused"], [9, "recorded"]]);
  assert.match(items[0].detail!, /review claim refused/); assert.match(w.logs.join("\n"), /task #8: claim refused/);
  assert.equal(w.record().length, 1);
  const early = world({ refusal: "You proposed this voyage; an independent reviewer is required." });
  const [i] = await run(early);
  assert.equal(i.action, "claim_refused"); assert.equal(early.fetched.length, 0); assert.equal(early.judged.length, 0);
  assert.equal(early.rpcs.some((r) => r.name === "mcp_claim_gap_oauth"), false);
});

test("work first, claim last: the claim and the record are the last two calls, after the source and the model", async () => {
  const w = world();
  await run(w);
  // The queue sweep runs once before the pass (lapsed returns and unservable reviews to the Desk); then the work.
  assert.deepEqual(w.rpcs.map((r) => r.name), ["editorial_review_queue_sweep", "editorial_review_refusal", "mcp_claim_gap_oauth", "editorial_record_review"]);
  assert.deepEqual(w.rpcs[0].args, { p_carta: CARTA });
  assert.equal(w.fetched.length, 1); assert.equal(w.judged.length, 1);
});

test("the sweep is skipped in a dry run, and a sweep failure (migration not applied) does not stop the pass", async () => {
  const dry = world();
  await run(dry, { dryRun: true });
  assert.equal(dry.rpcs.some((r) => r.name === "editorial_review_queue_sweep"), false);
  const w = world();
  const rpc = w.ports.rpc;
  w.ports.rpc = async (name, args) => { if (name === "editorial_review_queue_sweep") throw new Error("function not found"); return rpc(name, args); };
  const [i] = await run(w);
  assert.equal(i.action, "recorded");
});

test("the reviewer's closed reason code reaches the record for a span review too (an unverifiable verdict returns the task with it)", async () => {
  const w = world({ judge: () => ({ route: "unverifiable", verdict: { verdict: "unverifiable", reason_code: "place_not_named", reason: "No place." } }) });
  const [i] = await run(w);
  assert.equal(i.verdict, "unverifiable"); assert.equal(i.reason_code, "place_not_named");
  assert.equal(w.record()[0].args.p_check_result.reason_code, "place_not_named");
});

test("a claim answered with an error object is skipped too", async () => {
  const w = world({ claim: () => ({ error: "You hold 3 active claim(s); the limit for rank 'navigator' is 3." }) });
  const [i] = await run(w);
  assert.equal(i.action, "claim_refused"); assert.equal(w.record().length, 0);
});

test("delivery-level obstacles record unverifiable (one round each), with a reason code and no source consultation", async () => {
  const cases: Array<[string, Parameters<typeof world>[0], string, boolean]> = [
    ["source not found", { fetch: "null" }, "source_not_found", false],
    ["redirect: fetched url differs from the stored url", { fetchedUrl: "https://archive.org/details/other-item" }, "source_url_mismatch", false],
    ["producer consultation without kind", { producerArgs: { url: URL_OK } }, "producer_consultation_missing", false],
    ["span not in receipt", { text: "nothing here" }, "span_not_in_own_receipt", false],
  ];
  for (const [name, over, code, called] of cases) {
    const w = world(over);
    const [i] = await run(w);
    assert.equal(i.action, "recorded", name); assert.equal(i.verdict, "unverifiable", name); assert.equal(i.reason_code, code, name); assert.equal(i.model_called, called, name);
    const rec = w.record()[0].args;
    assert.equal(rec.p_verdict, "unverifiable", name); assert.equal(rec.p_source_consultation_id, null, name);
    assert.match(rec.p_request_id, /^[A-Za-z0-9_-]{16,100}$/, name);
  }
});

test("a redirect to a URL that normalises equal is not a mismatch", async () => {
  const w = world({ fetchedUrl: "HTTPS://archive.org/details/voyage-la-perouse/" });
  assert.equal((await run(w))[0].verdict, "supported");
});

test("infrastructure failures hold nothing: a crashed judge, a failed model call or an unrecorded receipt claim and record nothing", async () => {
  for (const over of [{ judge: () => { throw new Error("graph exited 1"); } }, { judge: () => ({ route: "human", verdict: null, why: "model call failed" }) }]) {
    const w = world(over);
    const [i] = await run(w);
    assert.ok(["error", "left_open"].includes(i.action), i.action);
    assert.equal(w.rpcs.some((r) => r.name === "mcp_claim_gap_oauth" || r.name === "editorial_record_review"), false);
  }
  const w = world(); const real = w.ports.fetchOwnReceipt;
  w.ports.fetchOwnReceipt = async (r) => ({ ...(await real(r))!, consultation_id: null });
  const [i] = await run(w);
  assert.equal(i.action, "left_open"); assert.equal(w.rpcs.some((r) => r.name === "mcp_claim_gap_oauth"), false);
});

test("a span that is not in the reviewer's own receipt is unverifiable, with no model call", async () => {
  const w = world({ text: "A different book entirely, nothing about any bay." });
  const [i] = await run(w);
  assert.equal(i.action, "recorded"); assert.equal(i.verdict, "unverifiable"); assert.equal(i.model_called, false);
  assert.equal(w.judged.length, 0); assert.equal(i.reason_code, "span_not_in_own_receipt");
  assert.equal(w.record()[0].args.p_verdict, "unverifiable");
  assert.equal(w.record()[0].args.p_source_consultation_id, null); // unverifiable cites no receipt
});

test("contradicted is admitted only with a counter quote found in the own receipt, and goes through as {consultation_id, span}", async () => {
  const quote = "la Baie de Castries ne ressemble en rien au mouillage decrit plus haut.";
  const w = world({ judge: () => ({ route: "contradicted", verdict: { verdict: "contradicted", reason_code: "names_different_place", reason: "Elsewhere.", counter_quote: quote } }) });
  const [i] = await run(w);
  assert.equal(i.verdict, "contradicted");
  const rec = w.record()[0].args;
  assert.equal(rec.p_verdict, "contradicted");
  // reviewDelivery copies the counter span from the own receipt and runs the span rule over it
  assert.equal(rec.p_source_consultation_id, OWN);
  assert.deepEqual(rec.p_mcp_consultation_ids, [OWN]);
});

test("contradicted with a quote that is not in the own receipt is downgraded to unverifiable", async () => {
  const w = world({ judge: () => ({ route: "contradicted", verdict: { verdict: "contradicted", reason_code: "names_different_place", reason: "Elsewhere.", counter_quote: "A sentence nobody ever printed." } }) });
  const [i] = await run(w);
  assert.equal(i.verdict, "unverifiable"); assert.equal(i.reason_code, "counter_quote_not_found"); assert.equal(i.model_called, true);
  const rec = w.record()[0].args;
  assert.equal(rec.p_verdict, "unverifiable"); assert.equal(rec.p_counter, null); assert.deepEqual(rec.p_mcp_consultation_ids, []);
});

test("a malformed or human-routed model answer is the reviewer's failure: nothing claimed or recorded, counted on the review task", async () => {
  for (const out of [null, "nonsense", { route: "human", verdict: null }, { route: "approved", verdict: {} },
    { route: "supported", verdict: { verdict: "contradicted", reason_code: "names_different_place" } },
    { route: "contradicted", verdict: { verdict: "contradicted", reason_code: "names_different_place" } },
    { route: "supported", verdict: { verdict: "supported", reason_code: "toc_entry_names_arrival", counter_quote: "x".repeat(20) } }]) {
    const w = world({ judge: () => out });
    const [i] = await run(w);
    assert.equal(i.action, "left_open", JSON.stringify(out)); assert.equal(i.reason_code, "model_no_verdict");
    assert.equal(w.record().length, 0); assert.equal(w.rpcs.some((r) => r.name === "mcp_claim_gap_oauth"), false);
    assert.deepEqual(w.rpcs.find((r) => r.name === "editorial_review_infra_failure")?.args, { p_review_task_id: 8, p_reason_code: "model_no_verdict", p_carta: CARTA });
  }
});

test("a reviewer that has used its deliveries of the day asks no model, and takes no more than it has left", async () => {
  // editorial_record_review counts them the same way and refuses the one too many, after the model has been paid.
  const quota = TASK_QUOTA.navigator.deliveries_per_day;
  const after = async (made: number) => {
    const w = world({ open: [8, 9, 10].map((id) => ({ id, contract: contract() })) }), sb = w.ports.sb, asked: string[] = [];
    w.ports.now = () => new Date("2026-12-24T17:23:00Z");
    w.ports.sb = async (method, path) => {
      asked.push(decodeURIComponent(path));
      return path.startsWith("editorial_task_deliveries?contributor_id=") ? Array.from({ length: made }, (_, id) => ({ id })) : sb(method, path);
    };
    await run(w);
    return { judged: w.judged.length, asked, logs: w.logs };
  };
  const spent = await after(quota);
  assert.equal(spent.judged, 0);
  assert.match(spent.asked[0], /^editorial_task_deliveries\?contributor_id=eq\.70&created_at=gt\.2026-12-23T17:23:00\.000Z&limit=24&select=id$/);
  assert.match(spent.logs.join(), /24 reviews of the last 24 hours/);
  const one = await after(quota - 1);
  for (const path of one.asked.filter((p) => p.startsWith("editorial_gaps?task_type="))) assert.match(path, /&limit=1&/);
});

test("a review that failed for reasons outside the delivery waits an hour, and does not keep the others waiting", async () => {
  // Rounds are ten minutes apart, and five failures send the delivery to the Desk: without the pause an hour of outage would be enough.
  assert.match(readFileSync(join(__dirname, "..", "supabase/agent_task_review_return.sql"), "utf8"),
    /format\('review task #%s \(delivery #%s\): the crew reviewer could not complete it/, "the sentence that pausedReviews() reads");
  const w = world(), sb = w.ports.sb, asked: string[] = [];
  w.ports.now = () => new Date("2026-12-24T17:23:00Z");
  w.ports.sb = async (method, path) => {
    asked.push(decodeURIComponent(path));
    if (path.startsWith("audit_log?")) return [
      { findings: [["INFO", 0, "review task #8 (delivery #4): the crew reviewer could not complete it (model_call_failed; 1 of 5); nothing is charged to the delivery"]] },
      { findings: [["INFO", 0, "review task #8 (delivery #4): the crew reviewer could not complete it (model_call_failed; 2 of 5); nothing is charged to the delivery"]] },
      { findings: null },
    ];
    return sb(method, path);
  };
  await run(w);
  assert.match(asked.find((p) => p.startsWith("audit_log?"))!, /actor=eq\.review-queue&action=eq\.review-infra-failure&created_at=gt\.2026-12-24T16:28:00\.000Z/);
  const queues = asked.filter((p) => p.startsWith("editorial_gaps?task_type="));
  assert.equal(queues.length, 2);
  for (const path of queues) assert.match(path, /&id=not\.in\.\(8\)&/, "left out by the query, so that the limit is spent on the others");

  // The failures cannot be read: the pass goes on as before.
  const blind = world(), sb2 = blind.ports.sb;
  blind.ports.sb = async (method, path) => { if (path.startsWith("audit_log?")) throw new Error("503"); return sb2(method, path); };
  assert.equal((await run(blind))[0].action, "recorded");
});

test("infrastructure failures are never charged to the producer: a thrown fetch or a failed model call records no verdict, and is counted", async () => {
  const cases: Array<[Parameters<typeof world>[0], string]> = [
    [{ fetch: "throw" }, "source_fetch_failed"],
    [{ judge: () => ({ route: "human", verdict: null, why: "model call failed" }) }, "model_call_failed"],
    [{ judge: () => { throw new Error("graph exited 1"); } }, "review_runner_error"],
  ];
  for (const [over, code] of cases) {
    const w = world(over);
    const [i] = await run(w);
    assert.ok(["left_open", "error"].includes(i.action), code);
    assert.equal(w.record().length, 0, code); assert.equal(w.rpcs.some((r) => r.name === "mcp_claim_gap_oauth"), false, code);
    const counted = w.rpcs.filter((r) => r.name === "editorial_review_infra_failure");
    assert.deepEqual(counted.map((r) => r.args.p_reason_code), [code]);
  }
  // At the cap the database closes the review and sends the delivery to the Desk; the runner says so.
  const capped = world({ fetch: "throw" });
  const rpc = capped.ports.rpc;
  capped.ports.rpc = async (name, args) => name === "editorial_review_infra_failure" ? { failures: 5, cap: 5, closed: true, routed_to_desk: true } : rpc(name, args);
  const [c] = await run(capped);
  assert.equal(c.action, "left_open"); assert.match(c.detail!, /went to the Desk/); assert.match(capped.logs.join("\n"), /sent to the Desk/);
  // Before the migration the count is absent: still left open, the pass goes on.
  const old = world({ fetch: "throw" });
  const rpc2 = old.ports.rpc;
  old.ports.rpc = async (name, args) => { if (name === "editorial_review_infra_failure") throw new Error("function not found"); return rpc2(name, args); };
  assert.equal((await run(old))[0].action, "left_open");
  // A dry run counts nothing.
  const dry = world({ fetch: "throw" });
  const [d] = await run(dry, { dryRun: true });
  assert.equal(d.action, "left_open"); assert.equal(d.dry_run, true);
  assert.equal(dry.rpcs.some((r) => r.name === "editorial_review_infra_failure"), false);
});

test("contradicted whose counter span fails the span rule (it does not name the place) is downgraded, not recorded as a failed check", async () => {
  const w = world({ judge: () => ({ route: "contradicted", verdict: { verdict: "contradicted", reason_code: "names_different_place", reason: "Elsewhere.", counter_quote: "Description du pays." } }) });
  // "Description du pays." is in the receipt but names neither Baie de Castries nor De-Kastri
  const [i] = await run(w);
  assert.equal(i.verdict, "unverifiable"); assert.equal(i.reason_code, "counter_span_rejected");
  assert.equal(w.record()[0].args.p_check_passed, true);
});

test("dry run claims nothing, records nothing, records no receipt, and still reports the verdict", async () => {
  const w = world();
  const [i] = await run(w, { dryRun: true });
  assert.equal(i.action, "would_record"); assert.equal(i.verdict, "supported"); assert.equal(i.dry_run, true); assert.equal(i.model_called, true);
  assert.deepEqual(w.rpcs.map((r) => r.name), ["editorial_review_refusal"]);   // a read-only question; no claim, no record
  assert.deepEqual(w.fetched, [{ url: URL_OK, kind: "archive_item", lang: "fr", dryRun: true }]);
  assert.equal(w.judged.length, 1);
});

test("a task already claimed under a valid lease is resumed without claiming again, and listed first", async () => {
  const w = world({ open: [{ id: 9, contract: contract() }], held: [{ id: 8, contract: contract() }] });
  const items = await run(w);
  assert.deepEqual(items.map((i) => [i.task_id, i.action, i.resumed ?? false]), [[8, "recorded", true], [9, "recorded", false]]);
  assert.deepEqual(w.rpcs.filter((r) => r.name === "mcp_claim_gap_oauth").map((r) => r.args.p_gap_id), [9]);
  const heldQuery = w.reads.find((p) => p.includes("queue_state=eq.claimed"))!;
  assert.match(heldQuery, /claimed_by_contributor_id=eq\.70/); assert.match(heldQuery, /claim_expires_at=gt\./);
  const openQuery = w.reads.find((p) => p.includes("queue_state=eq.open"))!;
  assert.match(openQuery, /requested_agent_account_id\.is\.null,requested_agent_account_id\.eq\.12/);   // not reserved for another agent
});

test("limit bounds the pass; a task with no stored span is skipped and never claimed", async () => {
  const many = Array.from({ length: 6 }, (_, k) => ({ id: 20 + k, contract: contract() }));
  const w = world({ open: many });
  assert.equal((await run(w, { limit: 2 })).length, 2);
  const w4 = world({ open: [{ id: 8, contract: { target_delivery_id: 4 } }] });
  assert.equal((await run(w4))[0].action, "skipped"); assert.deepEqual(w4.rpcs.map((r) => r.name), ["editorial_review_queue_sweep"]);
});

test("a recorded error from the database (for instance a refusal at review time) is reported, not hidden", async () => {
  const w = world({ recordError: "You proposed this voyage; an independent reviewer is required." });
  const [i] = await run(w);
  assert.equal(i.action, "error"); assert.match(i.detail!, /independent reviewer/);
});

test("task delivery flags off: reviewDelivery refuses and nothing is recorded", async () => {
  const w = world();
  const [i] = await runCrewReview(w.ports, REVIEWER, {});
  assert.equal(i.action, "error"); assert.match(i.detail!, /not enabled/); assert.equal(w.record().length, 0);
});

test("loadCrewReviewer: the model is the registry row's; unknown, suspended, unregistered or inactive is null", async () => {
  const sbFor = (c: any, r: any) => async (_m: string, path: string) =>
    path.startsWith("contributors?") ? c : path.startsWith("editorial_crew_reviewers?") ? r : path.startsWith("agent_accounts?") ? [{ id: 12 }] : [];
  const ok = await loadCrewReviewer(sbFor([{ id: 70, handle: "terraveler-reviewer", rank: "navigator", status: "active" }], [{ model: "gpt-5.5" }]), "terraveler-reviewer");
  assert.deepEqual(ok, REVIEWER);
  assert.equal(await loadCrewReviewer(sbFor([], [{ model: "gpt-5.5" }]), "terraveler-reviewer"), null);
  assert.equal(await loadCrewReviewer(sbFor([{ id: 70, handle: "x", status: "suspended" }], [{ model: "gpt-5.5" }]), "x"), null);
  assert.equal(await loadCrewReviewer(sbFor([{ id: 70, handle: "x", status: "active" }], []), "x"), null);
  assert.equal(await loadCrewReviewer(sbFor([{ id: 70, handle: "x", status: "active" }], []), "x&select=*"), null);
  let q = ""; await loadCrewReviewer(async (_m, p) => { if (p.startsWith("editorial_crew_reviewers?")) q = p; return p.startsWith("contributors?") ? [{ id: 70, handle: "x", status: "active" }] : []; }, "x");
  assert.match(q, /active=eq\.true/);
});

test("parseCrewNodeOutput accepts the node's three routes and nothing else", () => {
  assert.deepEqual(parseCrewNodeOutput(SUPPORTED), { route: "supported", reason_code: "toc_entry_names_arrival" });
  assert.equal(parseCrewNodeOutput({ route: "human", verdict: null }), null);
  assert.equal(parseCrewNodeOutput(null), null);
});

test("wiring: the script reads the model only from the registry, gates on the flags, and the shell wrapper and the route share one code path", () => {
  const script = readFileSync(join(__dirname, "../scripts/crew_review.ts"), "utf8");
  assert.match(script, /CREW_REVIEW_ENABLED/); assert.match(script, /taskDeliveryEnabled\(\)/); assert.match(script, /CREW_REVIEWER_HANDLE/);
  assert.equal(/process\.env\.\w*MODEL/.test(script), false);
  assert.match(script, /readSourceText/);
  const route = readFileSync(join(__dirname, "../lib/mcp/tools.ts"), "utf8");
  assert.match(route, /readSourceText\(args/);
  assert.equal(/recordMCPConsultation\("fetch_source_text"/.test(route), false);
  const node = readFileSync(join(__dirname, "../orchestration/motus/nodes/crew_review.py"), "utf8");
  assert.match(node, /max_completion_tokens/); assert.equal(/CREW_REVIEW_MODEL|PROPOSAL_TRIAGE_MODEL/.test(node), false);
  const sh = readFileSync(join(__dirname, "../ops/editorial/crew-review.sh"), "utf8");
  assert.match(sh, /CREW_REVIEW_ENABLED/); assert.match(sh, /terraveler-data\.env/);
  assert.ok(DEFAULT_INTERNAL_HANDLES.includes("terraveler-reviewer"));
  assert.match(readFileSync(join(__dirname, "../package.json"), "utf8"), /"review:crew": "tsx scripts\/crew_review\.ts"/);
});

test("the producer's find argument is reused for the reviewer's own read, and context stays inside the span's window", async () => {
  const w1 = "A".repeat(700) + SPAN + "B".repeat(700), w2 = "NEIGHBOUR-WINDOW " + "C".repeat(900);
  const text = w1 + "\n\n\u27e6gap in source\u27e7\n\n" + w2;
  const windows = [{ source_offset: 9000, text_start: 0, length: w1.length }, { source_offset: 50000, text_start: w1.length + "\n\n\u27e6gap in source\u27e7\n\n".length, length: w2.length }];
  const w = world({ text, windows, producerArgs: { url: URL_OK, kind: "archive_item", lang: "fr", find: "Castries" } });
  const [i] = await run(w);
  assert.equal(i.action, "recorded");
  assert.deepEqual(w.fetched, [{ url: URL_OK, kind: "archive_item", lang: "fr", find: "Castries", dryRun: false }]);
  assert.ok(w.judged[0].context.includes(SPAN)); assert.ok(!w.judged[0].context.includes("NEIGHBOUR-WINDOW"));
  // offset is reused the same way; with neither, nothing extra is asked for.
  const o = world({ producerArgs: { url: URL_OK, kind: "archive_item", lang: "fr", offset: 4200 } });
  await run(o);
  assert.deepEqual(o.fetched, [{ url: URL_OK, kind: "archive_item", lang: "fr", offset: 4200, dryRun: false }]);
});
