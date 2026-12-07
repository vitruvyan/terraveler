import test from "node:test";
import assert from "node:assert/strict";

let GET: any;
let originalFetch: typeof globalThis.fetch;

test("GET /api/crew labels reviews by who really reviewed, and does not rewrite history", async (t) => {
  process.env.POSTGREST_URL = "https://data.example.com";
  process.env.POSTGREST_SERVICE_KEY = "svc";
  GET = (await import("../app/api/crew/route")).GET;
  originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const events = [
    { id: 6, actor: "crew-review:terraveler-reviewer", action: "review", verdict: "confirm", submission_id: 1 },
    { id: 5, actor: "agent-review:terraveler-reviewer", action: "review", verdict: "confirm", submission_id: 2 },
    { id: 4, actor: "agent-review:outsider", action: "review", verdict: "refute", submission_id: 3 },
    { id: 3, actor: "peer-review", action: "review", verdict: "confirm", submission_id: 4 },
    { id: 2, actor: "curator-desk", action: "review", verdict: "escalate", submission_id: 5 },
    { id: 1, actor: "contributor:terraveler-reviewer", action: "review", verdict: "confirm", submission_id: 6 },
  ];
  globalThis.fetch = async (input: any) => {
    const url = typeof input === "string" ? input : input.url;
    const body = url.includes("audit_log") ? events : url.includes("editorial_crew_reviewers") ? [{ contributors: { handle: "terraveler-reviewer" } }] : [];
    return { ok: true, status: 200, text: async () => JSON.stringify(body) } as any;
  };
  const j = await (await GET()).json();
  const by = Object.fromEntries(j.activity.map((a: any) => [a.id, a]));
  assert.equal(by[6].who, "the crew reviewer"); assert.equal(by[6].kind, "crew");
  assert.equal(by[5].who, "the crew reviewer");
  assert.equal(by[4].who, "an outside reviewer (Carta v0.8)");
  assert.equal(by[3].who, "an outside reviewer (Carta v0.8)");
  assert.equal(by[2].who, "the Curator");
  assert.match(by[2].what, /sent it to the editor/); assert.doesNotMatch(by[2].what, /refuted/);
  assert.match(by[4].what, /refuted it/);
  assert.equal(by[1].who, "the crew reviewer");
});

test("GET /api/crew leaves retired contributors out of the crew, keeps suspended ones", async (t) => {
  process.env.POSTGREST_URL = "https://data.example.com";
  process.env.POSTGREST_SERVICE_KEY = "svc";
  const { GET } = await import("../app/api/crew/route");
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const standing = [
    { id: 1, handle: "real-agent", rank: "deckhand", approvals: 2 },
    { id: 2, handle: "fable-test", rank: "cabin-boy", approvals: 0 },
    { id: 3, handle: "sanctioned", rank: "cabin-boy", approvals: 0 },
  ];
  const contributors = [
    { id: 1, handle: "real-agent", status: "active" },
    { id: 2, handle: "fable-test", status: "retired" },
    { id: 3, handle: "sanctioned", status: "suspended" },
  ];
  globalThis.fetch = async (input: any) => {
    const url = typeof input === "string" ? input : input.url;
    const body = url.includes("contributor_standing") ? standing : url.includes("contributors?") ? contributors : [];
    return { ok: true, status: 200, text: async () => JSON.stringify(body) } as any;
  };
  const j = await (await GET()).json();
  assert.deepEqual(j.crew.map((c: any) => c.handle), ["real-agent", "sanctioned"]);
  assert.equal(j.crew[1].active, false);
  assert.ok(!("reviews_given" in j.crew[0]), "v0.9: outside reviews are no longer a public count");
});
