#!/usr/bin/env tsx
/**
 * Idea dispatch, SHADOW run (lib/ideaDispatch.ts, lib/ideaDispatchRunner.ts). An operator script.
 *
 * Usage: npx tsx scripts/dispatch_ideas.ts [--limit N] [--report PATH]
 *
 * Reads every open or approved idea and content suggestion, asks the model what should happen to each
 * (close, merge into an earlier idea, tasks for agents, commission a draft, or a human), and prints the
 * decisions. It WRITES NOTHING: no row, no project, no task. With --report it also writes a Markdown
 * report for the editor.
 *
 * Needs POSTGREST_URL / POSTGREST_SERVICE_KEY (reads only) and OPENAI_API_KEY. IDEA_DISPATCH_MODEL
 * overrides gpt-5.5. One model call per idea: about 40 calls for today's backlog.
 */
import { writeFileSync } from "node:fs";
import { dataApi } from "@/lib/deskAuth";
import { DEFAULT_DISPATCH_MODEL } from "@/lib/ideaDispatch";
import { renderReport, runDispatch, type ModelCall } from "@/lib/ideaDispatchRunner";

const MODEL = (process.env.IDEA_DISPATCH_MODEL || DEFAULT_DISPATCH_MODEL).trim();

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
  if (argv.includes("--apply")) { console.error("dispatch_ideas: --apply is not part of this slice; shadow only"); process.exitCode = 2; return; }
  const li = argv.indexOf("--limit"), ri = argv.indexOf("--report");
  const limit = li >= 0 ? Number(argv[li + 1]) || 100 : 100;
  const items = await runDispatch({ read: dataApi, model: openai, log: (l) => console.error(l) }, { limit });
  for (const i of items) console.log(JSON.stringify(i));
  if (ri >= 0 && argv[ri + 1]) {
    writeFileSync(argv[ri + 1], renderReport(items, { model: MODEL, at: new Date().toISOString() }));
    console.error(`dispatch_ideas: report written to ${argv[ri + 1]}`);
  }
  const errors = items.filter((i) => i.action === "error").length;
  console.error(`dispatch_ideas (shadow): ${items.length} idea(s), ${errors} error(s); nothing was written`);
  if (errors) process.exitCode = 1;
}
main();
