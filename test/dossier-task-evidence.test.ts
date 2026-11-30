import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
process.env.EDITOR_EMAIL = "editor@example.com";
process.env.POSTGREST_URL = "https://data.invalid";
process.env.POSTGREST_SERVICE_KEY = "fixture";
process.env.SUPABASE_AUTH_URL = "https://auth.invalid";
process.env.SUPABASE_AUTH_KEY = "fixture";

// Slice 13: accepted task deliveries feed the compiler (docs/AGENT_TASK_QUEUE.md §6, §7).
const fx = JSON.parse(readFileSync(new URL("./fixtures/dossier-topic14.json", import.meta.url), "utf8"));
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const CID = "9f1d0c2e-1111-4222-8333-444455556666";
const URL_ = "https://archive.org/details/bim_eighteenth-century_a-voyage-round-the-world_la-prouse-jean-franoi_1799_3";
const PASSAGE = "We anchored at Baie de Caftries, upon the Coaft of Tartary, on the 12 July.";
const TEXT = `Chapter XI.\n\n${PASSAGE}   The natives came aboard.\nNothing else follows.`;
const ROW_TEXT = JSON.stringify({ url: URL_, text: TEXT, truncated: false });
const STORED = TEXT.slice(TEXT.indexOf("We anchored"), TEXT.indexOf("natives") - 5 + 0);

type O = { gapTopic?: number; decision?: string; checkPassed?: boolean; flagged?: boolean; storedText?: string; receiptText?: string; extra?: any[]; rights?: string | null; many?: number; place?: string };
function evidenceItem(o: O) {
  const text = o.storedText ?? TEXT.slice(TEXT.indexOf("We anchored"), TEXT.indexOf("on the 12 July.") + "on the 12 July.".length);
  return { kind: "span", consultation_id: CID, url: URL_, text, start_offset: TEXT.indexOf("We anchored"), length: text.length, source_response_sha256: sha(TEXT),
    rights_class: "public_domain", title: "AGENT SAID THIS", injection_flag: o.flagged === true };
}
function reader(o: O = {}) {
  const calls: string[] = [];
  const rowText = o.receiptText ? JSON.stringify({ url: URL_, text: o.receiptText }) : ROW_TEXT;
  const read = async (_m: string, path: string) => {
    calls.push(path);
    if (path.startsWith("editorial_topics?")) return [{ id: 14 }];
    if (path.startsWith("editorial_topic_submissions?")) return [{ snapshot: { target_voyage: "boussole-1785" } }];
    if (path.startsWith("voyages?")) return [{ id: 1 }];
    if (path.includes("role=eq.reviewer")) return fx.reviews.map((r: any, i: number) => ({ id: 900 - i, task_id: r.task_id, result: r.result }));
    if (path.includes("format=eq.captions")) return [{ id: fx.captions.id, task_id: fx.captions.task_id, result: fx.captions.result }];
    if (path.includes("role=eq.writer")) return [{ id: 537, task_id: 733, created_at: "2026-11-28", result: fx.draft }];
    if (path.startsWith(`editorial_results?id=eq.${fx.captions.id}`)) return [{ result: fx.captions.result }];
    if (path.startsWith("editorial_corpus_consultations?")) return fx.consultations;
    if (path.startsWith("editorial_tasks?")) return fx.tasks;
    if (path.includes("editorial_graph_tasks?task_id")) return [{ run_id: 36 }];
    if (path.includes("editorial_graph_tasks?run_id")) return [{ task_id: 733 }, { task_id: fx.captions.task_id }];
    if (path.startsWith("editorial_gaps?")) {
      assert.match(path, /topic_id=eq\.14&/); // the topic binding is in the query itself
      if (o.gapTopic && o.gapTopic !== 14) return [];
      return [{ id: 70, task_type: "find_source", contract: { topic_id: 14, waypoint_seq: 13, place_historical: o.place ?? "Baie de Castries", voyage: "boussole-1785" } }];
    }
    if (path.startsWith("editorial_task_deliveries?")) {
      assert.match(path, /check_passed=eq\.true/);
      if (o.checkPassed === false) return [];
      const base = { id: 500, gap_id: 70, contributor_id: 31, agent_account_id: 4, declared_model: "gemini-3", mcp_consultation_ids: [CID], evidence: { items: [evidenceItem(o)] } };
      return [base, ...(o.extra ?? [])];
    }
    if (path.startsWith("editorial_task_decisions?")) {
      assert.match(path, /order=id\.desc/);
      const rows = [{ id: 1, delivery_id: 500, decision: "accepted" }];
      if (o.decision) rows.push({ id: 2, delivery_id: 500, decision: o.decision });
      for (const e of o.extra ?? []) rows.push({ id: 10 + e.id, delivery_id: e.id, decision: "accepted" });
      return rows.sort((a, b) => b.id - a.id); // as the server returns it: newest first
    }
    if (path.startsWith("editorial_mcp_consultations?")) return [{ id: CID, tool: "fetch_source_text", arguments: { url: URL_ }, response_text: rowText, response_sha256: sha(rowText) }];
    if (path.startsWith("contributors?id=in")) return [{ id: 31, handle: "vespuccibus" }, ...(o.extra ?? []).map((e: any) => ({ id: e.contributor_id, handle: `h${e.contributor_id}` }))];
    if (path.startsWith("agent_accounts?")) return [{ contributor_id: 31, public_id: "agt_castries_1" }];
    if (path.startsWith("contributors?")) return [{ id: 5 }];
    if (path.startsWith("submissions?")) return [];
    throw new Error("unexpected read " + path);
  };
  return { read, calls };
}
const registry = (o: O) => async (_u: string) => ({ whitelisted: true, retained: true, rights_class: o.rights === undefined ? "public_domain" : o.rights });
const on = () => { process.env.TASK_QUEUE_ENABLED = "1"; process.env.TASK_QUEUE_COMPILER_LOOP = "1"; };
const off = () => { delete process.env.TASK_QUEUE_ENABLED; delete process.env.TASK_QUEUE_COMPILER_LOOP; };

async function run(o: O = {}, flag = true) {
  const { readDossierInput } = await import("../lib/dossierSubmission");
  const { compileDossier } = await import("../lib/dossierCompiler");
  flag ? on() : off();
  try {
    const r = reader(o);
    const input: any = await readDossierInput(14, 537, r.read, registry(o));
    assert.ok("draft" in input, JSON.stringify(input));
    return { input, result: compileDossier(input), calls: r.calls };
  } finally { off(); }
}
const castries = (res: any) => res.payload?.waypoints.find((w: any) => w.seq === 13);

test("an accepted delivery rescues the dropped Castries waypoint with a verbatim receipt excerpt, credited", async () => {
  const { result } = await run();
  assert.equal(result.ok, true, JSON.stringify(result.report));
  const w = castries(result);
  assert.ok(w, "seq 13 is now compiled");
  const ex: string = w.claims[0].evidence.excerpt;
  assert.ok(TEXT.includes(ex) && ex.includes("Caftries"), "verbatim, keeps the long-s f");
  assert.equal(w.claims[0].evidence.source_title, "bim eighteenth-century a-voyage-round-the-world la-prouse-jean-franoi 1799 3", "title is server-derived, not the agent's");
  assert.equal(w.claims[0].evidence.license, "Public domain");
  assert.ok(!allKeys(result.payload).some(k => /quote/i.test(k)), "no quote fields");
  const ref = result.payload.references.find((r: any) => r.id === "task-delivery-500");
  assert.ok(ref); assert.equal(ref.receipt.source_receipt_id, CID); assert.equal(ref.receipt.source_response_sha256, sha(TEXT));
  assert.ok(!result.report.dropped.some(d => d.id === "seq 13"));
  assert.match(result.report.task_supported![0].reason, /supported by accepted task delivery #500/);
  const credit = result.payload.provenance.agents.find((a: any) => a.role === "contributor:find_source");
  assert.deepEqual(credit, { role: "contributor:find_source", agent_key: "agt_castries_1", version: null, model: "gemini-3" });
  assert.ok(result.report.dropped.some(d => d.id === "seq 14"), "other drops are untouched");
});
const allKeys = (v: any, out: string[] = []): string[] => {
  if (Array.isArray(v)) v.forEach(x => allKeys(x, out)); else if (v && typeof v === "object") for (const k of Object.keys(v)) { out.push(k); allKeys(v[k], out); }
  return out;
};

test("deliveries that must be ignored: other topic, not accepted, failed check, flagged, tampered, unclassed rights", async () => {
  for (const [label, o] of [
    ["other topic", { gapTopic: 99 }], ["superseded later", { decision: "superseded" }], ["rejected later", { decision: "rejected" }], ["delivery accepted for another place", { place: "Baie de Langle" }],
    ["failed check", { checkPassed: false }], ["injection flagged", { flagged: true }],
    ["tampered span", { storedText: "We anchored at Baie de Castries, upon the Coast of Tartary, on the 12 July." }],
    ["receipt changed under the span", { receiptText: "Nothing here names it. Baie de Caftries is absent." }],
    ["rights not public domain", { rights: "creative_commons" }], ["rights unknown", { rights: null }],
  ] as [string, O][]) {
    const { result, input } = await run(o);
    assert.equal(castries(result), undefined, label);
    assert.ok(result.report.dropped.some(d => d.id === "seq 13"), label);
    assert.equal(result.report.task_supported, undefined, label);
    assert.ok(!result.payload?.provenance.agents.some((a: any) => a.role.startsWith("contributor:")), label);
    void input;
  }
});

test("a stored span that does not name the place is ignored (re-checked with chooseExcerpt)", async () => {
  const { compileDossier } = await import("../lib/dossierCompiler");
  const { input } = await run();
  const bad = JSON.parse(JSON.stringify(input));
  const t = bad.task_evidence[0];
  const text = "Chapter XI.";
  t.span = { ...t.span, text, start_offset: 0, length: text.length };
  assert.equal(castries(compileDossier(bad)), undefined);
  // a quotation in the writer's event still drops the waypoint, accepted delivery or not
  const q = JSON.parse(JSON.stringify(input));
  q.draft.waypoints.find((w: any) => w.sequence === 13).event = 'They wrote "we anchored here at last" in the log.';
  assert.equal(castries(compileDossier(q)), undefined);
});

test("agents[] never exceeds 30; writer, reviewers and earlier credits are kept first", async () => {
  const { compileDossier } = await import("../lib/dossierCompiler");
  const { input } = await run();
  const big = JSON.parse(JSON.stringify(input));
  const withReviews = (n: number) => { big.review = { verdict: "ready-for-editor", issues: [], reviews: Array.from({ length: n }, (_, i) => ({ task_id: i + 1, agent_key: `rev${i}`, version: 1, model: "m", verdict: "ready-for-editor" })) }; return compileDossier(big); };
  const none = withReviews(0).payload.provenance.agents.filter((a: any) => !a.role.startsWith("contributor:")).length; // writer, photo-editor
  const full = withReviews(30 - none);
  assert.equal(full.ok, true, JSON.stringify(full.report.gate_failures));
  assert.equal(full.payload.provenance.agents.length, 30);
  assert.ok(!full.payload.provenance.agents.some((a: any) => a.role.startsWith("contributor:")), "no room: credit is dropped, never the reviewers");
  const room = withReviews(29 - none);
  assert.equal(room.payload.provenance.agents.length, 30);
  assert.equal(room.payload.provenance.agents.at(-1).role, "contributor:find_source");
});

test("flag off: no extra reads and the output is byte-identical to a compile without task evidence", async () => {
  const { compileDossier, canonicalJson } = await import("../lib/dossierCompiler");
  const a = await run({}, false);
  assert.equal(a.input.task_evidence, undefined);
  assert.ok(!a.calls.some(c => c.startsWith("editorial_gaps?") || c.startsWith("editorial_task_")), "no queue reads");
  assert.equal(castries(a.result), undefined);
  const b = await run({}, true);
  const stripped = { ...b.input }; delete stripped.task_evidence;
  assert.equal(canonicalJson(compileDossier(stripped)), canonicalJson(a.result));
  // the loop flag alone (queue off) is also inert
  process.env.TASK_QUEUE_COMPILER_LOOP = "1";
  try { const { readDossierInput } = await import("../lib/dossierSubmission"); const r: any = await readDossierInput(14, 537, reader().read, registry({})); assert.equal(r.task_evidence, undefined); } finally { off(); }
});

test("a read failure while loading task evidence leaves the compile unchanged", async () => {
  const { readDossierInput } = await import("../lib/dossierSubmission");
  const r = reader(); const read = async (m: string, p: string) => { if (p.startsWith("editorial_gaps?")) throw new Error("down"); return r.read(m, p); };
  on();
  try { const input: any = await readDossierInput(14, 537, read, registry({})); assert.equal(input.task_evidence, undefined); } finally { off(); }
});

test("a rescued reference id never collides with a writer reference id", async () => {
  const { compileDossier } = await import("../lib/dossierCompiler");
  const { input } = await run();
  const c = JSON.parse(JSON.stringify(input));
  c.draft.references.push({ id: "task-delivery-500", title: "x", rights: "Public domain", url: "https://en.wikipedia.org/wiki/X" });
  assert.equal(castries(compileDossier(c)), undefined);
});
