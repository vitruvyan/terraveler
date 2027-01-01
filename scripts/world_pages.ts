#!/usr/bin/env tsx
/**
 * Opens the figures of an imagined world to outside Scribes (docs/PAINTED_WORLDS.md). Run by the operator, by hand.
 *
 *   npx tsx scripts/world_pages.ts list --world inferno
 *   npx tsx scripts/world_pages.ts open --world inferno --figure ugolino [--figure antaeus] [--dry-run]
 *   npx tsx scripts/world_pages.ts open --world inferno --all [--dry-run]     every figure whose page is blank
 *   npx tsx scripts/world_pages.ts submit --draft 3 [--dry-run]               (the crew's round does this by itself)
 *
 * To close a page: scripts/voyage_draft.ts close --draft N --reason "...".
 * Needs supabase/agent_task_world_figure.sql, VOYAGE_DRAFTING_ENABLED=1 and the delivery flags, POSTGREST_URL and
 * POSTGREST_SERVICE_KEY. `list` needs none of them.
 */
import { parseArgs } from "node:util";
import { voyageDraftingEnabled } from "@/lib/agentCapabilities";
import { CARTA_VERSION } from "@/lib/carta";
import { dataApi, dataRpc } from "@/lib/deskAuth";
import { figuresOf, openFigures, submitAcceptedFigures } from "@/lib/figurePage";

async function main() {
  const { values: v, positionals: [verb] } = parseArgs({ allowPositionals: true, options: {
    world: { type: "string" }, figure: { type: "string", multiple: true }, all: { type: "boolean" }, draft: { type: "string" }, "dry-run": { type: "boolean" } } });
  if (verb === "list" && v.world) { for (const f of figuresOf(v.world)) console.log(`${f.written ? "written" : "blank  "}  ${f.figure}  ${f.name} (canto ${f.canto})`); return; }
  if (!voyageDraftingEnabled()) throw new Error("drafting is off (VOYAGE_DRAFTING_ENABLED and the task delivery flags)");
  const deps = { sb: dataApi, rpc: dataRpc, carta: CARTA_VERSION }, dryRun = !!v["dry-run"];
  const items = verb === "open" && v.world && (v.all || v.figure?.length) ? await openFigures(deps, v.world, v.all ? "all" : v.figure!, { dryRun })
    : verb === "submit" && v.draft ? await submitAcceptedFigures(deps, { draftId: Number(v.draft), dryRun }) : null;
  if (!items) throw new Error("usage: list --world W | open --world W (--figure F ... | --all) [--dry-run] | submit --draft N [--dry-run]");
  for (const i of items) console.log(JSON.stringify(i));
  if (items.some((i) => i.problems)) process.exitCode = 1;
}
main().catch((e) => { console.error(`world pages: ${String(e?.message ?? e).slice(0, 300)}`); process.exitCode = 1; });
