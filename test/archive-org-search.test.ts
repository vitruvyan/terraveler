import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  archiveLicense, archiveOrgSearch, resetArchiveRateLimit, searchSources,
  setRegistryRequiredForTest, type AdapterRow,
} from "../lib/sourceSearch";

// Seeds are the authority here, as in source-search.test.ts.
setRegistryRequiredForTest(false);

const ROW: AdapterRow = {
  id: 9, adapter: "archive_org_search", config: {}, capability: "search",
  priority: 50, max_candidates: 5, endpoint_id: null, institution_id: 4, notes: null,
};

function docs(...d: any[]) {
  return { response: { numFound: d.length, docs: d } };
}

async function withFetch<T>(impl: (url: string, init?: RequestInit) => Promise<Response>, fn: () => Promise<T>): Promise<T> {
  const orig = global.fetch;
  global.fetch = (async (u: any, i: any) => impl(String(u), i)) as typeof fetch;
  resetArchiveRateLimit();
  try { return await fn(); } finally { global.fetch = orig; }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test("archive.org search: record to candidate mapping", async () => {
  const seen: Array<{ url: string; init?: RequestInit }> = [];
  const out = await withFetch(async (url, init) => {
    seen.push({ url, init });
    return json(docs(
      { identifier: "voyageroundworld21lapr", title: "A voyage round the world", date: "1799-01-01T00:00:00Z", creator: "La Pérouse", language: ["eng"] },
      { identifier: "modernbook", title: "Modern", date: "1999" },
      { identifier: "bad id/../x", title: "Rejected identifier" },
    ));
  }, () => archiveOrgSearch("La Pérouse", "en", 5));

  assert.equal(out.length, 2);
  const [a, b] = out;
  assert.equal(a.kind, "archive");
  assert.equal(a.url, "https://archive.org/details/voyageroundworld21lapr");
  assert.equal(a.source_url, a.url);
  assert.equal(a.adapter, "archive_org_search");
  assert.equal(a.lang, "en");
  assert.match(a.license, /^Public domain/);
  assert.match(a.hint, /requires per-item clearance before text can be retained/);
  assert.equal(b.license, "unknown");
  assert.match(b.hint, /rights unknown; requires per-item clearance before text can be retained/);
  // A candidate points at the item page, never at a text file: it can't be a receipt.
  assert.ok(out.every((c) => /^https:\/\/archive\.org\/details\/[^/]+$/.test(c.url)));
  assert.equal(seen.length, 1);
  const ua = String((seen[0].init?.headers as Record<string, string>)["User-Agent"]);
  assert.doesNotMatch(ua, /@/);
});

test("archive.org search: PD heuristic is date, or explicit PD/CC licenseurl, nothing else", () => {
  assert.equal(archiveLicense({ date: "1799" }).clear, true);
  assert.equal(archiveLicense({ date: "1928-12-31" }).clear, true);
  assert.equal(archiveLicense({ date: "1929" }).clear, false);
  assert.equal(archiveLicense({}).clear, false);
  assert.equal(archiveLicense({ date: "n.d." }).license, "unknown");
  assert.equal(archiveLicense({ date: ["1850", "2010"] }).clear, true);
  assert.equal(archiveLicense({ date: "2001", licenseurl: "https://creativecommons.org/publicdomain/mark/1.0/" }).clear, true);
  assert.equal(archiveLicense({ date: "2001", licenseurl: "https://creativecommons.org/publicdomain/zero/1.0/" }).clear, true);
  const cc = archiveLicense({ date: "2001", licenseurl: "https://creativecommons.org/licenses/by-sa/4.0/" });
  assert.equal(cc.clear, true);
  assert.match(cc.license, /^Creative Commons/);
  // NC / ND licences are not clearly open for this project.
  assert.equal(archiveLicense({ date: "2001", licenseurl: "https://creativecommons.org/licenses/by-nc/4.0/" }).clear, false);
});

test("archive.org search: the query is encoded and Lucene operators neutralised", async () => {
  let requested = "";
  await withFetch(async (url) => { requested = url; return json(docs()); },
    () => archiveOrgSearch('La Pérouse & "Castries" OR title:x', "en", 50));
  const u = new URL(requested);
  assert.equal(u.origin + u.pathname, "https://archive.org/advancedsearch.php");
  const q = u.searchParams.get("q")!;
  assert.equal(q, "(La Pérouse Castries OR title x) AND mediatype:texts");
  assert.deepEqual(u.searchParams.getAll("fl[]"), ["identifier", "title", "date", "creator", "licenseurl", "language"]);
  assert.equal(u.searchParams.get("output"), "json");
  assert.equal(u.searchParams.get("rows"), "10", "rows is bounded regardless of the row's max_candidates");
  assert.doesNotMatch(requested, /[ "&]q=|\s/);
});

test("archive.org search: bounded by max_candidates", async () => {
  const many = Array.from({ length: 8 }, (_, i) => ({ identifier: `item${i}`, title: `T${i}`, date: "1800" }));
  const out = await withFetch(async () => json(docs(...many)), () => archiveOrgSearch("voyage", "en", 3));
  assert.equal(out.length, 3);
});

test("archive.org search: an empty subject makes no request", async () => {
  let called = false;
  const out = await withFetch(async () => { called = true; return json(docs()); }, () => archiveOrgSearch(' "": ', "en", 3));
  assert.deepEqual(out, []);
  assert.equal(called, false);
});

test("archive.org search: failure is reported in adapters_failed, not thrown", async () => {
  const r = await withFetch(async () => json({}, 503), () => searchSources("La Pérouse", "en", 24, [ROW]));
  assert.deepEqual(r.candidates, []);
  assert.equal(r.adapters_failed.length, 1);
  assert.equal(r.adapters_failed[0].adapter, "archive_org_search");
  assert.match(r.adapters_failed[0].why, /HTTP 503/);

  const bad = await withFetch(async () => json({ nope: true }), () => searchSources("x", "en", 24, [ROW]));
  assert.match(bad.adapters_failed[0].why, /unexpected response/);

  const boom = await withFetch(async () => { throw new Error("network down"); }, () => searchSources("x", "en", 24, [ROW]));
  assert.match(boom.adapters_failed[0].why, /network down/);
});

test("archive.org search: rate limited per process", async () => {
  await withFetch(async () => json(docs()), async () => {
    for (let i = 0; i < 6; i++) await archiveOrgSearch("voyage", "en", 3);
    await assert.rejects(() => archiveOrgSearch("voyage", "en", 3), /rate limit/);
  });
});

test("archive.org search: pooled through search_sources when the row is in the roster", async () => {
  const r = await withFetch(async () => json(docs({ identifier: "abc", title: "T", date: "1800" })),
    () => searchSources("voyage", "en", 24, [ROW]));
  assert.equal(r.candidates.length, 1);
  assert.deepEqual(r.adapters_unimplemented, []);
});

test("archive.org search: with no enabled row the adapter is never called", async () => {
  let called = false;
  const r = await withFetch(async () => { called = true; return json(docs()); },
    () => searchSources("voyage", "en", 24, []));
  assert.equal(called, false);
  assert.deepEqual(r.candidates, []);
});

test("archive.org search: the migration inserts the row disabled and is re-runnable", () => {
  const sql = readFileSync(new URL("../supabase/source_search_adapter_archive_org.sql", import.meta.url), "utf8");
  assert.match(sql, /'archive_org_search'[^;]*'search',\s*false,/s);
  assert.match(sql, /where not exists \(select 1 from source_search_adapters where adapter = 'archive_org_search'\)/);
  assert.doesNotMatch(sql, /enabled\s*=\s*true[^\n]*\n[^-]/);
});
