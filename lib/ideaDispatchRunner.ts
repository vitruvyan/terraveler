/**
 * Idea dispatch runner (lib/ideaDispatch.ts), with every outside world injected so it is testable offline.
 * scripts/dispatch_ideas.ts wires the real ports: PostgREST reads, the RPCs of supabase/idea_dispatch.sql
 * and one OpenAI chat completion per idea.
 *
 * Two modes.
 *  - Shadow (default): reads only. It decides what would happen to every open idea and returns the
 *    decisions for a report; nothing is written.
 *  - Apply (`apply: true`, IDEA_DISPATCH_ENABLED=1): each decision is recorded with its status effect
 *    (editorial_record_idea_dispatch), then executed. tasks: the idea joins its voyage's single project and
 *    the existing supplies open find_image / find_source tasks on exactly the stages named. commission: the
 *    idea joins its project, and, when `commission` is on, editorial_dispatch_start starts the internal
 *    pipeline under a daily cap and only while the worker is alive. A commission that could not start is
 *    retried by every later run.
 *
 * Order matters: ideas are judged oldest first, and each one sees the earlier ideas still standing, so the
 * oldest of a family of duplicates is the one kept and the later ones merge into it.
 */
import { ATLAS } from "./voyages";
import {
  CHANGES_REQUESTED_GRACE_DAYS, DISPATCHER, DISPATCH_STATUSES, DISPATCH_TYPES, MAX_EARLIER, SYSTEM, decide, ideaText, ideaTitle,
  ideaVoyage, ideaWaypoint, sanitise, sha256, userBlock,
  type AtlasRef, type DispatchInput, type DispatchVerdict, type EarlierIdea, type IdeaRow, type StageRef,
} from "./ideaDispatch";

export type Read = (method: string, path: string) => Promise<any>;
export type Rpc = (name: string, args: Record<string, unknown>) => Promise<any>;
/** One model call: (system, user) -> raw reply text. Throws on a provider failure. */
export type ModelCall = (system: string, user: string) => Promise<string>;

export type DispatchPorts = { read: Read; model: ModelCall; rpc?: Rpc; log?: (l: string) => void; now?: () => Date };
export type DispatchOptions = {
  limit?: number;
  /** Record and execute the decisions. Needs ports.rpc. */
  apply?: boolean;
  /** Start internal pipelines for commissions (apply only). */
  commission?: boolean;
  /** Pipelines the dispatcher may start in any 24 hours. */
  dailyDrafts?: number;
  carta?: string;
  model?: string;
};

export type DispatchItem = {
  submission_id: number; type: string; status: string; created_at: string | null; title: string; voyage: string | null;
  action: "decided" | "skipped" | "error";
  /** Why it was skipped: work already started for it, or already dispatched. */
  skipped?: string;
  verdict?: DispatchVerdict; prompt_sha256?: string; reply_sha256?: string; detail?: string;
  /** The model named a published voyage the idea did not, and was asked again with its stages. */
  second_pass?: boolean;
  effects?: Record<string, unknown>;
};

const PAGE = 100, MAX_PAGES = 50;

export function atlasRefs(): AtlasRef[] {
  return ATLAS.map((a) => ({ slug: a.slug, title: a.title, navigator: a.navigator, years: a.years }));
}

/** Open or approved intent submissions, oldest first, paged by id. A changes-requested idea counts once its author has been silent for the grace period. */
export async function loadIdeas(read: Read, limit: number, now: Date = new Date()): Promise<IdeaRow[]> {
  const out: IdeaRow[] = [];
  const cutoff = now.getTime() - CHANGES_REQUESTED_GRACE_DAYS * 86400_000;
  let after = 0;
  for (let page = 0; page < MAX_PAGES && out.length < limit; page++) {
    const rows = await read("GET", `submissions?type=in.(${DISPATCH_TYPES.join(",")})&status=in.(${DISPATCH_STATUSES.join(",")})` +
      `&id=gt.${after}&order=id.asc&limit=${PAGE}&select=id,contributor_id,type,status,target_voyage,created_at,updated_at,payload`);
    if (!Array.isArray(rows) || !rows.length) break;
    for (const r of rows) {
      const id = Number(r?.id);
      if (!Number.isSafeInteger(id) || id <= 0 || out.length >= limit) continue;
      if (r.status === "changes-requested") {
        const t = Date.parse(r.updated_at ?? r.created_at ?? "");
        if (!Number.isFinite(t) || t > cutoff) continue;
      }
      out.push({ ...r, id });
    }
    after = Math.max(...rows.map((r: any) => Number(r.id) || 0));
    if (rows.length < PAGE) break;
  }
  return out;
}

async function idsIn(read: Read, table: string, column: string, ids: number[], select = column): Promise<any[]> {
  const out: any[] = [];
  for (let i = 0; i < ids.length; i += PAGE) {
    const rows = await read("GET", `${table}?${column}=in.(${ids.slice(i, i + PAGE).join(",")})&select=${select}`);
    if (Array.isArray(rows)) out.push(...rows);
  }
  return out;
}

/** Ideas already attached to a project: work has started there, the dispatcher leaves them alone. */
export async function attachedIds(read: Read, ids: number[]): Promise<Set<number>> {
  return new Set((await idsIn(read, "editorial_topic_submissions", "submission_id", ids)).map((r) => Number(r.submission_id)));
}

/** The stages of a published voyage, with what each already has. Empty when the voyage is not published. */
export async function loadStages(read: Read, slug: string): Promise<StageRef[]> {
  const v = await read("GET", `voyages?slug=eq.${encodeURIComponent(slug)}&select=id&limit=1`);
  const id = Number(Array.isArray(v) ? v[0]?.id : NaN);
  if (!Number.isSafeInteger(id) || id <= 0) return [];
  const rows = await read("GET", `waypoints?voyage_id=eq.${id}&select=seq,place_historical,arrival_date,media_url,media,diary_excerpt&order=seq.asc`);
  const filled = (s: unknown) => typeof s === "string" && s.trim().length > 0;
  return (Array.isArray(rows) ? rows : []).flatMap((w: any) => Number.isSafeInteger(w?.seq) ? [{
    seq: w.seq,
    place: String(w.place_historical ?? "").slice(0, 120),
    dated: filled(w.arrival_date),
    has_image: filled(w.media_url) || (Array.isArray(w.media) && w.media.length > 0),
    has_quotation: filled(w.diary_excerpt),
  }] : []);
}

/** The caps the published-gap supplies apply to one dispatched idea: only the stage named, at most one task per call. */
const SUPPLY_CAPS = { per_request: 1 };

async function execute(ports: DispatchPorts & { rpc: Rpc }, row: IdeaRow, v: DispatchVerdict, opts: Required<Pick<DispatchOptions, "commission" | "dailyDrafts" | "carta">>) {
  const effects: Record<string, unknown> = {};
  if (v.decision !== "tasks" && v.decision !== "commission") return effects;
  const attached = await ports.rpc("editorial_dispatch_attach", { p_submission_id: row.id, p_carta: opts.carta });
  const topic = Number(attached?.topic_id);
  effects.topic_id = topic;
  if (v.decision === "tasks") {
    const contributor = Number(row.contributor_id);
    const made: unknown[] = [];
    for (const t of v.tasks) {
      try {
        made.push(await ports.rpc(t.kind === "find_image" ? "editorial_supply_find_image_tasks" : "editorial_supply_find_source_tasks",
          { p_contributor_id: contributor, p_voyage: v.voyage, p_seq: t.seq, p_caps: SUPPLY_CAPS, p_carta: opts.carta }));
      } catch (e: any) { made.push({ error: String(e?.message ?? e).slice(0, 120), task: t }); }
    }
    effects.tasks = made;
  }
  if (v.decision === "commission" && opts.commission && Number.isSafeInteger(topic) && topic > 0) {
    effects.start = await ports.rpc("editorial_dispatch_start", { p_topic_id: topic, p_daily_cap: opts.dailyDrafts, p_carta: opts.carta });
  }
  return effects;
}

/** Tasks or commissions recorded earlier whose project attach failed (e.g. a transient error): every run tries again. */
async function retryAttach(ports: DispatchPorts & { rpc: Rpc }, opts: Required<Pick<DispatchOptions, "commission" | "dailyDrafts" | "carta">>) {
  const rows = await ports.read("GET", "editorial_idea_dispatch?decision=in.(tasks,commission)&select=submission_id,decision,voyage,tasks,reason_code,reason,confidence,merge_into,brief&order=submission_id.asc&limit=5000");
  const all = Array.isArray(rows) ? rows : [];
  if (!all.length) return [];
  const linked = await attachedIds(ports.read, all.map((r: any) => Number(r.submission_id)));
  const orphans = all.filter((r: any) => !linked.has(Number(r.submission_id)));
  if (!orphans.length) return [];
  const subs = await idsIn(ports.read, "submissions", "id", orphans.map((r: any) => Number(r.submission_id)), "id,contributor_id,status");
  const byId = new Map(subs.map((s: any) => [Number(s.id), s]));
  const out: unknown[] = [];
  for (const r of orphans) {
    const sub: any = byId.get(Number(r.submission_id));
    if (!sub || sub.status !== "approved") continue;
    const v: DispatchVerdict = { decision: r.decision, reason_code: r.reason_code, reason: r.reason, confidence: r.confidence,
      merge_into: null, voyage: r.voyage ?? null, tasks: Array.isArray(r.tasks) ? r.tasks : [], brief: r.brief ?? null };
    try { out.push({ submission_id: sub.id, ...(await execute(ports, { ...sub, id: Number(sub.id), type: "idea", target_voyage: null, payload: {} }, v, opts)) }); }
    catch (e: any) { out.push({ submission_id: sub.id, error: String(e?.message ?? e).slice(0, 120) }); }
  }
  return out;
}

/** Commissions recorded earlier whose pipeline never started (cap, silent worker): every run tries again. */
async function retryStarts(ports: DispatchPorts & { rpc: Rpc }, opts: Required<Pick<DispatchOptions, "dailyDrafts" | "carta">>) {
  const rows = await ports.read("GET", "editorial_idea_dispatch?decision=eq.commission&select=submission_id&order=submission_id.asc&limit=5000");
  const ids = (Array.isArray(rows) ? rows : []).map((r: any) => Number(r.submission_id)).filter((n: number) => Number.isSafeInteger(n) && n > 0);
  if (!ids.length) return [];
  const started = new Set((await idsIn(ports.read, "editorial_idea_dispatch_starts", "submission_id", ids)).map((r) => Number(r.submission_id)));
  const links = await idsIn(ports.read, "editorial_topic_submissions", "submission_id", ids.filter((i) => !started.has(i)), "submission_id,topic_id");
  const topics = [...new Set(links.map((l) => Number(l.topic_id)).filter((n) => Number.isSafeInteger(n) && n > 0))];
  const out: unknown[] = [];
  for (const t of topics) {
    try { out.push({ topic_id: t, ...(await ports.rpc("editorial_dispatch_start", { p_topic_id: t, p_daily_cap: opts.dailyDrafts, p_carta: opts.carta })) }); }
    catch (e: any) { out.push({ topic_id: t, error: String(e?.message ?? e).slice(0, 120) }); }
  }
  return out;
}

export async function runDispatch(ports: DispatchPorts, opts: DispatchOptions = {}): Promise<DispatchItem[]> {
  const limit = Math.min(500, Math.max(1, opts.limit ?? 100));
  const apply = !!opts.apply;
  if (apply && !ports.rpc) throw new Error("apply needs an rpc port");
  const run = { commission: !!opts.commission, dailyDrafts: Math.min(20, Math.max(0, opts.dailyDrafts ?? 2)), carta: opts.carta ?? "unknown" };
  const log = ports.log ?? (() => {});
  const atlas = atlasRefs();
  const published = new Set(atlas.map((a) => a.slug));
  // Every open idea is read (dispatched ones stand as earlier ideas for dedupe); `limit` caps the model calls.
  const ideas = await loadIdeas(ports.read, 5000, ports.now?.() ?? new Date());
  let judged = 0;
  const ids = ideas.map((i) => i.id);
  const attached = await attachedIds(ports.read, ids);
  // Ideas the Editor-in-chief approved himself: the dispatcher may merge them or close them on a fact, never overrule him on merit.
  const approvedIds = ideas.filter((i) => i.status === "approved").map((i) => i.id);
  const humanApproved = new Set<number>(
    (await idsIn(ports.read, "audit_log", "submission_id", approvedIds, "submission_id,actor,verdict"))
      .filter((a: any) => a.actor === "editor-in-chief" && a.verdict === "approve")
      .map((a: any) => Number(a.submission_id)));
  const dispatched = apply
    ? new Map((await idsIn(ports.read, "editorial_idea_dispatch", "submission_id", ids, "submission_id,decision")).map((r) => [Number(r.submission_id), String(r.decision)]))
    : new Map<number, string>();
  const stageCache = new Map<string, StageRef[]>();
  const stagesOf = async (slug: string | null) => {
    if (!slug || !published.has(slug)) return [];
    if (!stageCache.has(slug)) stageCache.set(slug, await loadStages(ports.read, slug));
    return stageCache.get(slug)!;
  };
  const standing: EarlierIdea[] = [];
  const out: DispatchItem[] = [];

  for (const row of ideas) {
    const title = ideaTitle(row), voyage = ideaVoyage(row);
    const item: DispatchItem = { submission_id: row.id, type: row.type, status: row.status, created_at: row.created_at ?? null, title, voyage, action: "decided" };
    const stands = () => standing.push({ id: row.id, type: row.type, voyage, title });
    if (attached.has(row.id)) { out.push({ ...item, action: "skipped", skipped: "already attached to a project" }); stands(); continue; }
    if (dispatched.has(row.id)) { out.push({ ...item, action: "skipped", skipped: `already dispatched (${dispatched.get(row.id)})` }); stands(); continue; }
    if (judged >= limit) { out.push({ ...item, action: "skipped", skipped: "left for the next run (limit)" }); stands(); continue; }
    judged++;
    try {
      const ask = async (v: string | null): Promise<{ input: DispatchInput; user: string; raw: string; verdict: DispatchVerdict }> => {
        const input: DispatchInput = {
          idea: { id: row.id, type: row.type, voyage: v, waypoint: ideaWaypoint(row), title, text: ideaText(row) },
          atlas, stages: await stagesOf(v), earlier: [...standing].reverse().slice(0, MAX_EARLIER), human_approved: humanApproved.has(row.id),
        };
        const user = userBlock(input);
        const raw = await ports.model(SYSTEM, user);
        return { input, user, raw: String(raw ?? ""), verdict: decide(typeof raw === "string" ? raw : "", input) };
      };
      let r: Awaited<ReturnType<typeof ask>>;
      try {
        r = await ask(voyage);
        // The idea named no voyage, the model recognised a published one and could not act without its stages: ask again with them.
        if (!voyage && r.verdict.voyage && published.has(r.verdict.voyage) && r.verdict.decision === "desk") {
          const second = await ask(r.verdict.voyage);
          r = second; item.second_pass = true; item.voyage = second.input.idea.voyage;
        }
      } catch (e: any) {
        log(`idea #${row.id}: model call failed: ${String(e?.message ?? e).slice(0, 120)}`);
        out.push({ ...item, action: "error", detail: "model call failed" });
        stands();
        continue;
      }
      const verdict = r.verdict;
      const decided: DispatchItem = { ...item, verdict, prompt_sha256: sha256(r.user), reply_sha256: sha256(r.raw) };
      if (apply) {
        await ports.rpc!("editorial_record_idea_dispatch", {
          p_submission_id: row.id, p_decision: verdict.decision, p_reason_code: verdict.reason_code,
          p_reason: sanitise(verdict.reason, 300), p_confidence: verdict.confidence, p_merge_into: verdict.merge_into,
          p_voyage: verdict.decision === "commission" && verdict.reason_code === "new_voyage" ? null : verdict.voyage,
          p_tasks: verdict.tasks, p_brief: verdict.brief,
          p_dispatcher: { ...DISPATCHER, model: opts.model ?? null, prompt_sha256: decided.prompt_sha256, reply_sha256: decided.reply_sha256, second_pass: !!item.second_pass },
          p_request_id: `idea-dispatch:${row.id}:v${DISPATCHER.version}`, p_carta: run.carta,
        });
        try { decided.effects = await execute(ports as DispatchPorts & { rpc: Rpc }, row, verdict, run); }
        catch (e: any) { decided.effects = { error: String(e?.message ?? e).slice(0, 160) }; log(`idea #${row.id}: effects: ${decided.effects.error}`); }
      }
      out.push(decided);
      // Only an idea that still stands can absorb later duplicates.
      if (verdict.decision !== "merge" && verdict.decision !== "reject") stands();
    } catch (e: any) {
      log(`idea #${row.id}: ${String(e?.message ?? e).slice(0, 160)}`);
      out.push({ ...item, action: "error", detail: String(e?.message ?? e).slice(0, 160) });
      stands();
    }
  }
  if (apply) {
    const reattached = await retryAttach(ports as DispatchPorts & { rpc: Rpc }, run);
    if (reattached.length) log(`re-attached: ${JSON.stringify(reattached).slice(0, 400)}`);
  }
  if (apply && run.commission) {
    const retried = await retryStarts(ports as DispatchPorts & { rpc: Rpc }, run);
    if (retried.length) log(`pending commissions: ${JSON.stringify(retried).slice(0, 400)}`);
  }
  return out;
}

// ------------------------------------------------------------------ report
const LABEL: Record<string, string> = {
  commission: "Commission a draft (the internal newsroom writes it)",
  tasks: "Tasks for agents (find_image / find_source on published stages)",
  merge: "Merge into an earlier idea",
  reject: "Close",
  desk: "Left to a human",
};

/** A table cell for the editor: proposer text is sanitised and every Markdown control character escaped. */
const cell = (s: string) => sanitise(s, 1400).replace(/[\\`*_{}\[\]()#+!|<>~]/g, (c) => `\\${c}`);

/** A Markdown report for the editor: what happened (or would happen) to each idea, grouped by decision. */
export function renderReport(items: DispatchItem[], meta: { model: string; at: string; applied?: boolean }): string {
  const decided = items.filter((i) => i.action === "decided" && i.verdict);
  const count = (d: string) => decided.filter((i) => i.verdict!.decision === d).length;
  const lines = [
    `# Idea dispatch — ${meta.applied ? "run" : "shadow report"}`, ``,
    `Run ${meta.at} with ${meta.model}. ${meta.applied ? "Decisions were recorded and executed." : "Shadow mode: nothing was written, opened or created."}`, ``,
    `${items.length} ideas read: ${count("commission")} commission, ${count("tasks")} tasks, ${count("merge")} merge, ` +
      `${count("reject")} close, ${count("desk")} to a human, ${items.filter((i) => i.action === "skipped").length} skipped, ` +
      `${items.filter((i) => i.action === "error").length} errors.`, ``,
  ];
  for (const d of ["commission", "tasks", "merge", "reject", "desk"]) {
    const rows = decided.filter((i) => i.verdict!.decision === d);
    if (!rows.length) continue;
    lines.push(`## ${LABEL[d]} (${rows.length})`, ``, `| # | Idea | Voyage | Why | Detail |`, `|---|---|---|---|---|`);
    for (const i of rows) {
      const v = i.verdict!;
      const detail = d === "merge" ? `into #${v.merge_into}`
        : d === "tasks" ? v.tasks.map((t) => `${t.kind === "find_image" ? "image" : "quotation"} @ stage ${t.seq}`).join(", ")
        : d === "commission" ? `${v.reason_code}: ${v.brief}` : v.reason_code;
      const notes = [v.overridden && `server: ${v.overridden}`, i.second_pass && "second pass with the voyage's stages"].filter(Boolean).join("; ");
      lines.push(`| ${i.submission_id} | ${cell(i.title)} | ${cell(v.voyage ?? i.voyage ?? "—")} | ${cell(v.reason)}${notes ? ` _(${cell(notes)})_` : ""} | ${cell(detail)} |`);
    }
    lines.push(``);
  }
  const other = items.filter((i) => i.action !== "decided");
  if (other.length) {
    lines.push(`## Not judged (${other.length})`, ``, `| # | Idea | Why |`, `|---|---|---|`);
    for (const i of other) lines.push(`| ${i.submission_id} | ${cell(i.title)} | ${cell(i.skipped ?? i.detail ?? i.action)} |`);
    lines.push(``);
  }
  return lines.join("\n");
}
