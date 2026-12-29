import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "./fixtures/backend-env";
import { outcomeOf, SEARCHES_KEPT_DAYS, searchNoted } from "../lib/agentSearches";
import { trailOf } from "../lib/ownCrewFeed";

const sql = readFileSync(join(import.meta.dirname, "..", "supabase/agent_searches.sql"), "utf8");
const answer = (candidates: unknown[], more: object = {}) => JSON.stringify({ candidates, ...more });

test("what came of a search: some, none, or no answer", () => {
  assert.deepEqual(outcomeOf(answer([{ title: "File:A.jpg" }, { title: "File:B.jpg" }])), { found: 2, places: [] });
  assert.deepEqual(outcomeOf(answer([{ kind: "wikisource" }, { kind: "archive" }, { kind: "wikisource" }])), { found: 3, places: ["wikisource", "archive"] });
  assert.deepEqual(outcomeOf(answer([{ title: "File:A.jpg", usable: true }, { title: "File:B.jpg", usable: false }])), { found: 1, places: [] }, "a file we may not use is not found");
  assert.deepEqual(outcomeOf(answer([])), { found: 0, places: [] });
  assert.deepEqual(outcomeOf(answer([], { adapters_failed: [{ adapter: "x" }] })), { found: null, places: [] }, "a library that failed did not say no");
  assert.equal(outcomeOf("ERROR: subject is required."), null);
  assert.equal(outcomeOf("not json"), null);
});

test("a search is noted for the agent that made it, and never at the cost of its answer", async () => {
  const notes: any[] = [];
  const write = async (name: string, args: Record<string, unknown>) => { notes.push([name, args]); };
  const found = answer([{ title: "File:A.jpg" }]);
  assert.equal(await searchNoted("search_commons_images", { query: " Gaspé 1534 " }, 7, async () => found, write), found);
  assert.deepEqual(notes, [["record_agent_search", { p_contributor_id: 7, p_tool: "search_commons_images", p_words: "Gaspé 1534", p_places: [], p_found: 1 }]]);

  await assert.rejects(searchNoted("search_sources", { subject: "Gaspé" }, 7, async () => { throw new Error("too busy"); }, write), /too busy/);
  assert.equal((notes.at(-1) as any[])[1].p_found, null);

  // Nobody to note it for (the ship's own workers), nothing asked, or refused before anyone was asked.
  await searchNoted("search_commons_images", { query: "Gaspé" }, undefined, async () => found, write);
  await searchNoted("search_commons_images", { query: "x" }, 7, async () => { throw new Error("2-300"); }, write).catch(() => {});
  await searchNoted("search_commons_images", {}, 7, async () => "ERROR: limit must be an integer from 1 to 20.", write);
  assert.equal(notes.length, 2);

  // The store is down, or slow.
  const args = { query: "Gaspé" };
  assert.equal(await searchNoted("search_commons_images", args, 7, async () => found, async () => { throw new Error("404"); }), found);
  const began = Date.now();
  assert.equal(await searchNoted("search_commons_images", args, 7, async () => found, () => new Promise(() => {})), found);
  assert.ok(Date.now() - began < 3_000);
});

test("only the agent's own searches are read, never past thirty days, and the scene goes on without the table", async () => {
  const agent = { id: "agent_5", name: "A", contributor: 7, human: 1, handle: "a", linkedAt: null, calledAt: "2026-12-24T17:01:00Z" };
  const asked: string[] = [];
  const reading = (searches: () => any) => async (_: "GET", path: string) => {
    asked.push(decodeURIComponent(path));
    return path.startsWith("agent_searches") ? searches() : [];
  };
  const { deeds } = await trailOf(reading(() => [
    { id: 3, tool: "search_sources", words: " Gaspé ", places: ["wikisource", "new_kind"], found: 4, created_at: "2026-12-24T17:01:00Z" },
    { id: 2, tool: "search_commons_images", words: "Gaspé", places: null, found: null, created_at: "2026-12-24T17:00:00Z" },
  ]), agent);
  assert.deepEqual(deeds, [
    { what: "searched", id: "search:3", at: "2026-12-24T17:01:00Z", words: "Gaspé", among: "texts", found: 4, libraries: ["Wikisource"] },
    { what: "searched", id: "search:2", at: "2026-12-24T17:00:00Z", words: "Gaspé", among: "pictures", found: null, libraries: [] },
  ]);
  const path = asked.find((p) => p.startsWith("agent_searches"))!;
  assert.match(path, /[?&]contributor_id=eq\.7&human_principal_id=eq\.1&/, "not those made for the human it had before");
  const since = Date.parse(/created_at=gt\.([^&]+)/.exec(path)![1]);
  assert.ok(Math.abs(Date.now() - since - SEARCHES_KEPT_DAYS * 86_400_000) < 60_000);
  assert.deepEqual((await trailOf(reading(() => { throw new Error("404"); }), agent)).deeds, []);
});

test("the searches are outside the audit trail and the backups, are deleted, and nobody but the ship's service reads them", () => {
  const code = sql.replace(/--.*$/gm, "");
  assert.doesNotMatch(code, /audit_log/);
  // What the daily run leaves behind must not turn thirty days old before the next one.
  assert.equal(Number(/interval '(\d+) days'/.exec(code)![1]), SEARCHES_KEPT_DAYS - 1);
  assert.match(readFileSync(join(import.meta.dirname, "..", "db/backup.sh"), "utf8"), /pg_dump [^\n]*--exclude-table-data='public\.agent_searches'/);
  assert.match(code, /enable row level security/);
  assert.match(code, /revoke all on public\.agent_searches from public, terraveler_service;\s*grant select on public\.agent_searches to terraveler_service;/);
  assert.match(readFileSync(join(import.meta.dirname, "..", "ops/editorial/agent-searches-purge.sh"), "utf8"), /^#\s+\d+ \d+ \* \* \* .*\n[\s\S]*rpc\/purge_agent_searches/m);
});
