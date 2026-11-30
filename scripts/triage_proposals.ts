#!/usr/bin/env tsx
/**
 * Proposal triage runner (docs/AGENT_TASK_QUEUE.md section 9, slice 18). An operator script, not a
 * service: run it by hand or from cron.
 *
 * Usage: npm run triage:proposals -- [--limit N] [--dry-run]
 *
 * Needs PROPOSAL_TRIAGE_ENABLED=1, POSTGREST_URL / POSTGREST_SERVICE_KEY and OPENAI_API_KEY
 * (PROPOSAL_TRIAGE_MODEL overrides gpt-5.5). With the flag off it does nothing. Preparation also needs
 * EDITORIAL_PREPARATION_ENABLED=1; without it an accepted proposal still gets its topic, and the
 * Desk prepares the plan. Set PROPOSAL_TRIAGE_TRACE_DIR to keep each run's Motus trace as JSONL.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { dataApi, dataRpc } from "@/lib/deskAuth";
import { CARTA_VERSION } from "@/lib/carta";
import { proposalTriageEnabled } from "@/lib/proposalTriage";
import { prepareEditorialPlan } from "@/lib/editorialPreparation";
import { sourceRegistryEntry } from "@/lib/sourceSearch";
import { creditDraftClaims } from "@/lib/proposalTriageEffects";
import { runTriage } from "@/lib/proposalTriageRunner";

const ROOT = resolve(__dirname, "..");

function judge(req: Record<string, unknown>): Promise<unknown> {
  return new Promise((ok, fail) => {
    const p = spawn("python3", ["-I", "-m", "orchestration.motus.nodes.proposal_triage"], {
      cwd: ROOT, env: { ...process.env, PYTHONPATH: ROOT }, stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("error", fail);
    p.on("close", (code) => {
      if (code !== 0) return fail(new Error(`triage graph exited ${code}`));
      try { ok(JSON.parse(out)); } catch { fail(new Error("triage graph printed no JSON")); }
    });
    p.stdin.end(JSON.stringify(req));
  });
}

async function main() {
  if (!proposalTriageEnabled()) { console.log("proposal triage: PROPOSAL_TRIAGE_ENABLED is not 1; nothing to do"); return; }
  const argv = process.argv.slice(2);
  const li = argv.indexOf("--limit");
  const limit = li >= 0 ? Math.min(50, Math.max(1, Number(argv[li + 1]) || 10)) : 10;
  const items = await runTriage({
    read: dataApi, rpc: dataRpc, judge,
    credit: (who, sid, claims) => creditDraftClaims({ sb: dataApi, rpc: dataRpc, registry: sourceRegistryEntry, carta: CARTA_VERSION }, who, sid, claims), carta: CARTA_VERSION, log: (l) => console.error(l),
    prepare: process.env.EDITORIAL_PREPARATION_ENABLED === "1"
      ? (topicId, submissionId) => prepareEditorialPlan(
          { topic_id: topicId, expected_version: 0, request_id: `triage-prep-${submissionId}-${randomUUID().slice(0, 8)}`, wikipedia_url: null })
      : undefined,
  }, { limit, dryRun: argv.includes("--dry-run") });
  for (const i of items) console.log(JSON.stringify(i));
  console.log(`proposal triage: ${items.length} item(s), ${items.filter((i) => i.action === "error").length} error(s)`);
  if (items.some((i) => i.action === "error")) process.exitCode = 1;
}
main();
