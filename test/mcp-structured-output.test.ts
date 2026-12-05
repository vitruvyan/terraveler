import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const probe = readFileSync(join(root, "scripts/probe_mcp.mjs"), "utf8");

test("the probe is read-only and discovers relational identifiers", () => {
  assert.match(probe, /const slug = voyageHit\.voyage/);
  assert.doesNotMatch(probe, /name:\s*"(?:claim_task|deliver_task|propose_idea|suggest_feature|suggest_source|appeal)"/);
  assert.match(probe, /sha256/);
  assert.match(probe, /structuredContent is missing/);
  assert.match(probe, /application\/json, text\/event-stream/);
  assert.match(probe, /"mcp-protocol-version": protocolVersion/);
  assert.match(probe, /MCP_PROBE_TOKEN/, "the probe signs in with a bearer from the environment");
});

test("the core atlas tools publish output schemas, declared once in the catalogue", async () => {
  const { TOOL_BY_NAME } = await import("../lib/mcp/catalogue");
  for (const name of ["search_atlas", "get_voyage", "get_place", "get_context_events"])
    assert.ok(TOOL_BY_NAME.get(name)?.outputSchema, `${name} should advertise outputSchema`);
});
