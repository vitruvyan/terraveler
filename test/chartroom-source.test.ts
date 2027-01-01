import { test } from "node:test";
import assert from "node:assert/strict";

type Call = { url: string; body: any };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

test("a person suggests a source", async (t) => {
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  process.env.SUPABASE_URL = "https://mock-supabase.example.com";
  process.env.SUPABASE_SERVICE_KEY = "mock-key";
  process.env.SUPABASE_AUTH_URL = "https://mock-auth.example.com";
  process.env.SUPABASE_AUTH_KEY = "mock-auth-key";
  const { POST } = await import("../app/api/chartroom/source/route");

  async function send(body: unknown, { signedIn = true, waiting = [] as string[], duplicate = false, broken = false, mine = 0, audit = true, registry = true } = {}) {
    const calls: Call[] = [];
    globalThis.fetch = (async (input: any, init: any) => {
      const url = String(typeof input === "string" ? input : input.url ?? input);
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.includes("/auth/v1/user")) return signedIn ? json({ id: "sub-123", email: "reader@example.test" }) : json({}, 401);
      if (url.includes("human_principals?")) return json([{ id: 42 }]);
      if (url.includes("contributors?")) return json([{ id: 7, handle: "traveler-abc123", rank: "cabin-boy", status: "active" }]);
      if (url.includes("agent_accounts?")) return json([]);
      if (url.includes("source_endpoints?")) return registry ? json([["www.gutenberg.org", "domain_trusted"], [".wikisource.org", "domain_trusted"], ["archive.org", "item_verified"]].map(([host_pattern, trust_mode]) => ({ host_pattern, trust_mode, institution_id: null }))) : json({}, 503);
      if (url.includes("source_proposals?") && url.includes("proposed_by_actor_id=eq.7")) return json(Array.from({ length: mine }, (_, id) => ({ id })));
      if (url.includes("source_proposals?")) return json(waiting.map((target_url) => ({ target_url })));
      if (url.includes("rpc/mcp_propose_source")) return broken ? json({ message: "secret detail" }, 500) : json({ id: 31, is_new: true, status: "submitted" });
      if (url.endsWith("/submissions")) return duplicate ? json({ code: "23505" }, 409) : json([{ id: 501 }]);
      if (url.includes("submissions?")) return json([{ id: 77 }]);
      if (url.endsWith("/audit_log") && !audit) return json({}, 500);
      if (url.endsWith("/audit_log")) return json([{ id: 1 }]);
      return json([]);
    }) as typeof fetch;
    const res: Response = await POST(new Request("http://localhost/api/chartroom/source", {
      method: "POST", headers: { "content-type": "application/json", cookie: "desk_token=mock-token" }, body: JSON.stringify(body),
    }));
    const to = (part: string) => calls.find((c) => c.url.includes(part) && c.body);
    return { status: res.status, answer: await res.json(), to };
  }
  const book = { name: "Vatican manuscripts", where: "https://digi.vatlib.it/mss/?q=secret", language: "Latin", why: "For the road to Rome." };

  await t.test("nobody signed in, or nothing to go by", async () => {
    assert.equal((await send(book, { signedIn: false })).status, 401);
    assert.equal((await send({ name: "Vatican manuscripts" })).status, 400);
  });

  await t.test("a new archive goes to source governance, where approving it makes it readable", async () => {
    const { status, answer, to } = await send(book);
    assert.equal(status, 200);
    assert.equal(answer.proposal_id, 31);
    const sent = to("rpc/mcp_propose_source")!.body;
    assert.equal(sent.p_target_url, "https://digi.vatlib.it/mss/");
    assert.equal(sent.p_proposed_by_actor_type, "human");
    assert.equal(sent.p_proposed_by_actor_id, 7);
    assert.match(sent.p_reason, /Vatican manuscripts[\s\S]*Latin[\s\S]*Rome/);
    assert.deepEqual(to("/audit_log")!.body.findings[1], ["PROPOSAL_ID", 0, "31"], "the editor is told from this row");
    assert.equal(to("/submissions"), undefined);
  });

  await t.test("a known archive, a waiting one and a shelf mark are notes to the editor", async () => {
    for (const [body, options] of [
      [{ ...book, where: "https://www.gutenberg.org/ebooks/1" }, {}],
      [{ ...book, where: "https://archive.org/details/someBook" }, {}], // read item by item, but read
      [{ ...book, where: "https://la.wikisource.org/wiki/Aeneis" }, {}],
      [book, { waiting: ["https://digi.vatlib.it/other"] }],
      [{ ...book, where: "Vat. lat. 3225" }, {}],
    ] as const) {
      const { answer, to } = await send(body, options as any);
      assert.equal(answer.submission_id, 501, body.where);
      assert.equal(to("/submissions")!.body.payload.kind, "source");
      assert.equal(to("/submissions")!.body.status, "human-review");
      assert.equal(to("rpc/mcp_propose_source"), undefined, "a second intent would block the editor's verdict");
    }
  });

  await t.test("a recorded proposal is never asked for again, and nobody floods the editor", async () => {
    assert.equal((await send(book, { audit: false })).status, 200);
    const flood = await send(book, { mine: 10 });
    assert.equal(flood.status, 429);
    assert.equal(flood.to("rpc/mcp_propose_source"), undefined);
  });

  await t.test("when the registry cannot be read, nothing is filed in the wrong place", async () => {
    const { status, to } = await send(book, { registry: false });
    assert.equal(status, 500);
    assert.equal(to("rpc/mcp_propose_source"), undefined);
  });

  await t.test("the same note twice is said so, and a fault keeps its details to itself", async () => {
    assert.equal((await send({ ...book, where: "Vat. lat. 3225" }, { duplicate: true })).status, 409);
    const fault = await send(book, { broken: true });
    assert.equal(fault.status, 500);
    assert.doesNotMatch(fault.answer.error, /secret/);
  });
});
