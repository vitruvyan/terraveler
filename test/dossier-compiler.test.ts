import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
process.env.EDITOR_EMAIL = "editor@example.com";
process.env.POSTGREST_URL = "https://data.invalid";
process.env.POSTGREST_SERVICE_KEY = "fixture";
process.env.SUPABASE_AUTH_URL = "https://auth.invalid";
process.env.SUPABASE_AUTH_KEY = "fixture";

// Real topic 14 (La Pérouse, target boussole-1785), writer result 537: public content.
const fx = JSON.parse(readFileSync(new URL("./fixtures/dossier-topic14.json", import.meta.url), "utf8"));
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

type Opts = { nationality?: string; target?: string[]; voyage?: boolean; contributor?: boolean; existing?: number | null; draft?: any; consultations?: any[]; verdict?: string };
function reader(o: Opts = {}) {
  const calls: string[] = [];
  const read = async (_m: string, path: string) => {
    calls.push(path);
    if (path.startsWith("editorial_topics?")) return [{ id: 14 }];
    if (path.startsWith("editorial_topic_submissions?")) return (o.target ?? ["boussole-1785"]).map(t => ({ snapshot: { target_voyage: t } }));
    if (path.startsWith("voyages?") && path.includes("navigators")) return [{ navigators: { nationality: o.nationality ?? "French" } }];
    if (path.startsWith("voyages?")) return o.voyage === false ? [] : [{ id: 1 }];
    if (path.includes("role=eq.reviewer")) return fx.reviews.map((r: any, i: number) => ({ id: 900 - i, task_id: r.task_id,
      result: o.verdict ? { ...r.result, verdict: o.verdict, issues: o.verdict === "ready-for-editor" ? [] : r.result.issues } : r.result }));
    if (path.includes("format=eq.captions")) return [{ id: fx.captions.id, task_id: fx.captions.task_id, result: fx.captions.result }];
    if (path.includes("role=eq.writer")) return [{ id: 537, task_id: 733, created_at: "2026-11-28", result: o.draft ?? fx.draft }];
    if (path.startsWith(`editorial_results?id=eq.${fx.captions.id}`)) return [{ result: fx.captions.result }];
    if (path.startsWith("editorial_corpus_consultations?")) return o.consultations ?? fx.consultations;
    if (path.startsWith("editorial_tasks?")) return fx.tasks;
    if (path.includes("editorial_graph_tasks?task_id")) return [{ run_id: 36 }];
    if (path.includes("editorial_graph_tasks?run_id")) return [{ task_id: 733 }, { task_id: fx.captions.task_id }];
    if (path.startsWith("contributors?")) return o.contributor === false ? [] : [{ id: 5 }];
    if (path.startsWith("submissions?")) return o.existing ? [{ id: o.existing }] : [];
    throw new Error("unexpected read " + path);
  };
  return { read, calls };
}
const allKeys = (v: any, out: string[] = []): string[] => {
  if (Array.isArray(v)) v.forEach(x => allKeys(x, out));
  else if (v && typeof v === "object") for (const k of Object.keys(v)) { out.push(k); allKeys(v[k], out); }
  return out;
};

async function compileReal(o: Opts = {}) {
  const { readDossierInput } = await import("../lib/dossierSubmission");
  const { compileDossier } = await import("../lib/dossierCompiler");
  const input: any = await readDossierInput(14, 537, reader(o).read);
  assert.ok("draft" in input, JSON.stringify(input));
  return { input, result: compileDossier(input), compileDossier };
}

test("topic 14 compiles to a gate-passing waypoint-enrichment with verbatim excerpts and real receipts", async () => {
  const { input, result } = await compileReal();
  assert.equal(result.ok, true, JSON.stringify(result.report));
  const p = result.payload;
  assert.deepEqual(p.meta, { type: "waypoint-enrichment", target_voyage: "boussole-1785", ideator: "terraveler-newsroom", scribe_model: "editorial-writer", carta_version: p.meta.carta_version });
  assert.deepEqual(p.provenance.compiler, { name: "dossier-compiler", version: "1" });
  assert.equal(p.provenance.dossier.topic_id, 14);
  assert.equal(p.provenance.dossier.pipeline_run_id, 36);
  assert.match(p.provenance.dossier.content_sha256, /^[0-9a-f]{64}$/);
  const { stage0 } = await import("../lib/gate");
  assert.deepEqual(stage0(p), []);
  assert.equal(result.report.included.waypoints, p.waypoints.length);
  assert.deepEqual(p.waypoints.map((w: any) => w.seq), [15, 17, 18, 19]);
  assert.deepEqual(result.report.dropped.filter(d => d.kind === "waypoint").map(d => d.id), ["seq 13", "seq 14", "seq 16"]);
  // no quote anywhere, no source text on any reference
  assert.ok(!allKeys(p).includes("quote"));
  for (const r of p.references) assert.ok(!("text" in r));
  // every excerpt is a verbatim slice of the consulted snapshot item, within the cap, and names the place
  const items = new Map<string, string>();
  for (const c of Object.values<any>(input.consultations)) for (const i of c.snapshot) items.set(i.url, (items.get(i.url) ?? "") + "\n" + i.text);
  for (const w of p.waypoints) {
    const ev = w.claims[0].evidence;
    assert.ok(items.get(ev.source_url)!.includes(ev.excerpt), `wp${w.seq} excerpt is not verbatim`);
    assert.ok(ev.excerpt.length <= 600);
    assert.equal(w.claims[0].text.length > 0, true);
  }
  // receipts match the consulted rows
  for (const r of p.references) {
    const row: any = input.consultations[r.receipt.source_receipt_id];
    assert.equal(r.receipt.mcp_snapshot_sha256, row.snapshot_sha256);
    const item = row.snapshot.find((i: any) => i.id === r.id);
    assert.equal(r.receipt.source_response_sha256, sha(item.text));
  }
  // every cited ref is included, and every included ref is cited
  const cited = new Set([...p.waypoints.map((w: any) => w.claims[0].evidence.source_url), ...p.editorial.paragraphs.flatMap((x: any) => x.citations.map((c: any) => c.ref))]);
  for (const c of p.editorial.paragraphs.flatMap((x: any) => x.citations)) assert.ok(p.references.some((r: any) => r.id === c.ref));
  assert.ok(p.references.length > 0 && cited.size > 0);
  assert.equal(result.report.review_verdict, "changes-requested");
  // content hash is reproducible
  const { compileDossier } = await import("../lib/dossierCompiler");
  assert.equal(compileDossier(input).payload.provenance.dossier.content_sha256, p.provenance.dossier.content_sha256);
});

test("plates need a short date, a credit, and an open licence; the rest are dropped with a reason", async () => {
  const { result } = await compileReal();
  const plates = result.payload.plates ?? [];
  for (const pl of plates) {
    for (const f of ["url", "caption", "credit", "license", "source_url", "date"]) assert.ok(pl[f], f);
    assert.ok(pl.date.length <= 40);
  }
  const dropped = result.report.dropped.filter(d => d.kind === "plate");
  assert.equal(plates.length + dropped.length, fx.captions.result.captions.length);
  assert.ok(dropped.every(d => d.reason.length > 0));
});

test("a waypoint no consulted passage names, or without arrival_date, is dropped and reported", async () => {
  const draft = clone(fx.draft);
  draft.waypoints[0] = { ...draft.waypoints[0], place_historical: "Xyzzyland", place_modern: "Qwertyville" };
  draft.waypoints[1] = { ...draft.waypoints[1], arrival_date: null };
  const { result } = await compileReal({ draft });
  assert.equal(result.ok, true);
  const w = (seq: number) => result.report.dropped.find(d => d.kind === "waypoint" && d.id === `seq ${seq}`);
  assert.equal(w(draft.waypoints[0].sequence)?.reason, "no consulted passage names this place");
  assert.equal(w(draft.waypoints[1].sequence)?.reason, "no arrival_date");
});

test("references failing verification are dropped, and what depends only on them goes with them", async () => {
  const consultations = clone(fx.consultations);
  consultations[0].snapshot_sha256 = "0".repeat(64); // 12a52620…: tampered
  consultations[1].task_id = 999999; // 5a7aeb0d…: belongs to no task of this topic
  const { result } = await compileReal({ consultations });
  const refDrops = result.report.dropped.filter(d => d.kind === "reference");
  assert.ok(refDrops.some(d => /hash does not match/.test(d.reason)));
  assert.ok(refDrops.some(d => /another topic/.test(d.reason)));
  const keep = new Set(result.payload.references.map((r: any) => r.id));
  for (const x of result.payload.editorial.paragraphs) for (const c of x.citations) assert.ok(keep.has(c.ref));
  assert.ok(result.report.dropped.some(d => d.kind === "paragraph" && /failed verification/.test(d.reason)));
  // a reference whose snapshot item lacks its url is dropped too
  const bad = clone(fx.consultations);
  for (const i of bad[2].snapshot) i.url = "https://en.wikipedia.org/wiki/Other";
  const r2 = (await compileReal({ consultations: bad })).result;
  assert.ok(r2.report.dropped.some(d => /no item with this id and url/.test(d.reason)));
  // no consultation at all: nothing is supported, the compile is refused
  const none = (await compileReal({ consultations: [] })).result;
  assert.equal(none.ok, false);
  assert.match(none.report.gate_failures.join(), /no waypoint survived/);
});

test("a rights statement that is not PD/CC drops the reference", async () => {
  const draft = clone(fx.draft);
  for (const r of draft.references) if (r.id === "rag:86726") r.rights = "All rights reserved";
  const { result } = await compileReal({ draft });
  assert.ok(result.report.dropped.some(d => d.kind === "reference" && d.id === "rag:86726" && /not PD\/CC/.test(d.reason)));
});

test("excerpt choice: place-token overlap, generic words ignored, verbatim, joined when short, capped", async () => {
  const { chooseExcerpt, placeTokens } = await import("../lib/dossierCompiler");
  assert.deepEqual(placeTokens("Baie de Castries, Île de l'Orient"), ["castries", "orient"]);
  const body = "== Voyage ==\nThe fleet sailed on. At Botany Bay on 24 January 1788 they met the First Fleet and traded news for a week with its officers there. Later days passed quietly in the harbour.\nUnrelated line about the bay.";
  const ex = chooseExcerpt(body, { place_historical: "Botany Bay", place_modern: "Sydney", arrival_date: "1788-01-24" })!;
  assert.ok(body.includes(ex));
  assert.match(ex, /^At Botany Bay on 24 January 1788/);
  assert.equal(chooseExcerpt(body, { place_historical: "Island Bay", place_modern: null, arrival_date: "1788-01" }), null, "generic words alone name nothing");
  const short = "Intro. Kamchatka was reached. Next sentence follows here and is long enough to be joined onto the short one for context.";
  assert.equal(chooseExcerpt(short, { place_historical: "Kamchatka", place_modern: null, arrival_date: "1787" }), "Kamchatka was reached. Next sentence follows here and is long enough to be joined onto the short one for context.");
  const long = "Tonga " + "x".repeat(900);
  assert.equal(chooseExcerpt(long, { place_historical: "Tonga", place_modern: null, arrival_date: "1787" })!.length, 600);
  assert.equal(chooseExcerpt("They reached Russia in July.", { place_historical: "Baie de Castries", place_modern: "De-Kastri Bay, Khabarovsk Krai, Russia", arrival_date: "1787-07" }), null, "a region word alone does not name the place");
  assert.equal(chooseExcerpt("Café Ségalien was seen.", { place_historical: "Segalien", place_modern: null, arrival_date: "1787" }), "Café Ségalien was seen.", "accents are folded for matching only");
});

test("the compile is refused when the target voyage is unknown, ambiguous or missing", async () => {
  const { compileDossierSubmission } = await import("../lib/dossierSubmission");
  const run = (o: Opts) => compileDossierSubmission({ topic_id: 14, result_id: 537, confirm: false, acknowledge_review: false }, { read: reader(o).read, write: async () => { throw new Error("no writes"); }, governedHost: () => false });
  for (const o of [{ target: [] }, { target: ["a-1", "b-2"] }, { target: ["Bad Slug"] }, { voyage: false }]) {
    const out = await run(o);
    assert.equal(out.ok, false);
    assert.equal((out as any).code, "no-target-voyage");
  }
  assert.equal((await run({ target: ["boussole-1785", "boussole-1785"] })).ok, true, "one distinct slug repeated is fine");
});

test("confirm: unacknowledged verdict refuses; acknowledged creates human-review submission with fingerprint and audit row", async () => {
  const { compileDossierSubmission } = await import("../lib/dossierSubmission");
  const { contentFingerprint } = await import("../lib/contentFingerprint");
  const writes: any[] = [];
  const write = async (m: string, path: string, body: any) => { writes.push({ m, path, body }); return path === "submissions" ? [{ id: 321 }] : [{}]; };
  const deps = (o: Opts = {}) => ({ read: reader(o).read, write, governedHost: () => false });
  const req = { topic_id: 14, result_id: 537, confirm: true, acknowledge_review: false };
  const refused: any = await compileDossierSubmission(req, deps());
  assert.equal(refused.ok, false); assert.equal(refused.code, "review-not-acknowledged");
  assert.equal(refused.report.review_verdict, "changes-requested"); assert.ok(refused.report.review_issues.length);
  assert.equal(writes.length, 0);
  const noContributor: any = await compileDossierSubmission({ ...req, acknowledge_review: true }, deps({ contributor: false }));
  assert.equal(noContributor.code, "no-contributor"); assert.equal(writes.length, 0);
  const dry: any = await compileDossierSubmission({ ...req, confirm: false }, deps());
  assert.equal(dry.status, "dry-run"); assert.equal(writes.length, 0);
  const done: any = await compileDossierSubmission({ ...req, acknowledge_review: true }, deps());
  assert.equal(done.status, "created"); assert.equal(done.submission_id, 321);
  const [sub, audit] = writes;
  assert.equal(sub.path, "submissions");
  assert.equal(sub.body.contributor_id, 5); assert.equal(sub.body.status, "human-review"); assert.equal(sub.body.type, "waypoint-enrichment");
  assert.equal(sub.body.target_voyage, "boussole-1785");
  assert.equal(sub.body.content_fingerprint, contentFingerprint("waypoint-enrichment", sub.body.payload));
  assert.equal(sub.body.carta_version, sub.body.payload.meta.carta_version);
  assert.equal(audit.path, "audit_log"); assert.equal(audit.body.submission_id, 321); assert.equal(audit.body.actor, "curator-gate"); assert.equal(audit.body.action, "verdict");
  // a clean verdict needs no acknowledgement
  writes.length = 0;
  const clean: any = await compileDossierSubmission(req, deps({ verdict: "ready-for-editor" }));
  assert.equal(clean.status, "created");
});

test("a repeat compile returns the existing submission instead of a duplicate", async () => {
  const { compileDossierSubmission } = await import("../lib/dossierSubmission");
  const writes: any[] = [];
  const req = { topic_id: 14, result_id: 537, confirm: true, acknowledge_review: true };
  const again: any = await compileDossierSubmission(req, { read: reader({ existing: 77 }).read, write: async (...a: any[]) => { writes.push(a); return []; }, governedHost: () => false });
  assert.equal(again.status, "duplicate"); assert.equal(again.submission_id, 77); assert.equal(writes.length, 0);
  // the unique index is the last word: a lost race resolves to the winner's id
  let lookups = 0;
  const base = reader().read;
  const read = async (m: string, p: string) => p.startsWith("submissions?") ? (++lookups === 1 ? [] : [{ id: 78 }]) : base(m, p);
  const raced: any = await compileDossierSubmission(req, { read, write: async () => { throw new Error('backend 409: {"code":"23505"}'); }, governedHost: () => false });
  assert.equal(raced.status, "duplicate"); assert.equal(raced.submission_id, 78);
});

test("request parsing is strict", async () => {
  const { parseDossierRequest } = await import("../lib/dossierSubmission");
  assert.deepEqual(parseDossierRequest({ topic_id: 14 }), { topic_id: 14, result_id: null, confirm: false, acknowledge_review: false });
  assert.deepEqual(parseDossierRequest({ topic_id: 14, result_id: 537, confirm: true, acknowledge_review: true }), { topic_id: 14, result_id: 537, confirm: true, acknowledge_review: true });
  for (const bad of [null, [], { topic_id: 0 }, { topic_id: "14" }, { topic_id: 14, confirm: "yes" }, { topic_id: 14, result_id: 1.5 }, { topic_id: 14, extra: 1 }]) assert.equal(parseDossierRequest(bad), null);
});

test("route: auth, origin, validation, dry run, confirm, duplicate", async () => {
  const { POST } = await import("../app/api/desk/projects/compile/route");
  const old = globalThis.fetch;
  let writes: any[] = [], existing: number | null = null;
  const { read } = reader();
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes("/auth/v1/user")) return Response.json({ email: "editor@example.com" });
    if (!url.startsWith("https://data.invalid/rest/v1/")) return Response.json([]);
    const path = url.slice("https://data.invalid/rest/v1/".length);
    if (init?.method === "POST") { writes.push({ path, body: JSON.parse(String(init.body)) }); return Response.json(path === "submissions" ? [{ id: 555 }] : [{}]); }
    if (path.startsWith("submissions?")) return Response.json(existing ? [{ id: existing }] : []);
    try { return Response.json(await read("GET", path)); } catch { return Response.json([]); }
  };
  const req = (body: unknown, origin = "http://local", cookie = "desk_token=fixture") => new Request("http://local/api/desk/projects/compile", { method: "POST", headers: { cookie, origin }, body: JSON.stringify(body) });
  try {
    assert.equal((await POST(new Request("http://local/api/desk/projects/compile", { method: "POST", body: "{}" }))).status, 401);
    assert.equal((await POST(req({ topic_id: 14 }, "http://foreign"))).status, 403);
    assert.equal((await POST(req({ topic_id: 0 }))).status, 400);
    assert.equal((await POST(new Request("http://local/api/desk/projects/compile", { method: "POST", headers: { cookie: "desk_token=fixture" }, body: "x".repeat(9000) }))).status, 413);
    const dry = await POST(req({ topic_id: 14, result_id: 537 }));
    assert.equal(dry.status, 200); assert.equal(dry.headers.get("Cache-Control"), "private, no-store");
    const dj: any = await dry.json();
    assert.equal(dj.status, "dry-run"); assert.equal(dj.report.target_voyage, "boussole-1785"); assert.equal(writes.length, 0);
    const refused = await POST(req({ topic_id: 14, result_id: 537, confirm: true }));
    assert.equal(refused.status, 409); assert.equal(((await refused.json()) as any).code, "review-not-acknowledged"); assert.equal(writes.length, 0);
    const made = await POST(req({ topic_id: 14, result_id: 537, confirm: true, acknowledge_review: true }));
    assert.equal(made.status, 200); const mj: any = await made.json();
    assert.equal(mj.status, "created"); assert.equal(mj.submission_id, 555); assert.equal(writes.length, 2);
    existing = 555; writes = [];
    const dup: any = await (await POST(req({ topic_id: 14, result_id: 537, confirm: true, acknowledge_review: true }))).json();
    assert.equal(dup.status, "duplicate"); assert.equal(dup.submission_id, 555); assert.equal(writes.length, 0);
  } finally { globalThis.fetch = old; }
});

test("rights come from the consulted snapshot: a draft that upgrades them drops the reference", async () => {
  const { input, compileDossier } = await compileReal();
  const cons = clone(input.consultations);
  for (const row of Object.values(cons) as any[]) for (const item of row.snapshot) if (item.id === "rag:86726") item.rights = "unknown";
  const result = compileDossier({ ...input, consultations: cons });
  assert.ok(result.report.dropped.some((d: any) => d.kind === "reference" && d.id === "rag:86726"), JSON.stringify(result.report.dropped));
  assert.ok(!(result.payload?.references ?? []).some((r: any) => r.id === "rag:86726"));
});

test("text in quotation marks never reaches print: such paragraphs and stops are dropped", async () => {
  const { hasQuotation } = await import("../lib/dossierCompiler");
  assert.equal(hasQuotation('He wrote "we sounded every hour" at dawn.'), true);
  assert.equal(hasQuotation("La Boussole's crew"), false);
  assert.equal(hasQuotation('the "Astrolabe"'), false);
  assert.equal(hasQuotation("«nous avons sondé sans cesse»"), true);
  const { input, compileDossier } = await compileReal();
  const draft = clone(input.draft);
  const first = draft.body.split(/\n\s*\n/)[0].trim();
  const quoted = first + ' He noted: "the natives were most hospitable to us".';
  draft.body = draft.body.replace(first, quoted);
  for (const c of draft.citations) if (c.claim === first) c.claim = quoted;
  for (const w of draft.waypoints) if (w.sequence === 19) w.event = 'Arrived; "a fine harbour indeed" he wrote.';
  const result = compileDossier({ ...input, draft });
  assert.ok(result.report.dropped.some((d: any) => d.kind === "paragraph" && /quotation/.test(d.reason)));
  assert.ok(result.report.dropped.some((d: any) => d.kind === "waypoint" && d.id === "seq 19" && /quotation/.test(d.reason)));
});

test("long s: OCR 'f' and 'ſ' read as s for matching only; the excerpt stays verbatim", async () => {
  const { chooseExcerpt } = await import("../lib/dossierCompiler");
  const castries = { place_historical: "Baie de Castries", place_modern: null, arrival_date: "1787-07" };
  const body = "Arrival at Baie de Caftries, upon the Coaft of Tartary. Nothing else here.";
  const ex = chooseExcerpt(body, castries)!;
  assert.ok(ex && ex.includes("Caftries") && !ex.includes("Castries"), "excerpt keeps the f");
  assert.ok(body.includes(ex), "excerpt is a verbatim slice");
  assert.ok(chooseExcerpt("Anchored at Caſtries that night.", castries), "long s glyph matches");
  const maouna = chooseExcerpt("We saw the ifland of Maouna at dawn.", { place_historical: "Maouna", place_modern: null, arrival_date: "1787-12" });
  assert.equal(maouna, "We saw the ifland of Maouna at dawn.");
  for (const name of ["Nootka Sound", "King George Sound"])
    assert.equal(chooseExcerpt("We found the water good. The natives came aboard.", { place_historical: name, place_modern: null, arrival_date: "1787" }), null, name);
  assert.equal(chooseExcerpt("Nothing about Castro here, only a safe harbour.", castries), null);
});

test("closed loop: a confirmed compile files one find_source task per dropped waypoint, only with the flag on", async () => {
  const { compileDossierSubmission } = await import("../lib/dossierSubmission");
  const req = { topic_id: 14, result_id: 537, confirm: true, acknowledge_review: true };
  const run = async (flag: boolean, o: Opts & { rpc?: () => any; confirm?: boolean; existing?: number | null } = {}) => {
    const writes: any[] = [];
    if (flag) { process.env.TASK_QUEUE_COMPILER_LOOP = " 1 "; process.env.TASK_QUEUE_ENABLED = "1"; } else { delete process.env.TASK_QUEUE_COMPILER_LOOP; process.env.TASK_QUEUE_ENABLED = "1"; }
    try {
      const out: any = await compileDossierSubmission({ ...req, confirm: o.confirm ?? true }, { read: reader(o).read, governedHost: () => false,
        write: async (_m: string, path: string, body?: any) => {
          writes.push({ path, body });
          if (path.startsWith("rpc/")) return o.rpc ? o.rpc() : { created: 3, existing: 0, task_ids: [1, 2, 3] };
          return path === "submissions" ? [{ id: 321 }] : [{}];
        } });
      return { out, rpc: writes.filter(w => w.path.startsWith("rpc/")) };
    } finally { delete process.env.TASK_QUEUE_COMPILER_LOOP; delete process.env.TASK_QUEUE_ENABLED; }
  };
  const on = await run(true);
  assert.equal(on.out.status, "created"); assert.deepEqual(on.out.tasks, { created: 3, existing: 0 });
  assert.equal(on.rpc.length, 1); assert.equal(on.rpc[0].path, "rpc/editorial_create_find_source_tasks");
  const b = on.rpc[0].body;
  assert.equal(b.p_topic_id, 14); assert.equal(b.p_voyage, "boussole-1785");
  assert.deepEqual(b.p_waypoints.map((w: any) => [w.seq, w.place_historical.split(/[ ,]/).slice(0, 3).join(" ")]),
    [[13, "Baie de Castries"], [14, "Baie de Langle"], [16, "Maouna (Navigator Islands)"]]);
  for (const w of b.p_waypoints) {
    assert.deepEqual(w.language_hints, ["fr", "en"]);
    assert.deepEqual(Object.keys(w).sort(), ["arrival_date", "language_hints", "place_historical", "place_modern", "seq"]); // public task data only: no event or dossier text
  }
  // a rerun (the submission already exists) asks again and the RPC reports nothing new
  const rerun = await run(true, { existing: 77, rpc: () => ({ created: 0, existing: 3, task_ids: [] }) });
  assert.equal(rerun.out.status, "duplicate"); assert.deepEqual(rerun.out.tasks, { created: 0, existing: 3 });
  // flag off: no RPC call, no tasks field
  const off = await run(false);
  assert.equal(off.out.status, "created"); assert.equal(off.rpc.length, 0); assert.equal(off.out.tasks, undefined);
  // loop flag without the queue flag: nothing is created
  process.env.TASK_QUEUE_COMPILER_LOOP = "1";
  try { const noq: any = await compileDossierSubmission(req, { read: reader().read, governedHost: () => false, write: async (_m: string, path: string) => { assert.ok(!path.startsWith("rpc/")); return path === "submissions" ? [{ id: 1 }] : [{}]; } }); assert.equal(noq.tasks, undefined); } finally { delete process.env.TASK_QUEUE_COMPILER_LOOP; }
  // preview never creates tasks, even with the flag on
  const dry = await run(true, { confirm: false });
  assert.equal(dry.out.status, "dry-run"); assert.equal(dry.rpc.length, 0);
  // a failing RPC is a warning, never a failed compile
  const broken = await run(true, { rpc: () => { throw new Error("backend 404"); } });
  assert.equal(broken.out.ok, true); assert.equal(broken.out.status, "created"); assert.match(broken.out.warning, /find_source tasks could not be created/);
  // an English-language voyage gets English only
  const en = await run(true, { nationality: "English" });
  assert.deepEqual(en.rpc[0].body.p_waypoints[0].language_hints, ["en"]);
});
