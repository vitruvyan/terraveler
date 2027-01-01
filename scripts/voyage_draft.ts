#!/usr/bin/env tsx
/**
 * Opens an approved voyage to outside Scribes, or closes a voyage draft (Magna Carta v0.12 section 5;
 * docs/AGENT_TASK_QUEUE.md, "stage drafts"). Run by the operator, by hand.
 *
 *   npx tsx scripts/voyage_draft.ts open --topic 21 --voyage pioneer-10-1972 --title "Pioneer 10" --stages stages.json [--kind space | --kind surface --body moon]
 *   npx tsx scripts/voyage_draft.ts close --draft 3 --reason "..."
 *   npx tsx scripts/voyage_draft.ts submit --draft 3 [--dry-run]   (the crew's round does this by itself)
 *
 * stages.json: [{"waypoint_seq": 1, "place_historical": "...", "place_modern"?, "arrival_date"?, "brief"?}, ...]
 * Needs VOYAGE_DRAFTING_ENABLED=1 and the delivery flags, POSTGREST_URL and POSTGREST_SERVICE_KEY.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { voyageDraftingEnabled } from "@/lib/agentCapabilities";
import { CARTA_VERSION } from "@/lib/carta";
import { dataApi, dataRpc } from "@/lib/deskAuth";
import { submitAcceptedDrafts } from "@/lib/voyageCompile";

async function main() {
  const { values: v, positionals: [verb] } = parseArgs({ allowPositionals: true, options: {
    topic: { type: "string" }, voyage: { type: "string" }, title: { type: "string" }, stages: { type: "string" }, kind: { type: "string" }, body: { type: "string" },
    draft: { type: "string" }, reason: { type: "string" }, "dry-run": { type: "boolean" } } });
  if (!voyageDraftingEnabled()) throw new Error("drafting is off (VOYAGE_DRAFTING_ENABLED and the task delivery flags)");
  if (verb === "submit" && v.draft) {
    for (const i of await submitAcceptedDrafts({ sb: dataApi, rpc: dataRpc, carta: CARTA_VERSION }, { draftId: Number(v.draft), dryRun: !!v["dry-run"] })) console.log(JSON.stringify(i, null, 2));
    return;
  }
  const r = verb === "open" && v.topic && v.voyage && v.title && v.stages
    ? await dataRpc("editorial_open_voyage_draft", { p_topic_id: Number(v.topic), p_voyage: v.voyage, p_title: v.title, p_stages: JSON.parse(readFileSync(v.stages, "utf8")), p_carta: CARTA_VERSION, p_kind: v.kind ?? "earth", p_body: v.body ?? null })
    : verb === "close" && v.draft && v.reason
      ? await dataRpc("editorial_close_voyage_draft", { p_draft_id: Number(v.draft), p_actor: "editor-in-chief", p_reason: v.reason, p_carta: CARTA_VERSION })
      : null;
  if (!r) throw new Error("usage: open --topic N --voyage slug --title T --stages file.json | close --draft N --reason R | submit --draft N [--dry-run]");
  if (r.error) throw new Error(r.error);
  console.log(JSON.stringify(r));
}
main().catch((e) => { console.error(`voyage draft: ${String(e?.message ?? e).slice(0, 300)}`); process.exitCode = 1; });
