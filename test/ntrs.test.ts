import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ADAPTER_FNS,
  ensureRegistry,
  fetchNtrsCitation,
  fetchSourceText,
  isNtrsCitationUrl,
  ntrsCitationId,
  ntrsFulltextLink,
  ntrsRetentionAllowed,
  ntrsRightsFailure,
  ntrsSearch,
  resetNtrsRateLimit,
  resetRegistryCache,
  searchSources,
  setRegistryRequiredForTest,
  sourceRegistryEntry,
} from "../lib/sourceSearch";
import { recordMCPConsultation } from "../lib/mcpConsultations";

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", "ntrs", name), "utf8"));
const OK = fixture("20040111379.json");
const ODYSSEY = fixture("19770021111.json");
const URL_OK = "https://ntrs.nasa.gov/citations/20040111379";
const URL_BAD = "https://ntrs.nasa.gov/citations/19770021111";
const META = (id: string) => `https://ntrs.nasa.gov/api/citations/${id}`;
const TEXT_OK = "https://ntrs.nasa.gov/api/citations/20040111379/downloads/20040111379.txt";
const FULLTEXT = "Pioneer 10 crossed the orbit of Jupiter.\n\nThe spacecraft returned data.\n";

const mutated = (changes: Record<string, unknown>) => {
  const rec = structuredClone(OK);
  for (const [dotted, value] of Object.entries(changes)) {
    const parts = dotted.split(".");
    let cur: any = rec;
    for (const p of parts.slice(0, -1)) cur = cur[p];
    if (value === undefined) delete cur[parts[parts.length - 1]];
    else cur[parts[parts.length - 1]] = value;
  }
  return rec;
};

/** A fake NTRS: URL -> body (string/object) or a status. Records every request. */
function fakeNtrs(table: Record<string, unknown | { status: number; location?: string }>) {
  const asked: string[] = [];
  const impl = (async (input: any) => {
    const url = String(input);
    asked.push(url);
    const v: any = table[url];
    if (v === undefined) return new Response("not found", { status: 404 });
    if (v && typeof v === "object" && typeof v.status === "number" && Object.keys(v).every(k => k === "status" || k === "location"))
      return new Response("", { status: v.status, headers: v.location ? { location: v.location } : {} });
    return new Response(typeof v === "string" ? v : JSON.stringify(v), { status: 200 });
  }) as typeof fetch;
  return { impl, asked };
}

test("NTRS: only a citation URL is a citable item", () => {
  assert.equal(isNtrsCitationUrl(URL_OK), true);
  assert.equal(isNtrsCitationUrl(URL_OK + "/"), true);
  assert.equal(isNtrsCitationUrl("https://ntrs.nasa.gov:443/citations/19770021111"), true);
  assert.equal(ntrsCitationId(URL_OK + "/"), "20040111379");
  for (const bad of [
    "https://ntrs.nasa.gov/search?q=pioneer",
    "https://ntrs.nasa.gov/citations/",
    "https://ntrs.nasa.gov/citations/1234567",
    "https://ntrs.nasa.gov/citations/1234567890123",
    "https://ntrs.nasa.gov/citations/2004011137a",
    "https://ntrs.nasa.gov/citations/20040111379?x=1",
    "https://ntrs.nasa.gov/citations/20040111379#f",
    "https://ntrs.nasa.gov/api/citations/20040111379",
    "https://ntrs.nasa.gov/api/citations/20040111379/downloads/20040111379.txt",
    "http://ntrs.nasa.gov/citations/20040111379",
    "https://ntrs.nasa.gov:8443/citations/20040111379",
    "https://user:pw@ntrs.nasa.gov/citations/20040111379",
    "https://ntrs.nasa.gov.evil.example/citations/20040111379",
    "https://evilntrs.nasa.gov/citations/20040111379",
    "https://ntrs.nasa.gov@evil.example/citations/20040111379",
    "", "not a url",
  ]) assert.equal(isNtrsCitationUrl(bad), false, bad);
});

test("NTRS: the rights rule admits the public-use record and refuses Pioneer Odyssey", () => {
  assert.equal(ntrsRightsFailure(OK, "20040111379"), null);
  assert.match(String(ntrsRightsFailure(ODYSSEY, "19770021111")), /determinationType.*GOV_PERMITTED/);
  // "Work of the US Gov. Public Use Permitted" (e.g. 19990064262, Pioneer 10/11 CRT) is admitted.
  assert.equal(ntrsRightsFailure(mutated({ "copyright.determinationType": "GOV_PUBLIC_USE_PERMITTED" }), "20040111379"), null);
  for (const rec of [
    mutated({ "copyright.determinationType": ["GOV_PUBLIC_USE_PERMITTED"] }),
    mutated({ distribution: "NASA" }), mutated({ distribution: undefined }),
    mutated({ disseminated: "METADATA_ONLY" }),
    mutated({ downloadsAvailable: false }), mutated({ downloadsAvailable: undefined }),
    mutated({ "copyright.determinationType": "PUBLIC_USE_PERMITTED_WITH_CONDITIONS" }),
    mutated({ "copyright.determinationType": undefined }), mutated({ copyright: undefined }),
  ]) assert.notEqual(ntrsRightsFailure(rec, "20040111379"), null);
  for (const flag of ["containsThirdPartyMaterial", "containsIndication", "belongsToPublisher", "belongsToContractor", "belongsToAuthors"])
    assert.match(String(ntrsRightsFailure(mutated({ [`copyright.${flag}`]: true }), "20040111379")), new RegExp(flag));
  for (const junk of [null, [], "x", 3]) assert.notEqual(ntrsRightsFailure(junk, "20040111379"), null);
  assert.match(String(ntrsRightsFailure(OK, "19770021111")), /does not match/);
});

test("NTRS: the text link must be the record's own non-draft .txt", () => {
  assert.equal(ntrsFulltextLink(OK, "20040111379"), "/api/citations/20040111379/downloads/20040111379.txt");
  const good = OK.downloads[0];
  assert.equal(ntrsFulltextLink(mutated({ downloads: [{ ...good, draft: true }, good] }), "20040111379"), good.links.fulltext);
  for (const rec of [
    mutated({ downloads: [{ ...good, draft: true }] }), mutated({ downloads: [] }), mutated({ downloads: undefined }),
    ...["/api/citations/19770021111/downloads/19770021111.txt", "https://evil.example/api/citations/20040111379/downloads/x.txt",
      "/api/citations/20040111379/downloads/x.pdf", "/api/citations/20040111379/downloads/../x.txt",
      "/api/citations/20040111379/downloads/x.txt?y=1"]
      .map(l => mutated({ downloads: [{ draft: false, links: { fulltext: l } }] })),
  ]) {
    assert.equal(ntrsFulltextLink(rec, "20040111379"), null);
    assert.match(String(ntrsRightsFailure(rec, "20040111379")), /plain-text/);
  }
});

test("NTRS: TypeScript and Python apply the same rule", () => {
  const cases: any[] = [
    OK, ODYSSEY, mutated({ distribution: "NASA" }), mutated({ "copyright.belongsToAuthors": true }),
    mutated({ downloads: [] }), mutated({ copyright: undefined }), mutated({ downloadsAvailable: undefined }),
  ];
  const py = JSON.parse(execFileSync("python3", ["-c", `
import sys, json
sys.path.insert(0, "ingest")
import ntrs
cases = json.load(sys.stdin)
print(json.dumps([ntrs.rights_failure(c, str(c.get("id"))) is None for c in cases]))
`], { encoding: "utf8", cwd: join(__dirname, ".."), input: JSON.stringify(cases) }));
  assert.deepEqual(cases.map(c => ntrsRightsFailure(c, String(c.id)) === null), py);
});

test("NTRS: fetchNtrsCitation reads metadata, applies the rule, then reads only that record's .txt", async () => {
  const f = fakeNtrs({ [META("20040111379")]: OK, [TEXT_OK]: FULLTEXT });
  const text = await fetchNtrsCitation(URL_OK, f.impl);
  assert.match(text, /Pioneer 10 crossed/);
  assert.deepEqual(f.asked, [META("20040111379"), TEXT_OK]);
});

test("NTRS: a refused record is never read past its metadata", async () => {
  const f = fakeNtrs({ [META("19770021111")]: ODYSSEY,
    "https://ntrs.nasa.gov/api/citations/19770021111/downloads/19770021111_Update.pdf.txt": "SECRET" });
  await assert.rejects(() => fetchNtrsCitation(URL_BAD, f.impl), /NTRS 19770021111 is refused.*GOV_PERMITTED/);
  assert.deepEqual(f.asked, [META("19770021111")]);
});

test("NTRS: redirects, bad JSON, HTTP errors and oversize responses are refused", async () => {
  await assert.rejects(() => fetchNtrsCitation(URL_OK, fakeNtrs({ [META("20040111379")]: { status: 302, location: "https://evil.example/x" } }).impl), /redirected/);
  await assert.rejects(() => fetchNtrsCitation(URL_OK, fakeNtrs({ [META("20040111379")]: "<html>" }).impl), /not JSON/);
  await assert.rejects(() => fetchNtrsCitation(URL_OK, fakeNtrs({}).impl), /HTTP 404/);
  await assert.rejects(() => fetchNtrsCitation(URL_OK, fakeNtrs({ [META("20040111379")]: OK, [TEXT_OK]: { status: 301, location: "https://evil.example/t" } }).impl), /redirected/);
  const big = "x".repeat(8 * 1024 * 1024 + 1);
  await assert.rejects(() => fetchNtrsCitation(URL_OK, fakeNtrs({ [META("20040111379")]: OK, [TEXT_OK]: big }).impl), /larger than/);
  await assert.rejects(() => fetchNtrsCitation("https://ntrs.nasa.gov/search?q=x", fakeNtrs({}).impl), /takes a citation URL/);
});

const backend = (mode = "item_verified", host = "ntrs.nasa.gov") => async (path: string) => {
  if (path.startsWith("source_endpoints"))
    return [{ id: 31, institution_id: null, host_pattern: host, match_type: "exact", status: "active", trust_mode: mode }];
  if (path.startsWith("source_policy_decisions"))
    return [{ endpoint_id: 31, decision_outcome: "approve", rights_class: "mixed" }];
  throw new Error(path);
};

test("NTRS: fetch_source_text kind=ntrs is gated like every other kind", async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; resetRegistryCache(); setRegistryRequiredForTest(false); });

  await t.test("an unapproved registry does not govern the host at all", async () => {
    resetRegistryCache();
    setRegistryRequiredForTest(false);
    await assert.rejects(() => fetchSourceText(URL_OK, "ntrs"), /not a registered Terraveler source \(unknown host\)/);
  });

  await t.test("once approved, a non-citation URL is refused before any request", async () => {
    resetRegistryCache();
    const f = fakeNtrs({});
    globalThis.fetch = f.impl;
    await ensureRegistry(Date.now(), backend());
    await assert.rejects(() => fetchSourceText("https://ntrs.nasa.gov/search?q=x", "ntrs"), /reads one NASA Technical Reports Server citation/);
    await assert.rejects(() => fetchSourceText("https://ntrs.nasa.gov/api/citations/20040111379", "ntrs"), /reads one NASA/);
    assert.deepEqual(f.asked, []);
  });

  await t.test("kind=ntrs against another governed host is refused", async () => {
    resetRegistryCache();
    await ensureRegistry(Date.now(), backend());
    await assert.rejects(() => fetchSourceText("https://ntrs.nasa.gov.evil.example/citations/20040111379", "ntrs"), /not a registered|reads one NASA/);
  });

  await t.test("an admitted citation returns its text; Odyssey is refused with the reason", async () => {
    resetRegistryCache();
    globalThis.fetch = fakeNtrs({ [META("20040111379")]: OK, [TEXT_OK]: FULLTEXT, [META("19770021111")]: ODYSSEY }).impl;
    await ensureRegistry(Date.now(), backend());
    const got = await fetchSourceText(URL_OK, "ntrs");
    assert.match(got.text, /returned data/);
    assert.equal(got.truncated, false);
    await assert.rejects(() => fetchSourceText(URL_BAD, "ntrs"), /GOV_PERMITTED/);
  });

  await t.test("receipt retention: allowed on the item_verified host, for a citation URL only; not host-wide trust", async () => {
    resetRegistryCache();
    globalThis.fetch = fakeNtrs({ [META("20040111379")]: OK, [TEXT_OK]: FULLTEXT, [META("19770021111")]: ODYSSEY }).impl;
    await ensureRegistry(Date.now(), backend());
    const got = await fetchSourceText(URL_OK, "ntrs", undefined, true);
    assert.match(got.text, /returned data/);
    // the rule still decides per record, even with retention required
    await assert.rejects(() => fetchSourceText(URL_BAD, "ntrs", undefined, true), /GOV_PERMITTED/);
    assert.equal(await ntrsRetentionAllowed(URL_OK), true);
    assert.equal(await ntrsRetentionAllowed("https://ntrs.nasa.gov/search?q=x"), false);
    assert.equal(await ntrsRetentionAllowed("https://ntrs.nasa.gov.evil.example/citations/20040111379"), false);
    // an endpoint that is not item_verified does not retain
    resetRegistryCache();
    await ensureRegistry(Date.now(), backend("link_only"));
    assert.equal(await ntrsRetentionAllowed(URL_OK), false);
    // a receipt is recorded for an admitted citation, and refused for a host that is not NTRS
    resetRegistryCache();
    await ensureRegistry(Date.now(), backend());
    const rpc = async (_n: string, a: any) => ({ id: "00000000-0000-4000-8000-000000000000", response_sha256: "a".repeat(64), arguments_sha256: "b".repeat(64), created_at: new Date().toISOString(), a });
    const env = { EDITORIAL_MCP_RECEIPTS_ENABLED: "1" };
    const ok = await recordMCPConsultation("fetch_source_text", { url: URL_OK, kind: "ntrs" },
      { url: URL_OK, kind: "ntrs", lang: null, text: FULLTEXT, truncated: false, total_length: FULLTEXT.length }, env, rpc as any);
    assert.ok(ok);
    await assert.rejects(() => recordMCPConsultation("fetch_source_text", { url: "https://ntrs.nasa.gov/search", kind: "ntrs" },
      { url: "https://ntrs.nasa.gov/search", kind: "ntrs", text: "x" }, env, rpc as any), /not authorized for raw-text receipt/);
  });

  await t.test("delivery: a citation receipt is whitelisted and retained as public domain; nothing else on the host is", async () => {
    resetRegistryCache();
    await ensureRegistry(Date.now(), backend());
    const entry = await sourceRegistryEntry(URL_OK, {});
    assert.deepEqual({ w: entry?.whitelisted, r: entry?.retained, rc: entry?.rights_class }, { w: true, r: true, rc: "public_domain" });
    const other = await sourceRegistryEntry("https://ntrs.nasa.gov/search?q=x", {});
    assert.equal(other?.retained, false);
    resetRegistryCache();
    await ensureRegistry(Date.now(), backend("link_only"));
    assert.notEqual((await sourceRegistryEntry(URL_OK, {}))?.rights_class, "public_domain");
  });
});

const RESULTS = {
  results: [
    { id: 19770021111, title: "Pioneer Odyssey", stiType: "SPECIAL_PUBLICATION", distribution: "PUBLIC", disseminated: "DOCUMENT_AND_METADATA",
      copyright: ODYSSEY.copyright, downloadsAvailable: true, downloads: ODYSSEY.downloads, publications: [{ publicationDate: "1977-01-01T00:00:00Z" }] },
    { id: 20040111379, title: "A public-use paper", stiType: "CONFERENCE_PAPER", distribution: "PUBLIC", disseminated: "DOCUMENT_AND_METADATA",
      copyright: OK.copyright, downloadsAvailable: true, downloads: OK.downloads, publications: [{ publicationDate: "1995-01-01T00:00:00Z" }] },
    { id: 20100001234, title: "No rights shown" },
    { id: "bad id", title: "dropped" },
  ],
};

test("NTRS search: candidates say whether rights pass; a search admits nothing", async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; resetRegistryCache(); setRegistryRequiredForTest(false); resetNtrsRateLimit(); });
  resetRegistryCache(); resetNtrsRateLimit();
  await ensureRegistry(Date.now(), backend());

  const asked: string[] = [];
  const impl = (async (input: any) => { asked.push(String(input)); return new Response(JSON.stringify(RESULTS), { status: 200 }); }) as typeof fetch;
  const out = await ntrsSearch('Pioneer "10" +Jupiter (flyby)', "en", 50, impl);

  const u = new URL(asked[0]);
  assert.equal(u.origin + u.pathname, "https://ntrs.nasa.gov/api/citations/search");
  assert.equal(u.searchParams.get("page.size"), "10", "hard rows ceiling");
  assert.equal(u.searchParams.get("q"), "Pioneer 10 Jupiter flyby", "operator characters never reach the query");

  assert.deepEqual(out.map(c => c.url), [URL_OK, "https://ntrs.nasa.gov/citations/20100001234", URL_BAD]);
  assert.ok(out.every(c => c.kind === "ntrs" && c.adapter === "ntrs_search" && c.source_url === c.url));
  assert.match(out[0].hint, /rights pass the NTRS rule/);
  assert.match(out[0].hint, /\(1995\)/);
  assert.match(out[1].hint, /rights not shown in search results; checked at fetch/);
  assert.match(out[2].hint, /rights FAIL.*GOV_PERMITTED/);
  assert.equal(out[0].license, "Public domain (NASA NTRS: public use permitted, no copyright indication, no third-party material)");
  assert.match(out[2].license, /^not admitted/);
});

test("NTRS search: refuses before any request when ntrs is not governed, rejects odd shapes, and rate-limits", async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; resetRegistryCache(); setRegistryRequiredForTest(false); resetNtrsRateLimit(); });
  let calls = 0;
  const impl = (async () => { calls++; return new Response(JSON.stringify({ nope: 1 }), { status: 200 }); }) as typeof fetch;

  resetRegistryCache(); resetNtrsRateLimit(); setRegistryRequiredForTest(false);
  await assert.rejects(() => ntrsSearch("pioneer", "en", 5, impl), /not an active governed endpoint/);
  assert.equal(calls, 0);

  await ensureRegistry(Date.now(), backend());
  await assert.rejects(() => ntrsSearch("pioneer", "en", 5, impl), /unexpected response/);
  assert.deepEqual(await ntrsSearch("+-()", "en", 5, impl), [], "a query of only operators searches nothing");

  resetNtrsRateLimit();
  for (let i = 0; i < 20; i++) await ntrsSearch("pioneer", "en", 5, impl).catch(() => {});
  await assert.rejects(() => ntrsSearch("pioneer", "en", 5, impl), /rate limit/);
});

test("NTRS search: the adapter is dispatched by searchSources and its failure is named, not fatal", async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; resetRegistryCache(); setRegistryRequiredForTest(false); resetNtrsRateLimit(); });
  resetRegistryCache(); resetNtrsRateLimit();
  await ensureRegistry(Date.now(), backend());
  assert.equal(typeof ADAPTER_FNS.ntrs_search, "function");
  globalThis.fetch = (async () => new Response(JSON.stringify(RESULTS), { status: 200 })) as typeof fetch;
  const row = { id: 1, adapter: "ntrs_search", config: {}, capability: "search", priority: 60, max_candidates: 5, endpoint_id: 31, institution_id: null, notes: null };
  const res = await searchSources("pioneer", "en", 24, [row]);
  assert.equal(res.adapters_unimplemented.length, 0);
  assert.equal(res.candidates.length, 3);
  globalThis.fetch = (async () => new Response("boom", { status: 500 })) as typeof fetch;
  const failed = await searchSources("pioneer", "en", 24, [row]);
  assert.equal(failed.adapters_failed[0].adapter, "ntrs_search");
});

test("NTRS: the SQL migration agrees with the code (Carta version, path pattern, strategy)", () => {
  const sql = readFileSync(join(__dirname, "..", "supabase", "source_ntrs.sql"), "utf8");
  const carta = /CARTA_VERSION = "([^"]+)"/.exec(readFileSync(join(__dirname, "..", "lib", "carta.ts"), "utf8"))![1];
  const vocab = JSON.parse(readFileSync(join(__dirname, "..", "vocab", "ntrs.json"), "utf8"));
  assert.match(sql, new RegExp(`'human-v1', 'human-v1', '${carta.replace(".", "\\.")}', 'human'`));
  assert.ok(sql.includes(`array['${vocab.citation_path_pattern}']`));
  assert.ok(sql.includes("'ntrs_citation'"));
  assert.ok(sql.includes(`'${vocab.host}'`));
});
