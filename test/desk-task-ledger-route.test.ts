import test from "node:test";
import assert from "node:assert/strict";

const SECRET = "supabase-session-token";
let GET: any;
let originalFetch: typeof globalThis.fetch;
const calls: { url: string; body: any }[] = [];

const LEDGER = {
  tasks: [{ id: 7, task_type: "find_source", title: "t", state: "open", voyage: { slug: "boussole-1785" }, waypoint: { seq: 3, place: "Castries" },
    needs_editor: false, needs_editor_reason: null, needs_editor_reasons: [] },
  { id: 6, task_type: "extract_passage", title: "u", state: "claimed", voyage: { slug: "not-a-voyage" }, needs_editor: true,
    needs_editor_reason: "claim_past_ttl", needs_editor_reasons: ["claim_past_ttl"] }],
  counts: { open: 1, offered: 0, fallback: 0, claimed: 1, delivered: 0, in_review: 0, accepted: 0, returned: 0 }, needs_editor_count: 1, next_cursor: null,
};
const WORKERS = [{ worker_id: "w1", roles: ["research"], last_seen_at: "2026-12-06T09:00:00Z", code_sha: "abc1234", extra: "dropped" }];

function req(qs = "", cookie: string | null = `desk_token=${SECRET}`) {
  return new Request(`http://localhost/api/desk/task-ledger${qs}`, { headers: cookie ? { cookie } : {} });
}

test("GET /api/desk/task-ledger", async (t) => {
  t.before(async () => {
    process.env.EDITOR_EMAIL = "editor@example.com";
    process.env.SUPABASE_AUTH_URL = "https://auth.example.com";
    process.env.SUPABASE_AUTH_KEY = "anon";
    process.env.POSTGREST_URL = "https://data.example.com";
    process.env.POSTGREST_SERVICE_KEY = "svc";
    GET = (await import("../app/api/desk/task-ledger/route")).GET;
    originalFetch = globalThis.fetch;
  });
  t.afterEach(() => { globalThis.fetch = originalFetch; calls.length = 0; });

  const backend = (opts: { editor?: string; health?: "ok" | "fail"; ledger?: any } = {}) => {
    globalThis.fetch = async (input: any, init: any) => {
      const url = typeof input === "string" ? input : input.url;
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, body });
      if (url.includes("/auth/v1/user")) return { ok: true, json: async () => ({ email: opts.editor ?? "editor@example.com" }) } as any;
      if (url.includes("rpc/desk_task_ledger")) return { ok: true, status: 200, text: async () => JSON.stringify(opts.ledger ?? LEDGER) } as any;
      if (url.includes("rpc/desk_worker_health"))
        return opts.health === "fail" ? { ok: false, status: 404, text: async () => "missing" } as any
          : { ok: true, status: 200, text: async () => JSON.stringify(WORKERS) } as any;
      return { ok: false, status: 500, text: async () => "unexpected" } as any;
    };
  };

  await t.test("refuses without a session, with another account, and never reads the queue", async () => {
    backend();
    assert.equal((await GET(req("", null))).status, 401);
    backend({ editor: "someone@else.com" });
    assert.equal((await GET(req())).status, 401);
    assert.equal(calls.some((c) => c.url.includes("rpc/desk_task_ledger")), false);
  });

  await t.test("returns the ledger with voyage titles and the worker heartbeat; forwards the filters", async () => {
    backend();
    const res = await GET(req("?state=claimed&needs_editor=true&limit=20&cursor=9"));
    assert.equal(res.status, 200);
    const j = await res.json();
    assert.deepEqual(calls.find((c) => c.url.includes("rpc/desk_task_ledger"))!.body, { p_state: "claimed", p_needs_editor: true, p_limit: 20, p_cursor: 9 });
    assert.equal(j.tasks[0].voyage.title, "The Voyage of La Pérouse");
    assert.deepEqual(j.tasks[1].voyage, { slug: "not-a-voyage", title: null }, "an unknown slug has no title");
    assert.deepEqual(Object.keys(j).sort(), ["counts", "needs_editor_count", "next_cursor", "tasks", "workers"]);
    assert.deepEqual(j.workers, [{ worker_id: "w1", roles: ["research"], last_seen_at: "2026-12-06T09:00:00Z", code_sha: "abc1234" }]);
    assert.deepEqual(Object.keys(j.tasks[0]).sort(), Object.keys(LEDGER.tasks[0]).sort());
  });

  await t.test("a missing heartbeat migration leaves workers null and the ledger intact", async () => {
    backend({ health: "fail" });
    const j = await (await GET(req())).json();
    assert.equal(j.workers, null);
    assert.equal(j.tasks.length, 2);
  });

  await t.test("bad parameters are 400 before any query", async () => {
    backend();
    for (const qs of ["?state=bogus", "?needs_editor=maybe", "?limit=0", "?limit=500", "?limit=x", "?cursor=-1"]) {
      assert.equal((await GET(req(qs))).status, 400, qs);
    }
    assert.equal(calls.some((c) => c.url.includes("rpc/desk_task_ledger")), false);
  });

  await t.test("a database error is a 500, not a partial ledger", async () => {
    backend({ ledger: null });
    globalThis.fetch = async (input: any) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/auth/v1/user")) return { ok: true, json: async () => ({ email: "editor@example.com" }) } as any;
      return { ok: false, status: 500, text: async () => "boom" } as any;
    };
    assert.equal((await GET(req())).status, 500);
  });
});
