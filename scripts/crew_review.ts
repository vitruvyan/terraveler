#!/usr/bin/env tsx
/**
 * Crew reviewer runner (docs/AGENT_TASK_QUEUE.md section 5). An operator script, not a service: run it
 * by hand or from cron (ops/editorial/crew-review.sh).
 *
 * Usage: npm run review:crew -- [--limit N] [--dry-run]
 *
 * Gates (with any of them off it does nothing): CREW_REVIEW_ENABLED=1 and the task-delivery flags
 * TASK_QUEUE_ENABLED=1 + TASK_QUEUE_DELIVERY_ENABLED=1. It also needs POSTGREST_URL /
 * POSTGREST_SERVICE_KEY, OPENAI_API_KEY, EDITORIAL_MCP_RECEIPTS_ENABLED=1 and ITEM_RECEIPTS_ENABLED=1
 * (the reviewer fetches the source itself and keeps its own receipt).
 *
 * The reviewer is the contributor named by CREW_REVIEWER_HANDLE (default terraveler-reviewer), registered
 * by ops/editorial/crew-reviewer-seed.sql. The model comes ONLY from its editorial_crew_reviewers row;
 * no environment variable can change it. Set CREW_REVIEW_TRACE_DIR to keep each run's Motus trace as JSONL.
 *
 * --dry-run does everything except claim the task and record the review: it also records no receipt.
 * It still reads the source and makes the model call, so it costs one call per located span.
 */
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { dataApi, dataRpc } from "@/lib/deskAuth";
import { CARTA_VERSION } from "@/lib/carta";
import { taskDeliveryEnabled, voyageDraftingEnabled } from "@/lib/agentCapabilities";
import { sourceRegistryEntry } from "@/lib/sourceSearch";
import { readSourceText } from "@/lib/sourceTextRead";
import { fetchCommonsImage } from "@/lib/commonsImages";
import { readSourceTool } from "@/lib/mcp/sourceReads";
import { recordMCPConsultation } from "@/lib/mcpConsultations";
import { getVoyageBundle } from "@/lib/data";
import { loadCrewReviewer, runCrewReview, type CrewPorts, type CrewReviewer } from "@/lib/crewReviewRunner";
import { runVoyageReview } from "@/lib/voyageReview";
import { submitAcceptedDrafts } from "@/lib/voyageCompile";
import { openApprovedVoyages, openingDailyCap, openingTopics } from "@/lib/voyageOpening";
import { submitAcceptedFigures } from "@/lib/figurePage";

const ROOT = resolve(__dirname, "..");

// `-E` ignores PYTHON* variables; `-m` with cwd=ROOT puts the repo on sys.path. Not `-I` (it ignores cwd and
// PYTHONPATH, so the module is not found) and not `-s` (vitruvyan_motus lives in the user site-packages).
function judge(req: Record<string, unknown>, node = "crew_review"): Promise<unknown> {
  return new Promise((ok, fail) => {
    const p = spawn("python3", ["-E", "-m", `orchestration.motus.nodes.${node}`], {
      cwd: ROOT, env: process.env, stdio: ["pipe", "pipe", "pipe"],
    });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.on("error", fail);
    p.on("close", (code) => {
      if (code !== 0) return fail(new Error(`crew review graph exited ${code}`));
      try { ok(JSON.parse(out)); } catch { fail(new Error("crew review graph printed no JSON")); }
    });
    p.stdin.end(JSON.stringify(req));
  });
}

function missingConfig(): string[] {
  const need: string[] = [];
  for (const k of ["POSTGREST_URL", "POSTGREST_SERVICE_KEY", "OPENAI_API_KEY"]) if (!process.env[k]) need.push(k);
  for (const k of ["EDITORIAL_MCP_RECEIPTS_ENABLED", "ITEM_RECEIPTS_ENABLED"]) if (process.env[k] !== "1") need.push(`${k}=1`);
  return need;
}

async function main() {
  if (process.env.CREW_REVIEW_ENABLED !== "1") { console.log("crew review: CREW_REVIEW_ENABLED is not 1; nothing to do"); return; }
  if (!taskDeliveryEnabled()) { console.log("crew review: task delivery is not enabled (TASK_QUEUE_ENABLED and TASK_QUEUE_DELIVERY_ENABLED); nothing to do"); return; }
  const missing = missingConfig();
  if (missing.length) { console.error(`crew review: missing configuration: ${missing.join(", ")}`); process.exitCode = 2; return; }

  const argv = process.argv.slice(2);
  const li = argv.indexOf("--limit");
  const limit = li >= 0 ? Math.min(20, Math.max(1, Number(argv[li + 1]) || 5)) : 5;
  const handle = (process.env.CREW_REVIEWER_HANDLE ?? "").trim() || "terraveler-reviewer";
  const reviewer: CrewReviewer | null = await loadCrewReviewer(dataApi, handle);
  if (!reviewer) {
    console.error(`crew review: '${handle}' is not an active crew reviewer (run ops/editorial/crew-reviewer-seed.sql)`);
    process.exitCode = 2; return;
  }

  const fetchOwnReceipt: CrewPorts["fetchOwnReceipt"] = async ({ url, kind, lang, find, offset, dryRun }) => {
    const read = await readSourceText({ url, kind, lang, find, offset }, {
      record: !dryRun,
      recordOwner: async (c) => { await dataRpc("editorial_record_consultation_owner", { p_consultation_id: c.id, p_contributor_id: reviewer.contributor_id }); },
    });
    if (read.ok) return { consultation_id: read.consultation?.id ?? null, text: read.snapshot.text, url: read.snapshot.url, windows: read.snapshot.windows };
    if ("missing" in read) return null;      // not_found: the delivery cannot be verified
    throw new Error(read.error);              // a bad request: logged by the runner as a failed fetch
  };
  const log = (l: string) => console.error(l), dryRun = argv.includes("--dry-run");
  const items = await runCrewReview({
    sb: dataApi, rpc: dataRpc, registry: sourceRegistryEntry, judge: (r) => judge(r), carta: CARTA_VERSION, log, fetchOwnReceipt,
    image: {
      // The reviewer's OWN Commons read, recorded as its receipt exactly as fetch_commons_image records one.
      fetchCommonsReceipt: async ({ title, dryRun }) => {
        let snapshot;
        try { snapshot = await fetchCommonsImage(title); }
        catch (e: any) { if (/^Commons file (not found|refused)/.test(String(e?.message))) return null; throw e; }
        if (dryRun) return { consultation_id: null, snapshot };
        const c = await recordMCPConsultation("fetch_commons_image", { title: snapshot.title }, snapshot);
        if (!c) return { consultation_id: null, snapshot };
        const owner = await dataRpc("editorial_record_consultation_owner", { p_consultation_id: c.id, p_contributor_id: reviewer.contributor_id });
        return { consultation_id: owner?.owner === true ? c.id : null, snapshot };
      },
      // What the published stage already shows: its plates, its legacy media_url and their Commons pages.
      stageImages: async (voyage, seq) => {
        const { waypoints } = await getVoyageBundle(voyage);
        const w: any = (waypoints as any[]).find((x) => Number(x.seq) === seq);
        if (!w) return [];
        const media = Array.isArray(w.media) ? w.media : [];
        return [w.media_url, ...media.flatMap((m: any) => [m?.url, m?.source_url])].filter((u): u is string => typeof u === "string" && !!u);
      },
    },
  }, reviewer, { limit, dryRun });

  for (const i of items) console.log(JSON.stringify(i));
  console.log(`crew review: ${items.length} task(s), ${items.filter((i) => i.action === "error").length} error(s)`);
  if (items.some((i) => i.action === "error")) process.exitCode = 1;

  // Whole-voyage reviews of outside drafts (Carta v0.12 section 5): one voyage a round, two model calls.
  if (!voyageDraftingEnabled()) return;
  const voyages = await runVoyageReview({ sb: dataApi, rpc: dataRpc, carta: CARTA_VERSION, log, fetchOwnReceipt, judge: (r) => judge(r, "voyage_review") },
    reviewer, { limit: 1, dryRun });
  for (const v of voyages) console.log(JSON.stringify(v));
  if (voyages.some((v) => v.action === "error")) process.exitCode = 1;
  // An accepted voyage goes to the Editor-in-chief's desk as one submission. No model, nothing published.
  const sent = [...await submitAcceptedDrafts({ sb: dataApi, rpc: dataRpc, carta: CARTA_VERSION }, { dryRun }),
    ...await submitAcceptedFigures({ sb: dataApi, rpc: dataRpc, carta: CARTA_VERSION }, { dryRun })];
  for (const s of sent) console.log(JSON.stringify({ ...s, payload: undefined }));
  if (sent.some((s) => s.problems)) process.exitCode = 1;
  // Approved voyages open to their Scribes last: no model call, and off unless VOYAGE_AUTO_OPEN_TOPICS names them.
  // It reads Wikipedia, which can be slow: voyages already written must not wait for it.
  try {
    const opened = await openApprovedVoyages({ sb: dataApi, rpc: dataRpc, read: (name, args) => readSourceTool(name, args), carta: CARTA_VERSION },
      { topics: openingTopics(process.env.VOYAGE_AUTO_OPEN_TOPICS), dailyCap: openingDailyCap(process.env.VOYAGE_AUTO_OPEN_DAILY), dryRun });
    for (const o of opened) console.log(JSON.stringify({ opening: o }));
  } catch (e: any) { console.error(`voyage opening: ${String(e?.message ?? e).slice(0, 200)}`); process.exitCode = 1; }
}
main().catch((e) => { console.error(`crew review: ${String(e?.message ?? e).slice(0, 200)}`); process.exitCode = 1; });
