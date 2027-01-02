import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fetchNasaPage, fetchSourceText, nasaRetentionAllowed, resetRegistryCache, ensureRegistry, setRegistryRequiredForTest, sourceRegistryEntry } from "../lib/sourceSearch";
import { recordMCPConsultation } from "../lib/mcpConsultations";
import RULE from "../vocab/nasa_web.json";

const URL_OK = "https://www.nasa.gov/history/50-years-ago-apollo-17-lands-at-taurus-littrow/";
const page = (center: string, body: string) => `<main><p class="article-author-name">A. Writer</p><p class="article-author-title">${center}</p><div class="entry-content">${body}</div></main>`;
const answering = (body: string, status = 200, headers: Record<string, string> = {}) =>
  (async () => new Response(status >= 300 && status < 400 ? null : body, { status, headers })) as unknown as typeof fetch;

/** The registry as supabase/source_nasa_web.sql leaves it, or with the hosts in another status. */
async function registry(status = "active") {
  resetRegistryCache();
  setRegistryRequiredForTest(true);
  await ensureRegistry(Date.now(), async (path: string) => path.startsWith("source_endpoints")
    ? [{ id: 90, institution_id: 9, host_pattern: "www.nasa.gov", match_type: "exact", status, trust_mode: "item_verified" }]
    : [{ id: 900, endpoint_id: 90, decision_outcome: "approve", rights_class: "mixed" }]);
}
afterEach(() => { resetRegistryCache(); setRegistryRequiredForTest(false); });

test("NASA web: the article's text is returned; a refused page returns its reason, never its text", async () => {
  assert.equal(await fetchNasaPage(URL_OK, answering(page("Johnson Space Center", "<p>The crew &amp; the valley.</p>"))), "The crew & the valley.");
  await assert.rejects(fetchNasaPage(URL_OK, answering(page("Jet Propulsion Laboratory", "<p>SECRET</p>"))), (e: Error) => /not a NASA field center/.test(e.message) && !/SECRET/.test(e.message));
  await assert.rejects(fetchNasaPage(URL_OK, answering(page("Johnson Space Center", "<p>Copyright 1995 by E. Jones</p>"))), /refused.*copyright/i);
  await assert.rejects(fetchNasaPage(URL_OK, answering("", 301, { location: "https://evil.example/" })), /has not been checked/);
  await assert.rejects(fetchNasaPage(URL_OK, answering("", 503)), /HTTP 503/);
  assert.equal(await fetchNasaPage(URL_OK, answering("", 404)), "");
  await assert.rejects(fetchNasaPage("https://www.jhuapl.edu/news/news-releases/a", answering("x")), /www\.nasa\.gov or science\.nasa\.gov/);
});

test("NASA web: nothing is read or kept unless the host is an active item_verified endpoint", async () => {
  await registry();
  assert.equal(await nasaRetentionAllowed(URL_OK), true);
  assert.equal(await nasaRetentionAllowed("https://www.nasa.gov/wp-content/uploads/a.htm"), false);
  const entry = await sourceRegistryEntry(URL_OK);
  assert.deepEqual([entry?.whitelisted, entry?.retained, entry?.rights_class, entry?.decision_id], [true, true, "public_domain", 900]);
  await registry("quarantined");
  assert.equal(await nasaRetentionAllowed(URL_OK), false);
  await assert.rejects(fetchSourceText(URL_OK, "nasa"), /refusing to fetch/);
});

test("NASA web: a receipt is stored for kind nasa on a governed page, and refused when the host is not active", async () => {
  const env = { EDITORIAL_MCP_RECEIPTS_ENABLED: "1" };
  const receipt = { id: "11111111-1111-4111-8111-111111111111", response_sha256: "a".repeat(64), arguments_sha256: "b".repeat(64), created_at: "2027-01-01T00:00:00Z" };
  const rpc = (async () => receipt) as never;
  const args = { url: URL_OK, kind: "nasa", lang: null };
  await registry();
  assert.equal((await recordMCPConsultation("fetch_source_text", args, { ...args, text: "t" }, env, rpc))?.id, receipt.id);
  // The same page under another kind was not read by the NASA reader, so nothing vouches for it.
  await assert.rejects(recordMCPConsultation("fetch_source_text", { ...args, kind: "wikipedia" }, { ...args, kind: "wikipedia", text: "t" }, env, rpc), /not authorized/);
  await registry("quarantined");
  await assert.rejects(recordMCPConsultation("fetch_source_text", args, { ...args, text: "t" }, env, rpc), /not authorized/);
});

test("NASA web: the SQL, the rule and the code agree", () => {
  const sql = (f: string) => readFileSync(join(__dirname, "..", "supabase", f), "utf8");
  const source = sql("source_nasa_web.sql");
  // The Carta the decision was taken under (v0.12, January 2027): a record, which later amendments do not rewrite.
  assert.ok(source.includes("'human-v1', 'human-v1', '0.12'"), "source_nasa_web.sql keeps the Carta it was decided under");
  assert.ok(source.includes(`array['${RULE.path_pattern}']`));
  for (const host of RULE.hosts) assert.ok(source.includes(`'${host}'`));
  for (const f of ["editorial_fetch_source_modes.sql", "editorial_mcp_plans.sql", "editorial_commons_images.sql"])
    assert.match(sql(f), /'pares','ntrs','nasa'\)/, f);
});
