import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (p: string) => readFile(new URL(p, import.meta.url), "utf8");

/**
 * Structural pins for Phase 5's duplicate-submission integrity. The live
 * behaviour is verified against the real database (see the session's live
 * results); these exist so the wiring cannot silently regress — e.g. a
 * future edit to recordSubmission() that stops computing or passing the
 * fingerprint would break none of the existing tests, only this one.
 */

test("the write path computes a fingerprint and hands it to the atomic RPC", async () => {
  const tools = await read("../lib/mcp/tools.ts");
  assert.match(tools, /import \{ contentFingerprint \} from "@\/lib\/contentFingerprint"/);
  const start = tools.indexOf("async function recordSubmission(");
  assert.ok(start > 0, "recordSubmission not found");
  const fn = tools.slice(start, tools.indexOf("/** The caller's standing as list_tasks computes it"));
  assert.match(fn, /p_content_fingerprint: contentFingerprint\(o\.type, o\.payload\)/, "the RPC must receive the fingerprint");
  assert.equal(fn.includes('"POST", "submissions"'), false, "no manual insert path: the database function is the one writer");
});

test("cross-author duplicates are surfaced, never used to block the write", async () => {
  const tools = await read("../lib/mcp/tools.ts");
  for (const tool of ["propose_idea", "suggest_feature"]) {
    const caseStart = tools.indexOf(`case "${tool}":`);
    assert.ok(caseStart > 0, `${tool} case not found`);
    const nextCase = tools.indexOf("\n    case ", caseStart + 10);
    const block = tools.slice(caseStart, nextCase > 0 ? nextCase : caseStart + 2500);
    assert.match(block, /cross_author_duplicates: one\.cross_author_duplicates \?\? \[\]/, `${tool} must echo cross_author_duplicates in its response`);
  }
});

test("the migration's unique index excludes rejected and curator-rejected, so a past rejection cannot permanently lock a resubmission", async () => {
  const migration = await read("../supabase/submission_content_fingerprint.sql");
  assert.match(migration, /create unique index submissions_author_fingerprint_key/);
  assert.match(migration, /where content_fingerprint is not null\s*\n\s*and status not in \('rejected', 'curator-rejected'\)/);
});

test("both duplicate-guard RPCs share one exception-driven shape, not a pre-check-then-insert race", async () => {
  const sql = await read("../supabase/mcp_record_submission_duplicate_guard.sql");
  const bodies = sql.split("create or replace function");
  assert.equal(bodies.length - 1, 2, "expected exactly two functions in this migration");
  for (const body of bodies.slice(1)) {
    assert.match(body, /exception when unique_violation then/,
      "duplicate detection must be the database catching a real constraint violation, not an application-level SELECT-then-INSERT that a concurrent request can race");
    assert.match(body, /DUPLICATE_SUBMISSION/);
    assert.match(body, /cross_author_duplicates/);
  }
});
