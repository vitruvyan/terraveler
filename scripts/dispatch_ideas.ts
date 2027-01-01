#!/usr/bin/env tsx
/**
 * Idea dispatch (docs/IDEA_DISPATCH.md, lib/ideaDispatch.ts, lib/ideaDispatchRunner.ts). An operator script,
 * run by hand or by ops/editorial/idea-dispatch.sh from cron.
 *
 * Usage: npx tsx scripts/dispatch_ideas.ts [--limit N] [--report PATH] [--apply]
 *
 * Reads every open or approved idea and content suggestion (and changes-requested ones whose author has been
 * silent 14 days), asks the model what should happen to each (close, merge into an earlier idea, tasks for
 * agents, commission a draft, or a human), and prints the decisions.
 *
 * Without --apply it WRITES NOTHING (shadow). With --apply, and IDEA_DISPATCH_ENABLED=1, each decision is
 * recorded and executed through supabase/idea_dispatch.sql. Drafts are started only with
 * IDEA_DISPATCH_COMMISSION_ENABLED=1 (and only on the projects in IDEA_DISPATCH_COMMISSION_TOPICS), at most IDEA_DISPATCH_DAILY_DRAFTS (default 2) per 24 hours, and only
 * while the editorial worker is alive. Nothing is ever published by this script.
 * A draft starts only through the mandatory editorial preparation and plan-pinned dispatch, so it also needs
 * the preparation settings (EDITORIAL_PREPARATION_ENABLED=1, EDITORIAL_MCP_URL, Limen; docs/EDITORIAL_MCP_PLANNING.md).
 *
 * Needs POSTGREST_URL / POSTGREST_SERVICE_KEY and OPENAI_API_KEY. IDEA_DISPATCH_MODEL overrides gpt-5.5.
 */
import { writeFileSync } from "node:fs";
import { dataApi, dataRpc } from "@/lib/deskAuth";
import { CARTA_VERSION } from "@/lib/carta";
import { DEFAULT_DISPATCH_MODEL } from "@/lib/ideaDispatch";
import { parseTrialTopics, renderReport, runDispatch, type ModelCall } from "@/lib/ideaDispatchRunner";
import { prepareEditorialPlan } from "@/lib/editorialPreparation";
import { dispatchPlan } from "@/lib/editorialDispatch";

const MODEL = (process.env.IDEA_DISPATCH_MODEL || DEFAULT_DISPATCH_MODEL).trim();
const on = (name: string) => (process.env[name] ?? "").trim() === "1";

/** Same call pattern as orchestration/motus/nodes/proposal_triage.py: no temperature, max_completion_tokens. */
const openai: ModelCall = async (system, user) => {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("OPENAI_API_KEY not set");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120_000);
  try {
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST", signal: ctrl.signal, redirect: "error",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: MODEL, response_format: { type: "json_object" }, max_completion_tokens: 4000,
        messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
    });
    if (!r.ok) throw new Error(`provider ${r.status}`);
    const body: any = await r.json();
    return String(body?.choices?.[0]?.message?.content ?? "");
  } finally { clearTimeout(timer); }
};

async function main() {
  const argv = process.argv.slice(2);
  const apply = argv.includes("--apply");
  if (apply && !on("IDEA_DISPATCH_ENABLED")) { console.log("dispatch_ideas: IDEA_DISPATCH_ENABLED is not 1; nothing to do"); return; }
  const li = argv.indexOf("--limit"), ri = argv.indexOf("--report");
  const limit = li >= 0 ? Number(argv[li + 1]) || 100 : 100;
  const dailyDrafts = Number.parseInt(process.env.IDEA_DISPATCH_DAILY_DRAFTS ?? "2", 10);
  if (apply && on("IDEA_DISPATCH_COMMISSION_ENABLED") && process.env.EDITORIAL_PREPARATION_ENABLED !== "1")
    console.error("idea dispatch: commissions are on but EDITORIAL_PREPARATION_ENABLED is not 1; drafts will wait (preparation-disabled)");
  const onlyTopics = parseTrialTopics(process.env.IDEA_DISPATCH_COMMISSION_TOPICS);
  if (apply && on("IDEA_DISPATCH_COMMISSION_ENABLED"))
    console.error(`idea dispatch: drafts may start on ${!onlyTopics ? "every project" : onlyTopics.length ? `projects ${onlyTopics.join(", ")} only` : "no project (IDEA_DISPATCH_COMMISSION_TOPICS must be \"all\" or a list of project ids)"}`);
  const items = await runDispatch({ read: dataApi, rpc: dataRpc, model: openai, log: (l) => console.error(l),
    prepare: (req, commissions) => prepareEditorialPlan(req, { commissions, observe: (e) => console.error(JSON.stringify(e)) }),
    dispatchPlan: (req) => dispatchPlan(req) }, {
    limit, apply, commission: apply && on("IDEA_DISPATCH_COMMISSION_ENABLED"),
    dailyDrafts: Number.isFinite(dailyDrafts) ? dailyDrafts : 2, onlyTopics, carta: CARTA_VERSION, model: MODEL,
  });
  for (const i of items) console.log(JSON.stringify(i));
  if (ri >= 0 && argv[ri + 1]) {
    writeFileSync(argv[ri + 1], renderReport(items, { model: MODEL, at: new Date().toISOString(), applied: apply }));
    console.error(`dispatch_ideas: report written to ${argv[ri + 1]}`);
  }
  const errors = items.filter((i) => i.action === "error").length;
  console.error(`dispatch_ideas (${apply ? "applied" : "shadow"}): ${items.length} idea(s), ${errors} error(s)${apply ? "" : "; nothing was written"}`);
  if (errors) process.exitCode = 1;
}
main();
