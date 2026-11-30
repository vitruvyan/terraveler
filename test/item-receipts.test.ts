import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
process.env.POSTGREST_URL = "https://data.invalid";
process.env.POSTGREST_SERVICE_KEY = "fixture";

const ID = "worldencompassed16drak";
const TEXT_URL = `https://archive.org/download/${ID}/${ID}_djvu.txt`;
const CDN_URL = `https://ia800808.us.archive.org/1/items/${ID}/${ID}_djvu.txt`;
const row = (over: Record<string, unknown> = {}) => ({
  id: 7, verification_strategy: "archive_org_metadata", item_identifier: ID, verdict: "public_domain",
  rights_basis: "us_publication_year", decided_by_actor_type: "system", ...over,
});
const receiptId = "00000000-0000-4000-8000-000000000009";

async function setup() {
  const mod = await import("../lib/sourceSearch");
  mod.resetRegistryCache(); mod.setRegistryRequiredForTest(false);
  return mod;
}
const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });

test("archiveTextRef maps /details/<id> to the id's own OCR text and refuses anything else", async () => {
  const { archiveTextRef } = await import("../lib/sourceSearch");
  const want = { identifier: ID, text_url: TEXT_URL };
  assert.deepEqual(archiveTextRef(`https://archive.org/details/${ID}`), want);
  assert.deepEqual(archiveTextRef(`https://www.archive.org/details/${ID}/page/n5`), want);
  assert.deepEqual(archiveTextRef(TEXT_URL), want);
  assert.deepEqual(archiveTextRef(CDN_URL)?.identifier, ID);
  for (const bad of [
    `https://archive.org/download/${ID}/${ID}.pdf`, `https://archive.org/download/${ID}/other_djvu.txt`,
    `https://archive.org/download/${ID}/${ID}_djvu.txt?x=1`, `http://archive.org/details/${ID}`,
    `https://archive.org.evil.example/details/${ID}`, `https://archive.org/details/`, `https://archive.org/search?query=x`,
    `https://ia800808.us.archive.org/1/items/${ID}/other.txt`, `https://ia800808.us.archive.org/details/${ID}`,
    `https://user@archive.org/details/${ID}`, `https://archive.org/details/${ID}/..%2Fother`,
  ]) assert.equal(archiveTextRef(bad), null, bad);
  // Agrees with the SQL twin's pinned apex cases.
  const cases = JSON.parse(readFileSync("test/fixtures/archive-identifier-cases.json", "utf8")).cases as [string, string | null][];
  for (const [url, id] of cases) {
    if (id === null) continue; // new URL() normalises scheme case and default port, so only agreement on named items is pinned
    const ref = archiveTextRef(url);
    if (ref) assert.equal(ref.identifier, id, url);
  }
});

test("itemRetentionAllowed: cleared PD/CC only; uncleared, held, revoked, other-item and wrong-trust refused", async () => {
  const { itemRetentionAllowed } = await setup();
  const ask = (r: unknown, url = TEXT_URL) => itemRetentionAllowed(url, ID, async () => r);
  assert.equal(await ask(row()), true);
  assert.equal(await ask(row({ verdict: "creative_commons", rights_basis: "explicit_licence" })), true);
  assert.equal(await ask(row({ verdict: "public_domain", rights_basis: "human_clearance", decided_by_actor_type: "human" })), true);
  assert.equal(await ask(null), false, "uncleared item");
  assert.equal(await ask({ id: null, verdict: null }), false, "all-null composite");
  assert.equal(await ask(row({ verdict: "needs_human_review", rights_basis: null })), false, "held");
  assert.equal(await ask(row({ verdict: "rejected", rights_basis: null })), false, "revoked or rejected");
  assert.equal(await ask(row({ verdict: "in_copyright" })), false, "non-PD/CC rights class");
  assert.equal(await ask(row({ item_identifier: "someotheritem" })), false, "row for a different item");
  assert.equal(await ask(row(), `https://archive.org/download/someotheritem/someotheritem_djvu.txt`), false, "url names another item");
  assert.equal(await itemRetentionAllowed(TEXT_URL, ID, async () => { throw Error("db down"); }), false, "fails closed");
});

test("sourceRegistryEntry admits a cleared item's own OCR text for a delivery, and only that", async () => {
  const { sourceRegistryEntry } = await setup();
  const on = { ITEM_RECEIPTS_ENABLED: "1" };
  const cleared = await sourceRegistryEntry(TEXT_URL, on, async () => row());
  assert.equal(cleared?.whitelisted, true); assert.equal(cleared?.retained, true); assert.equal(cleared?.rights_class, "public_domain");
  for (const [label, entry] of [
    ["flag off", await sourceRegistryEntry(TEXT_URL, {}, async () => row())],
    ["uncleared", await sourceRegistryEntry(TEXT_URL, on, async () => null)],
    ["held", await sourceRegistryEntry(TEXT_URL, on, async () => row({ verdict: "needs_human_review", rights_basis: null }))],
    ["details page, not the text", await sourceRegistryEntry(`https://archive.org/details/${ID}`, on, async () => row())],
    ["db down", await sourceRegistryEntry(TEXT_URL, on, async () => { throw Error("db down"); })],
  ] as const) assert.ok(!(entry?.whitelisted && entry?.retained), label);
});

test("fetch_source_text records a receipt for a cleared archive.org item (details URL mapped), flag off is today's behaviour", async () => {
  const { fetchSourceText } = await setup();
  const { recordMCPConsultation } = await import("../lib/mcpConsultations");
  const old = globalThis.fetch; const requested: string[] = [];
  globalThis.fetch = async (input: any) => {
    requested.push(String(input));
    if (String(input) === TEXT_URL) return redirect(CDN_URL);
    if (String(input) === CDN_URL) return new Response("Full OCR text of the voyage.", { status: 200 });
    throw Error("unexpected " + input);
  };
  let rpcs = 0, recorded: any = null;
  const itemRpc = async (name: string, a: any) => { assert.equal(name, "source_item_verification_for"); assert.equal(a.p_identifier, ID); rpcs++; return row(); };
  const writeRpc = async (name: string, a: any) => {
    if (name === "source_item_verification_for") return itemRpc(name, a);
    recorded = a;
    return { id: receiptId, response_sha256: "a".repeat(64), arguments_sha256: "b".repeat(64), created_at: "2026-11-30T10:00:00Z" };
  };
  try {
    // Flag off: refused exactly as on main, nothing requested.
    await assert.rejects(fetchSourceText(`https://archive.org/details/${ID}`, "archive", undefined, true, false, itemRpc), /per-item verification or link-only/);
    assert.equal(rpcs, 0); assert.deepEqual(requested, []);
    // Flag on, cleared: the details page maps to the OCR text, redirect to the CDN node of the SAME item is followed.
    const f = await fetchSourceText(`https://archive.org/details/${ID}`, "archive", undefined, true, true, itemRpc);
    assert.equal(f.text, "Full OCR text of the voyage."); assert.equal(f.fetched_url, TEXT_URL);
    assert.deepEqual(requested, [TEXT_URL, CDN_URL]);
    const snap = { url: f.fetched_url, kind: "archive", lang: null, text: f.text, truncated: false, total_length: f.total_length, note: "n" };
    const env = { EDITORIAL_MCP_RECEIPTS_ENABLED: "1", ITEM_RECEIPTS_ENABLED: "1" };
    const rec = await recordMCPConsultation("fetch_source_text", { url: `https://archive.org/details/${ID}`, kind: "archive", lang: null }, snap, env, writeRpc);
    assert.equal(rec?.id, receiptId); assert.equal(recorded.p_tool, "fetch_source_text");
    // The receipt RPC requires arguments.url === response url: the details page is recorded as the text file read.
    assert.equal(recorded.p_arguments.url, TEXT_URL); assert.equal(JSON.parse(recorded.p_response_text).url, recorded.p_arguments.url);
    // Same snapshot, flag off at record time: refused.
    await assert.rejects(recordMCPConsultation("fetch_source_text", {}, snap, { EDITORIAL_MCP_RECEIPTS_ENABLED: "1" }, writeRpc), /not authorized for raw-text receipt storage/);
    // Revoked between fetch and record: refused.
    recorded = null;
    await assert.rejects(recordMCPConsultation("fetch_source_text", {}, snap, env, async (n: string) => n === "source_item_verification_for" ? null : (recorded = 1)), /not authorized/);
    assert.equal(recorded, null);
    // A forged snapshot naming a different item than the one cleared is refused.
    await assert.rejects(recordMCPConsultation("fetch_source_text", {}, { ...snap, url: "https://archive.org/download/another/another_djvu.txt" }, env,
      async (n: string, a: any) => n === "source_item_verification_for" ? row({ item_identifier: a.p_identifier, verdict: "rejected", rights_basis: null }) : (recorded = 1)), /not authorized/);
  } finally { globalThis.fetch = old; }
});

test("uncleared, held and revoked items are refused before any request; a redirect to another item is refused", async () => {
  const { fetchSourceText } = await setup();
  const old = globalThis.fetch; const requested: string[] = [];
  globalThis.fetch = async (input: any) => {
    requested.push(String(input));
    if (String(input) === TEXT_URL) return redirect(`https://ia800808.us.archive.org/1/items/another/another_djvu.txt`);
    throw Error("the other item must never be requested: " + input);
  };
  const go = (r: unknown) => fetchSourceText(`https://archive.org/details/${ID}`, "archive", undefined, true, true, async () => r);
  try {
    for (const r of [null, row({ verdict: "needs_human_review", rights_basis: null }), row({ verdict: "rejected", rights_basis: null })]) {
      await assert.rejects(go(r), /per-item verification or link-only/);
      assert.deepEqual(requested, []);
    }
    await assert.rejects(go(row()), /not authorized for raw-text retention/);
    assert.deepEqual(requested, [TEXT_URL]);
    // Redirect to another archive.org item through the apex is refused too.
    requested.length = 0;
    globalThis.fetch = async (input: any) => { requested.push(String(input)); return redirect("https://archive.org/download/another/another_djvu.txt"); };
    await assert.rejects(go(row()), /not authorized for raw-text retention/);
    assert.deepEqual(requested, [TEXT_URL]);
  } finally { globalThis.fetch = old; }
});

test("item clearance never widens host trust: retention stays false for the host and for non-text files", async () => {
  const { sourceTextRetentionAllowed, fetchSourceText } = await setup();
  assert.equal(await sourceTextRetentionAllowed(TEXT_URL), false);
  const old = globalThis.fetch; globalThis.fetch = async () => { throw Error("no request expected"); };
  try {
    await assert.rejects(fetchSourceText(`https://archive.org/download/${ID}/${ID}.pdf`, "archive", undefined, true, true, async () => row()), /per-item verification or link-only/);
    await assert.rejects(fetchSourceText(`https://archive.org/details/${ID}`, "archive", undefined, false, true, async () => row()).then(() => { throw Error("fetched"); }), /no request expected|fetched/);
  } finally { globalThis.fetch = old; }
});
