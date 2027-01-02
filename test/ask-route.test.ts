import { afterEach, test } from "node:test";
import assert from "node:assert/strict";

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; delete process.env.TERRAVELER_RAG_TOKEN; delete process.env.TERRAVELER_RAG_URL; });

test("Pigafetta is asked over TLS at the host nginx serves when no address is configured", async () => {
  delete process.env.TERRAVELER_RAG_URL;
  process.env.TERRAVELER_RAG_TOKEN = "test-token";
  let asked = "";
  globalThis.fetch = (async (url: string) => { asked = String(url); return Response.json({ answer: "Aye.", sources: [] }); }) as unknown as typeof fetch;
  const { POST } = await import("../app/api/ask/route");
  const r = await POST(new Request("http://localhost/api/ask", { method: "POST", body: JSON.stringify({ question: "Who are you?" }) }));
  assert.equal(r.status, 200);
  assert.equal(asked, "https://rag.terraveler.com/chat");
});
