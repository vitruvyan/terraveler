import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
process.env.POSTGREST_URL = "https://data.invalid";
process.env.POSTGREST_SERVICE_KEY = "fixture";

const call = (name: string, args: unknown) =>
  new Request("http://local/api/mcp", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });

test("fetch_source_text on a missing page returns not_found and never records a consultation", async () => {
  const { POST } = await import("../app/api/mcp/route");
  const { resetRegistryCache } = await import("../lib/sourceSearch");
  const old = globalThis.fetch, oldFlag = process.env.EDITORIAL_MCP_RECEIPTS_ENABLED;
  let writes = 0, page = "missing";
  process.env.EDITORIAL_MCP_RECEIPTS_ENABLED = "1";
  resetRegistryCache();
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/source_endpoints")) return Response.json([{ id: 1, institution_id: 1, host_pattern: "fr.wikisource.org", match_type: "exact", status: "active", trust_mode: "domain_trusted" }]);
    if (url.pathname.endsWith("/source_policy_decisions")) return Response.json([{ id: 1, endpoint_id: 1, decision_outcome: "approve", rights_class: "public_domain" }]);
    if (url.hostname === "fr.wikisource.org")
      return Response.json(page === "maxlag" ? { error: { code: "maxlag", info: "Waiting for a database server" } } : page === "missing" ? { error: { code: "missingtitle", info: "The page you specified doesn't exist." } }
        : { parse: { title: "T", text: { "*": "<p>Texte reel du chapitre.</p>" } } });
    if (url.pathname.endsWith("/rpc/editorial_record_mcp_consultation")) {
      writes++;
      if (page === "storage-down") return new Response("down", { status: 503 });
      return Response.json({ id: "00000000-0000-4000-8000-000000000001", response_sha256: "a".repeat(64), arguments_sha256: "b".repeat(64), created_at: "2026-11-16T21:00:00Z" });
    }
    throw Error("Unexpected request " + url.pathname);
  };
  const args = { url: "https://fr.wikisource.org/wiki/Voyage_de_La_P%C3%A9rouse_autour_du_monde/Tome_3/Chapitre_XX", kind: "wikisource", lang: "fr" };
  try {
    const missing = await (await POST(call("fetch_source_text", args))).json();
    assert.equal(missing.result.isError, false);
    const sc = missing.result.structuredContent;
    assert.equal(sc.found, false); assert.equal(sc.error, "not_found"); assert.equal(sc.consultation, null);
    assert.doesNotMatch(JSON.stringify(missing), /could not be recorded/);
    assert.equal(writes, 0, "recordMCPConsultation must not be called for a missing page");

    // a transient API error on an existing page is an error, never not_found
    page = "maxlag"; writes = 0;
    const lagged = await (await POST(call("fetch_source_text", args))).json();
    assert.equal(lagged.result.isError, true);
    assert.doesNotMatch(JSON.stringify(lagged), /not_found|does not exist/);
    assert.match(JSON.stringify(lagged), /maxlag/);
    assert.equal(writes, 0);

    // a real page still records
    page = "present";
    const ok = await (await POST(call("fetch_source_text", args))).json();
    assert.equal(ok.result.structuredContent.consultation_status, "recorded"); assert.equal(writes, 1);

    // real storage failures keep their message
    page = "storage-down";
    const failed = await (await POST(call("fetch_source_text", args))).json();
    assert.equal(failed.result.isError, true);
    assert.match(JSON.stringify(failed), /could not be recorded/);
  } finally { globalThis.fetch = old; resetRegistryCache(); if (oldFlag === undefined) delete process.env.EDITORIAL_MCP_RECEIPTS_ENABLED; else process.env.EDITORIAL_MCP_RECEIPTS_ENABLED = oldFlag; }
});

test("isMissingPageText treats whitespace-only text as missing", async () => {
  const { isMissingPageText } = await import("../lib/sourceSearch");
  assert.equal(isMissingPageText({ text: " \n", truncated: false, total_length: 2 }), true);
  assert.equal(isMissingPageText({ text: "x", truncated: false, total_length: 1 }), false);
});

test("suggest_source task_id appends the canonical Gap ID token once; invalid ids are refused", async () => {
  const { POST } = await import("../app/api/mcp/route");
  const old = globalThis.fetch;
  const reasons: unknown[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/contributors"))
      return Response.json([{ id: 1, handle: "tester", rank: "scribe", status: "active", api_key_hash: createHash("sha256").update("k").digest("hex") }]);
    if (url.pathname.endsWith("/rpc/mcp_propose_source")) {
      reasons.push(JSON.parse(String(init?.body)).p_reason);
      return Response.json({ id: 7, is_new: true });
    }
    if (url.pathname.endsWith("/audit_log")) return Response.json([{}]);
    throw Error("Unexpected request " + url.pathname);
  };
  const base = { handle: "tester", api_key: "k", target_url: "https://archive.org/details/example" };
  try {
    await POST(call("suggest_source", { ...base, task_id: 42, context: { reason: "Primary journal" } }));
    await POST(call("suggest_source", { ...base, task_id: 42 }));
    await POST(call("suggest_source", { ...base, task_id: 42, context: { reason: "Resolves Gap ID 42 directly" } }));
    await POST(call("suggest_source", { ...base, context: { reason: "Plain" } }));
    await POST(call("suggest_source", base));
    assert.deepEqual(reasons, ["Primary journal\nGap ID 42", "Gap ID 42", "Resolves Gap ID 42 directly", "Plain", null]);
    for (const r of reasons.slice(0, 3)) assert.equal(String(r).match(/Gap ID 42/g)!.length, 1);
    // the token is exactly what relatedSourcesForGaps's mechanical pattern matches
    assert.match(String(reasons[0]), /\bgap[\s_-]*(?:id)?[\s_-]*#?[\s_-]*0*42\b/i);

    for (const bad of ["42", 4.5, -1, 0, "abc", {}, true]) {
      const before: number = reasons.length;
      const res = await (await POST(call("suggest_source", { ...base, task_id: bad }))).json();
      assert.equal(res.result.isError, true, `task_id ${JSON.stringify(bad)} must be refused`);
      assert.match(JSON.stringify(res), /task_id must be a positive integer/);
      assert.equal(reasons.length, before, "a refused call must not reach the database");
    }
  } finally { globalThis.fetch = old; }
});
