#!/usr/bin/env tsx
/**
 * Operator-run push assignment (docs/AGENT_TASK_QUEUE.md §4, Slice 14): expire lapsed offers, then
 * offer each open typed task to its best eligible agent. One-shot; no long-running process.
 * Needs supabase/agent_task_assign.sql applied and TASK_QUEUE_ENABLED=1 TASK_QUEUE_PUSH_ENABLED=1;
 * otherwise it does nothing. Needs POSTGREST_URL / POSTGREST_SERVICE_KEY.
 *
 * Usage: npx tsx scripts/offer_tasks.ts   (or `npm run tasks:offer`, or from the fallback cron line)
 */
import { rpc, sb } from "@/lib/deskAuth";
import { CARTA_VERSION } from "@/lib/carta";
import { taskPushEnabled } from "@/lib/agentCapabilities";
import { offerOpenTasks } from "@/lib/taskCoordinator";

async function main() {
  if (!taskPushEnabled()) { console.log("task offers disabled"); return; }
  const { expired, outcomes } = await offerOpenTasks({ rpc, sb, carta: CARTA_VERSION });
  console.log(`task offers: ${expired} lapsed offer(s) reopened`);
  for (const o of outcomes)
    console.log(o.offered ? `  task #${o.task_id} offered to agent #${o.agent_account_id} (score ${o.score.toFixed(3)})`
                          : `  task #${o.task_id} not offered: ${o.reason}`);
}
main().catch((e) => { console.error(`task offers failed: ${e?.message ?? e}`); process.exitCode = 1; });
