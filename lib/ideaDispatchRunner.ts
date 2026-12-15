/**
 * Idea dispatch runner (lib/ideaDispatch.ts), with every outside world injected so it is testable offline.
 * scripts/dispatch_ideas.ts wires the real ports: PostgREST reads and one OpenAI chat completion per idea.
 *
 * SHADOW SLICE. This runner only reads. It decides what would happen to every open or approved idea and
 * returns the decisions for a report; it writes no row, opens no project and creates no task. The live
 * effects (merge, tasks, commission) come in the next slice, after the editor has read a shadow report.
 *
 * Order matters: ideas are judged oldest first, and each one sees the earlier ideas still standing, so the
 * oldest of a family of duplicates is the one kept and the later ones merge into it.
 */
import { ATLAS } from "./voyages";
import {
  DISPATCH_STATUSES, DISPATCH_TYPES, MAX_EARLIER, SYSTEM, decide, sanitise, ideaText, ideaTitle, ideaVoyage, ideaWaypoint, sha256, userBlock,
  type AtlasRef, type DispatchVerdict, type EarlierIdea, type IdeaRow, type StageRef,
} from "./ideaDispatch";

export type Read = (method: string, path: string) => Promise<any>;
/** One model call: (system, user) -> raw reply text. Throws on a provider failure. */
export type ModelCall = (system: string, user: string) => Promise<string>;

export type DispatchItem = {
  submission_id: number; type: string; status: string; created_at: string | null; title: string; voyage: string | null;
  action: "decided" | "skipped" | "error";
  /** Why it was skipped: work already started for it. */
  skipped?: string;
  verdict?: DispatchVerdict; prompt_sha256?: string; reply_sha256?: string; detail?: string;
};

const PAGE = 100, MAX_PAGES = 50;

export function atlasRefs(): AtlasRef[] {
  return ATLAS.map((a) => ({ slug: a.slug, title: a.title, navigator: a.navigator, years: a.years }));
}

/** Open or approved intent submissions, oldest first, paged by id. */
export async function loadIdeas(read: Read, limit: number): Promise<IdeaRow[]> {
  const out: IdeaRow[] = [];
  let after = 0;
  for (let page = 0; page < MAX_PAGES && out.length < limit; page++) {
    const rows = await read("GET", `submissions?type=in.(${DISPATCH_TYPES.join(",")})&status=in.(${DISPATCH_STATUSES.join(",")})` +
      `&id=gt.${after}&order=id.asc&limit=${PAGE}&select=id,type,status,target_voyage,created_at,payload`);
    if (!Array.isArray(rows) || !rows.length) break;
    for (const r of rows) {
      const id = Number(r?.id);
      if (Number.isSafeInteger(id) && id > 0 && out.length < limit) out.push({ ...r, id });
    }
    after = Math.max(...rows.map((r: any) => Number(r.id) || 0));
    if (rows.length < PAGE) break;
  }
  return out;
}

/** Ideas already attached to a project: work has started there, the dispatcher leaves them alone. */
export async function attachedIds(read: Read, ids: number[]): Promise<Set<number>> {
  const have = new Set<number>();
  for (let i = 0; i < ids.length; i += PAGE) {
    const chunk = ids.slice(i, i + PAGE);
    const rows = await read("GET", `editorial_topic_submissions?submission_id=in.(${chunk.join(",")})&select=submission_id`);
    for (const r of Array.isArray(rows) ? rows : []) have.add(Number(r.submission_id));
  }
  return have;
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

export async function runDispatch(ports: { read: Read; model: ModelCall; log?: (l: string) => void },
  opts: { limit?: number } = {}): Promise<DispatchItem[]> {
  const limit = Math.min(500, Math.max(1, opts.limit ?? 100));
  const log = ports.log ?? (() => {});
  const atlas = atlasRefs();
  const published = new Set(atlas.map((a) => a.slug));
  const ideas = await loadIdeas(ports.read, limit);
  const attached = await attachedIds(ports.read, ideas.map((i) => i.id));
  const stageCache = new Map<string, StageRef[]>();
  const standing: EarlierIdea[] = [];
  const out: DispatchItem[] = [];

  for (const row of ideas) {
    const title = ideaTitle(row), voyage = ideaVoyage(row);
    const item: DispatchItem = { submission_id: row.id, type: row.type, status: row.status, created_at: row.created_at ?? null, title, voyage, action: "decided" };
    if (attached.has(row.id)) {
      out.push({ ...item, action: "skipped", skipped: "already attached to a project" });
      standing.push({ id: row.id, type: row.type, voyage, title });
      continue;
    }
    try {
      let stages: StageRef[] = [];
      if (voyage && published.has(voyage)) {
        if (!stageCache.has(voyage)) stageCache.set(voyage, await loadStages(ports.read, voyage));
        stages = stageCache.get(voyage)!;
      }
      const input = {
        idea: { id: row.id, type: row.type, voyage, waypoint: ideaWaypoint(row), title, text: ideaText(row) },
        atlas, stages, earlier: [...standing].reverse().slice(0, MAX_EARLIER),
      };
      const user = userBlock(input);
      let raw: string;
      try { raw = await ports.model(SYSTEM, user); }
      catch (e: any) {
        log(`idea #${row.id}: model call failed: ${String(e?.message ?? e).slice(0, 120)}`);
        out.push({ ...item, action: "error", detail: "model call failed", prompt_sha256: sha256(user) });
        standing.push({ id: row.id, type: row.type, voyage, title });
        continue;
      }
      const verdict = decide(typeof raw === "string" ? raw : "", input);
      out.push({ ...item, verdict, prompt_sha256: sha256(user), reply_sha256: sha256(String(raw)) });
      // Only an idea that still stands can absorb later duplicates.
      if (verdict.decision !== "merge" && verdict.decision !== "reject") standing.push({ id: row.id, type: row.type, voyage, title });
    } catch (e: any) {
      log(`idea #${row.id}: ${String(e?.message ?? e).slice(0, 160)}`);
      out.push({ ...item, action: "error", detail: String(e?.message ?? e).slice(0, 160) });
      standing.push({ id: row.id, type: row.type, voyage, title });
    }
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

/** A Markdown report for the editor: what would happen to each idea, grouped by decision. */
export function renderReport(items: DispatchItem[], meta: { model: string; at: string }): string {
  const decided = items.filter((i) => i.action === "decided" && i.verdict);
  const count = (d: string) => decided.filter((i) => i.verdict!.decision === d).length;
  const lines = [
    `# Idea dispatch — shadow report`, ``,
    `Run ${meta.at} with ${meta.model}. Shadow mode: nothing was written, opened or created.`, ``,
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
      lines.push(`| ${i.submission_id} | ${cell(i.title)} | ${v.voyage ?? i.voyage ?? "—"} | ${cell(v.reason)}${v.overridden ? ` _(server: ${cell(v.overridden)})_` : ""} | ${cell(detail)} |`);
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
