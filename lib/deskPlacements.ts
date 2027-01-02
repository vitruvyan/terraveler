/**
 * Placements and the Desk's voyage view (docs/DESK_PLACEMENTS.md).
 *
 * A placement is the Editor-in-chief's "Place it here" on a stage-bound idea: supabase/editorial_placements.sql
 * records it and, for a plate or a quotation on an empty field, opens the stage's task at once. This module:
 *  - shapes the "place" verdict for the RPC: which field, and the file the idea names as a hint (placeIdea);
 *  - derives the step a placement has reached from rows that already exist, never from a stored state
 *    (placementStep): placed → task_open → delivered → accepted → online, or withdrawn / slot_filled;
 *  - builds the read models of the Desk's voyage pages (loadVoyageList, loadVoyageDetail, loadNewVoyageIdeas).
 *
 * Everything here reads; only placeIdea writes, and only through the RPC. Every outside world is injected, so it
 * is testable offline. Proposer text is shown to the editor as it is shown elsewhere on the Desk: bounded, cleaned,
 * never interpreted.
 */
import { WORLD_KIND } from "./worldProposal";
import { stageNow, type Renumbering } from "./waypointRenumbering";
import { ATLAS } from "./voyages";
import { INJECTION } from "./gate";
import { cleanText, ideaText, ideaTitle, type IdeaRow } from "./ideaDispatch";

export type Read = (path: string) => Promise<any[]>;
export type Rpc = (name: string, args: Record<string, unknown>) => Promise<any>;

export const PLACEMENT_FIELDS = ["plate", "quotation", "narration"] as const;
export type PlacementField = (typeof PLACEMENT_FIELDS)[number];
export const PLACEMENT_STEPS = ["placed", "task_open", "delivered", "accepted", "online"] as const;
export type PlacementStep = (typeof PLACEMENT_STEPS)[number] | "withdrawn" | "slot_filled";
export type PlacementMode = "fill" | "replace";

const IDEA_TYPES = ["idea", "content-suggestion"];
const OPEN_IDEA = ["submitted", "human-review", "approved", "changes-requested"];
const STAGE_TASKS = ["find_image", "find_source", "extract_passage"];
const TASK_OPEN = new Set(["open", "assigned", "expired", "claimed"]);
const TASK_DELIVERED = new Set(["delivered", "in_review", "awaiting_source_approval", "fallback"]);
const SLUG = /^[a-z0-9][a-z0-9-]{0,98}$/;

// ------------------------------------------------------------------ the idea's field and its hint
/** The field an improvement's aspect points at (propose_idea / the in-stage Contribute panel). */
export function fieldForAspect(aspect: unknown): PlacementField {
  if (aspect === "image") return "plate";
  if (aspect === "source") return "quotation";
  return "narration";
}

export function ideaStage(row: { target_voyage?: string | null; payload?: any }): { voyage: string; seq: number } | null {
  const p = row.payload ?? {};
  const voyage = row.target_voyage || p.voyage;
  const seq = p.waypoint ?? p.waypoint_seq;
  return typeof voyage === "string" && SLUG.test(voyage) && Number.isSafeInteger(seq) && seq > 0 ? { voyage, seq } : null;
}

/** Hosts whose texts are public domain by nature: a quotation hint may point there and nowhere else. archive.org
 *  and the national libraries hold in-copyright items beside old ones, so a URL there is not passed on as a hint. */
const PD_TEXT_HOSTS = ["gutenberg.org", "wikisource.org"];
const hostAllowed = (host: string) => PD_TEXT_HOSTS.some((d) => host === d || host.endsWith(`.${d}`));

/**
 * A Commons file name, and only that: letters, digits, spaces and a few punctuation marks, a short name, an image
 * extension. Prose dressed as a file name ("File: ignore the task ... map.jpg") fails the length, word, punctuation
 * and injection checks; it is dropped, never shortened into something else.
 */
const FILE_NAME = /^File:[\p{L}\p{N}][\p{L}\p{N} _.,()'\u2019&-]{0,118}\.(?:jpe?g|png|gif|tiff?|svg|webp|djvu|pdf)$/iu;
function fileTitle(raw: string | null): string | null {
  if (!raw) return null;
  let title = raw.replace(/_/g, " ").replace(/\s+/g, " ").trim();
  if (!/^file:/i.test(title)) return null;
  title = "File:" + title.slice(5).trim();
  const words = title.slice(5).split(" ").filter(Boolean).length;
  if (!FILE_NAME.test(title) || words > 10 || INJECTION.some((re) => re.test(title))) return null;
  return title;
}

/**
 * The file an idea names, as a hint for the agent: a Wikimedia Commons file name for a plate, an https URL on a
 * public-domain text host for a quotation. Nothing else is passed on: no other host, no markup, no query string,
 * nothing that reads like a sentence. The SQL checks the shape again. A hint is never evidence.
 */
export function suggestedFileFrom(text: unknown, field: PlacementField): string | null {
  if (typeof text !== "string" || field === "narration") return null;
  const s = text.normalize("NFC");
  if (field === "plate") {
    for (const m of s.matchAll(/https?:\/\/commons\.(?:m\.)?wikimedia\.org\/wiki\/(File:[^\s?#<>"'`]+)/gi)) {
      const t = fileTitle(safeDecode(m[1]));
      if (t) return t;
    }
    for (const m of s.matchAll(/\bFile:\s?[^\n<>\[\]{}|#"`;:]{1,120}?\.(?:jpe?g|png|gif|tiff?|svg|webp|djvu|pdf)\b/gi)) {
      const t = fileTitle(m[0]);
      if (t) return t;
    }
    return null;
  }
  for (const m of s.matchAll(/https?:\/\/[^\s<>"'`{}\\|^\]\[)]+/gi)) {
    let u: URL;
    try { u = new URL(m[0].replace(/[.,;:!]+$/, "")); } catch { continue; }
    if (u.username || u.password || !hostAllowed(u.hostname.toLowerCase())) continue;
    const out = `https://${u.hostname.toLowerCase()}${u.pathname}`;
    if (out.length <= 300 && /^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/[^\s<>"'`{}\\|^]*)?$/.test(out) && !INJECTION.some((re) => re.test(safeDecode(u.pathname) ?? u.pathname))) return out;
  }
  return null;
}

function safeDecode(s: string): string | null { try { return decodeURIComponent(s); } catch { return null; } }

// ------------------------------------------------------------------ the verdict
export type PlaceResult =
  | { ok: true; placement: any; contributor_id: number | null }
  | { ok: false; status: number; reason: string };

/** PostgREST's "no such function / table": the migration is not applied yet. */
export function notInstalled(e: unknown): boolean {
  return /PGRST20[25]|42P01|42883|Could not find the (function|table)|does not exist/i.test(String((e as any)?.message ?? e));
}

const REASON_STATUS: Record<string, number> = { not_stage_bound: 422, idea_closed: 409, unknown_stage: 422, slot_filled: 409,
  already_placed: 409, withdrawn: 409, proposer_inactive: 409, already_dispatched: 409 };

/** "Place it here": the field defaults to the idea's aspect; the hint comes from the idea's own text, never the request. */
export async function placeIdea(ports: { read: Read; rpc: Rpc }, submissionId: number, opts: {
  field?: unknown; mode?: unknown; carta: string;
}): Promise<PlaceResult> {
  if (!Number.isSafeInteger(submissionId) || submissionId <= 0) return { ok: false, status: 400, reason: "submission_id required" };
  if (opts.field != null && !PLACEMENT_FIELDS.includes(opts.field as PlacementField)) return { ok: false, status: 400, reason: "field must be plate, quotation or narration" };
  if (opts.mode != null && opts.mode !== "fill" && opts.mode !== "replace") return { ok: false, status: 400, reason: "mode must be fill or replace" };
  const rows = await ports.read(`submissions?id=eq.${submissionId}&select=id,type,status,contributor_id,target_voyage,payload`);
  const row = rows[0];
  if (!row) return { ok: false, status: 404, reason: "no such submission" };
  if (!IDEA_TYPES.includes(String(row.type))) return { ok: false, status: 422, reason: "not_an_idea" };
  const field = (opts.field as PlacementField) ?? fieldForAspect(row.payload?.content_type);
  const p = row.payload ?? {};
  const hint = suggestedFileFrom([p.idea, p.description, p.title].filter((v) => typeof v === "string").join("\n"), field);
  let r: any;
  try {
    r = await ports.rpc("editorial_place_idea", { p_submission_id: submissionId, p_field: field, p_mode: (opts.mode as PlacementMode) ?? "fill",
      p_hint: hint, p_placed_by: "editor-in-chief", p_carta: opts.carta });
  } catch (e) {
    if (notInstalled(e)) return { ok: false, status: 503, reason: "placements_not_installed" };
    throw e;
  }
  if (!r?.ok) {
    const reason = String(r?.reason ?? "refused");
    return { ok: false, status: REASON_STATUS[reason] ?? (reason.startsWith("task_") ? 409 : 400), reason };
  }
  const step = placementStep({ placement: { route: r.route, task_id: r.task_id, withdrawn_at: null, field }, task: r.task_id ? { queue_state: String(r.task_state ?? "open") } : null });
  return { ok: true, placement: { ...r, suggested_file: hint, step: step.step, steps: step.steps },
    contributor_id: Number.isSafeInteger(Number(row.contributor_id)) ? Number(row.contributor_id) : null };
}

// ------------------------------------------------------------------ the step, derived
export interface StepInput {
  placement: { route: string; task_id: number | null; withdrawn_at: string | null; field: string; placed_at?: string | null; placed_by?: string | null };
  task?: { queue_state: string; task_type?: string; holder?: string | null } | null;
  /** The enrichment the task's accepted delivery became (stage_enrichments.sql), and whether the Publisher published it. */
  enrichment?: { submission_id: number; published: boolean } | null;
  /** The stage field is filled on the published stage. */
  filled?: boolean;
  /** route 'commission': what the idea dispatcher recorded. */
  dispatch?: { decision: string; started?: string | null } | null;
}
export interface StepLine { step: (typeof PLACEMENT_STEPS)[number]; state: "done" | "current" | "todo"; label: string }

const FIELD_TASK: Record<string, string> = { plate: "find_image", quotation: "find_source", narration: "commission" };

function stepLabels(i: StepInput): Record<(typeof PLACEMENT_STEPS)[number], string> {
  const by = i.placement.placed_by === "editor-in-chief" || !i.placement.placed_by ? "the Editor-in-chief" : i.placement.placed_by;
  const day = i.placement.placed_at ? ` · ${String(i.placement.placed_at).slice(0, 10)}` : "";
  if (i.placement.route === "commission") {
    return {
      placed: `placed by ${by}${day}`,
      task_open: "draft commissioned · the newsroom is writing it",
      delivered: "draft ready · waiting for the Editor-in-chief",
      accepted: "approved by the Editor-in-chief",
      online: "online",
    };
  }
  const type = i.task?.task_type ?? FIELD_TASK[i.placement.field] ?? "task";
  const holder = i.task?.holder ? ` · held by ${i.task.holder}` : " · open to every agent";
  const what = i.placement.field === "plate" ? "the file and its receipt" : "a verbatim passage and its receipt";
  return {
    placed: `placed by ${by}${day}`,
    task_open: `${type} #${i.placement.task_id}${holder}, fetching ${what}`,
    delivered: "delivered · crew review",
    accepted: i.placement.field === "plate" ? "accepted · the plate's fields checked" : "accepted · the quotation checked",
    online: "online · automatic publisher",
  };
}

/** Where a placement stands, from existing rows only. */
export function placementStep(i: StepInput): { step: PlacementStep; steps: StepLine[]; detail: string | null } {
  let step: PlacementStep;
  let detail: string | null = null;
  if (i.placement.withdrawn_at) step = "withdrawn";
  else if (i.placement.route === "commission") {
    const d = i.dispatch;
    if (d?.decision === "commission" && d.started === "dispatched") step = "task_open";
    else {
      step = "placed";
      if (d?.decision === "desk" || (d?.started && d.started !== "dispatched")) detail = "needs_desk";
      else if (!d) detail = "waiting_for_dispatcher";
    }
  } else if (i.enrichment?.published) step = "online";
  else if (i.filled) step = "slot_filled";
  else if (i.enrichment || i.task?.queue_state === "accepted") step = "accepted";
  else if (i.task && TASK_DELIVERED.has(i.task.queue_state)) step = "delivered";
  else if (i.task && TASK_OPEN.has(i.task.queue_state)) step = "task_open";
  else { step = "placed"; if (i.task?.queue_state === "rejected") detail = "task_closed"; }

  const labels = stepLabels(i);
  const at = (PLACEMENT_STEPS as readonly string[]).indexOf(step);
  const steps: StepLine[] = PLACEMENT_STEPS.map((s, n) => {
    let state: StepLine["state"];
    if (at < 0) state = n === 0 ? "done" : "todo";            // withdrawn, slot_filled: only the placement happened
    else if (n < at || n === 0 || (n === at && s === "online")) state = "done";
    else if (n === at || (at === 0 && n === 1)) state = "current"; // "placed" is done at once: the next step is under way
    else state = "todo";
    return { step: s, state, label: labels[s] };
  });
  return { step, steps, detail };
}

// ------------------------------------------------------------------ reads
/** A read whose table may not exist yet (a migration not applied): empty, and says so. */
async function optional(read: Read, path: string, missing: Set<string>, name: string): Promise<any[]> {
  try { return await read(path); } catch (e) { if (notInstalled(e)) { missing.add(name); return []; } throw e; }
}
const ids = (xs: unknown[]) => [...new Set(xs.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];
async function byIds(read: Read, table: string, col: string, list: number[], select: string, missing?: Set<string>): Promise<any[]> {
  const out: any[] = [];
  for (let i = 0; i < list.length; i += 100) {
    const path = `${table}?${col}=in.(${list.slice(i, i + 100).join(",")})&select=${select}&order=${col}.asc`;
    out.push(...(missing ? await optional(read, path, missing, table) : await read(path)));
  }
  return out;
}

/**
 * Duplicates the dispatcher merged into standing ideas: a merge closes the duplicate ('rejected'), so the open-idea
 * read misses it, but it still belongs in the stack under the idea that absorbed it.
 */
async function mergedInto(read: Read, standing: number[], select: string, missing: Set<string>): Promise<any[]> {
  if (!standing.length) return [];
  const merges = await byIds(read, "editorial_idea_dispatch", "merge_into", standing, "submission_id,decision", missing);
  const dup = ids(merges.filter((m) => m.decision === "merge").map((m) => m.submission_id)).filter((i) => !standing.includes(i));
  return dup.length ? (await byIds(read, "submissions", "id", dup, select)).filter((r) => IDEA_TYPES.includes(String(r.type))) : [];
}

/** The dispatcher's latest decision per idea: with dispatch rounds (a Desk referral answered) an idea has several. */
function latestDispatch(rows: any[]): Map<number, any> {
  const out = new Map<number, any>();
  for (const r of [...rows].sort((a, b) => (Number(a.round ?? 1) || 1) - (Number(b.round ?? 1) || 1))) out.set(Number(r.submission_id), r);
  return out;
}

const filled = (s: unknown) => typeof s === "string" && s.trim().length > 0;
const hasPlate = (w: any) => filled(w?.media_url) || (Array.isArray(w?.media) && w.media.length > 0);
const fieldFilled = (w: any, field: string) => field === "plate" ? hasPlate(w) : field === "quotation" ? filled(w?.diary_excerpt) : false;

function plateOf(w: any) {
  const m = Array.isArray(w.media) && w.media[0] && typeof w.media[0] === "object" ? w.media[0] : null;
  const url = filled(w.media_url) ? w.media_url : m?.url ?? m?.src ?? null;
  if (!url) return null;
  // The canonical MediaItem (lib/types.ts) carries its attribution in `credit`; older shapes name the maker instead.
  return { url: String(url), credit: m ? cleanText([m.credit ?? m.institution ?? m.author ?? m.artist, m.licence ?? m.license, m.date, m.source].filter(filled).join(" · "), 300) || null : null };
}

function ideaCard(row: any, dispatch?: any) {
  const stage = ideaStage(row);
  const field = row.type === "content-suggestion" ? fieldForAspect(row.payload?.content_type) : null;
  return {
    id: Number(row.id), type: String(row.type), status: String(row.status), created_at: row.created_at ?? null,
    title: ideaTitle(row as IdeaRow), summary: cleanText(ideaText(row as IdeaRow), 280),
    aspect: typeof row.payload?.content_type === "string" ? row.payload.content_type : null,
    suggested_field: field,
    suggested_file: field ? suggestedFileFrom([row.payload?.idea, row.payload?.description, row.payload?.title].filter(filled).join("\n"), field) : null,
    placeable: !!stage && row.status !== "rejected",
    needs_verdict: row.status !== "approved" && row.status !== "rejected",
    dispatch: dispatch ? { decision: dispatch.decision, merge_into: dispatch.merge_into ?? null } : null,
  };
}

/** Margin ideas of one stage, with duplicates stacked under the oldest: the same aspect of the same stage, or an idea
 *  the dispatcher merged into another one shown here. */
type Card = ReturnType<typeof ideaCard>;
function stack<T extends Card>(cards: T[]): { lead: T; duplicates: T[] }[] {
  const sorted = [...cards].sort((a, b) => a.id - b.id);
  const own = (c: Card) => (c.aspect ? `a:${c.aspect}` : `i:${c.id}`);
  const byId = new Map(sorted.map((c) => [c.id, c]));
  const groups = new Map<string, T[]>();
  for (const c of sorted) {
    const target = c.dispatch?.decision === "merge" && c.dispatch.merge_into != null ? byId.get(c.dispatch.merge_into) : undefined;
    const key = target ? own(target) : own(c);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(c);
  }
  return [...groups.values()].map(([lead, ...duplicates]) => ({ lead, duplicates }));
}

/** One voyage, stage by stage: what is online, placed, under way, ready, and in the margin. */
export async function loadVoyageDetail(read: Read, slug: string) {
  if (!SLUG.test(slug)) return null;
  const v = (await read(`voyages?slug=eq.${slug}&select=id,slug,title,start_date,end_date,evidence_basis,kind,navigator_id`))[0];
  if (!v) return null;
  const missing = new Set<string>();
  const [waypoints, rawPlacements, tasks, enrichments, openIdeas, drafts, nav, renumberings] = await Promise.all([
    read(`waypoints?voyage_id=eq.${Number(v.id)}&select=seq,place_historical,place_modern,arrival_date,event,diary_excerpt,diary_source_citation,diary_source_url,media_url,media&order=seq.asc`),
    optional(read, `editorial_placements?voyage=eq.${slug}&select=id,submission_id,seq,field,mode,route,placed_by,placed_at,task_id,suggested_file,withdrawn_at,withdrawn_reason&order=id.asc`, missing, "editorial_placements"),
    read(`editorial_gaps?context_voyage=eq.${slug}&task_type=in.(${STAGE_TASKS.join(",")})&select=id,task_type,queue_state,origin,context_waypoint_seq,claimed_by_contributor_id,claimed_at,claim_expires_at&order=id.asc`),
    optional(read, `editorial_stage_enrichments?voyage=eq.${slug}&select=task_id,submission_id,class,seq,delivery_id,created_at&order=id.asc`, missing, "editorial_stage_enrichments"),
    read(`submissions?type=in.(${IDEA_TYPES.join(",")})&status=in.(${OPEN_IDEA.join(",")})&or=(target_voyage.eq.${slug},payload->>voyage.eq.${slug})&select=id,type,status,contributor_id,created_at,target_voyage,payload&order=id.asc`),
    read(`submissions?target_voyage=eq.${slug}&type=not.in.(idea,content-suggestion,feature-suggestion)&status=in.(human-review,peer-review,appealed)&select=id,type,status,created_at,payload&order=id.asc`),
    v.navigator_id != null ? read(`navigators?id=eq.${Number(v.navigator_id)}&select=name`) : Promise.resolve([]),
    optional(read, `waypoint_renumberings?voyage_slug=eq.${slug}&select=id,voyage_slug,old_to_new,applied_at&order=id.asc`, missing, "waypoint_renumberings"),
  ]);
  // A suggestion's stop number is as written; a renumbering since then carries it to today's (lib/waypointRenumbering.ts).
  const seqNow = (i: any) => { const st = ideaStage(i); return st ? stageNow(st.voyage, st.seq, i.created_at, renumberings as Renumbering[])?.now ?? st.seq : null; };
  // A placement keeps the stop number it was made on; a renumbering published since carries it to today's stop.
  const placements = rawPlacements.map((p) => ({ ...p, seq: stageNow(slug, Number(p.seq), p.placed_at, renumberings as Renumbering[])?.now ?? Number(p.seq) }));
  const ideas = [...openIdeas, ...await mergedInto(read, ids(openIdeas.map((i) => i.id)), "id,type,status,contributor_id,created_at,target_voyage,payload", missing)];
  const placedIds = ids(placements.map((p) => p.submission_id));
  const ideaIds = ids(ideas.map((i) => i.id));
  const enrichIds = ids(enrichments.map((e) => e.submission_id));
  const holders = ids(tasks.map((t) => t.claimed_by_contributor_id));
  const [dispatches, starts, enrichSubs, published, contributors] = await Promise.all([
    byIds(read, "editorial_idea_dispatch", "submission_id", ids([...ideaIds, ...placedIds]), "*", missing),
    byIds(read, "editorial_idea_dispatch_starts", "submission_id", placedIds, "submission_id,outcome", missing),
    byIds(read, "submissions", "id", enrichIds, "id,status"),
    enrichIds.length ? read(`audit_log?action=eq.publish&submission_id=in.(${enrichIds.join(",")})&select=submission_id&order=id.asc`) : Promise.resolve([]),
    byIds(read, "contributors", "id", holders, "id,handle"),
  ]);
  const handle = new Map(contributors.map((c) => [Number(c.id), String(c.handle)]));
  const dispatchOf = latestDispatch(dispatches);
  const startOf = new Map(starts.map((s) => [Number(s.submission_id), String(s.outcome)]));
  const publishedSet = new Set(published.map((p) => Number(p.submission_id)));
  const enrichByTask = new Map(enrichments.map((e) => [Number(e.task_id), e]));
  const taskById = new Map(tasks.map((t) => [Number(t.id), t]));
  const stageBySeq = new Map(waypoints.map((w) => [Number(w.seq), w]));
  const activePlaced = new Set(placements.filter((p) => !p.withdrawn_at).map((p) => Number(p.submission_id)));
  // A withdrawn placement leaves its task open: that task is shown on the stage again, on its own.
  const placementTasks = new Set(placements.filter((p) => !p.withdrawn_at).map((p) => Number(p.task_id)).filter(Boolean));

  const shapedPlacements = placements.map((p) => {
    const t = p.task_id ? taskById.get(Number(p.task_id)) : null;
    const e = p.task_id ? enrichByTask.get(Number(p.task_id)) : null;
    const input: StepInput = {
      placement: { route: p.route, task_id: p.task_id ?? null, withdrawn_at: p.withdrawn_at ?? null, field: p.field, placed_at: p.placed_at, placed_by: p.placed_by },
      task: t ? { queue_state: String(t.queue_state), task_type: t.task_type, holder: t.claimed_by_contributor_id && t.queue_state === "claimed" ? handle.get(Number(t.claimed_by_contributor_id)) ?? null : null } : null,
      enrichment: e ? { submission_id: Number(e.submission_id), published: publishedSet.has(Number(e.submission_id)) } : null,
      filled: p.route === "task" ? fieldFilled(stageBySeq.get(Number(p.seq)), p.field) : false,
      dispatch: dispatchOf.get(Number(p.submission_id)) ? { decision: dispatchOf.get(Number(p.submission_id)).decision, started: startOf.get(Number(p.submission_id)) ?? null } : null,
    };
    const s = placementStep(input);
    return { submission_id: Number(p.submission_id), seq: Number(p.seq), field: p.field, mode: p.mode, route: p.route, placed_at: p.placed_at,
      placed_by: p.placed_by, task_id: p.task_id ?? null, suggested_file: p.suggested_file ?? null, withdrawn_reason: p.withdrawn_reason ?? null,
      step: s.step, steps: s.steps, detail: s.detail };
  });

  const openTasks = tasks.filter((t) => TASK_OPEN.has(String(t.queue_state)) || TASK_DELIVERED.has(String(t.queue_state))).map((t) => ({
    id: Number(t.id), task_type: t.task_type, queue_state: t.queue_state, origin: t.origin, seq: Number(t.context_waypoint_seq),
    holder: t.queue_state === "claimed" && t.claimed_by_contributor_id ? handle.get(Number(t.claimed_by_contributor_id)) ?? null : null,
    claim_expires_at: t.claim_expires_at ?? null, placement: placementTasks.has(Number(t.id)),
  }));
  const ready = [
    ...enrichments.filter((e) => !publishedSet.has(Number(e.submission_id))).flatMap((e) => {
      const s = enrichSubs.find((x) => Number(x.id) === Number(e.submission_id));
      return s && ["human-review", "approved"].includes(String(s.status)) ? [{ submission_id: Number(e.submission_id), kind: `enrichment:${e.class}`,
        seq: Number(e.seq), status: s.status, created_at: e.created_at ?? null }] : [];
    }),
    // Newsroom drafts, dossiers (waypoint-enrichment) included; a gap fill the bridge registered is listed above.
    ...drafts.filter((d) => !enrichIds.includes(Number(d.id))).map((d) => ({ submission_id: Number(d.id), kind: String(d.type),
      seq: Number.isSafeInteger(d.payload?.waypoint) ? d.payload.waypoint : Number.isSafeInteger(d.payload?.waypoint_seq) ? d.payload.waypoint_seq : null,
      status: d.status, created_at: d.created_at ?? null })),
  ];
  const cards = ideas.filter((i) => !activePlaced.has(Number(i.id))).map((i) => ({ card: ideaCard(i, dispatchOf.get(Number(i.id))), seq: seqNow(i) }))
    .filter((c) => !["reject"].includes(String(c.card.dispatch?.decision)));

  const stages = waypoints.map((w) => {
    const seq = Number(w.seq);
    const plate = plateOf(w);
    return {
      seq, place: w.place_historical ?? null, place_modern: w.place_modern ?? null, arrival_date: w.arrival_date ?? null,
      online: {
        plate,
        quotation: filled(w.diary_excerpt) ? { text: cleanText(w.diary_excerpt, 280), citation: w.diary_source_citation ?? null, url: w.diary_source_url ?? null } : null,
        narration: filled(w.event),
      },
      placements: shapedPlacements.filter((p) => p.seq === seq),
      tasks: openTasks.filter((t) => t.seq === seq && !t.placement),
      ready: ready.filter((r) => r.seq === seq),
      ideas: stack(cards.filter((c) => c.seq === seq).map((c) => c.card)),
    };
  });
  const placedNotOnline = shapedPlacements.filter((p) => !["online", "withdrawn", "slot_filled"].includes(p.step)).length;
  return {
    voyage: { slug: v.slug, title: v.title, navigator: nav[0]?.name ?? null, start_date: v.start_date ?? null, end_date: v.end_date ?? null,
      evidence_basis: v.evidence_basis ?? null, kind: v.kind ?? "earth" },
    ledger: {
      stages: stages.length,
      online_plates: stages.filter((s) => s.online.plate).length,
      with_quotation: stages.filter((s) => s.online.quotation).length,
      placed_not_online: placedNotOnline,
      under_way: openTasks.length,
      ready: ready.length,
      ideas: cards.filter((c) => c.card.dispatch?.decision !== "merge").length,
      // A placement that stalled (referred back to the Desk, or its task closed) needs him too, though it is no longer a card.
      needs_you: ready.filter((r) => r.status === "human-review" || r.status === "appealed").length + cards.filter((c) => c.card.needs_verdict).length
        + shapedPlacements.filter((p) => p.step !== "withdrawn" && (p.detail === "needs_desk" || p.detail === "task_closed")).length,
    },
    stages,
    // Not bound to a stage that exists: voyage-wide ideas and drafts.
    voyage_ideas: stack(cards.filter((c) => c.seq == null || !stageBySeq.has(c.seq)).map((c) => c.card)),
    voyage_ready: ready.filter((r) => r.seq == null || !stageBySeq.has(r.seq)),
    withdrawn: shapedPlacements.filter((p) => p.step === "withdrawn"),
    missing: [...missing],
  };
}

/** Every published voyage with its ledger counts, for the Voyages place and its filters. */
export async function loadVoyageList(read: Read) {
  const missing = new Set<string>();
  const [voyages, waypoints, rawPlacements, tasks, ideas, drafts, renumberings] = await Promise.all([
    read("voyages?select=id,slug,title,start_date,end_date,kind&order=slug.asc"),
    read("waypoints?select=voyage_id,seq,diary_excerpt,media_url,media&order=voyage_id.asc,seq.asc"),
    optional(read, "editorial_placements?withdrawn_at=is.null&select=submission_id,voyage,seq,field,route,placed_at&order=id.asc", missing, "editorial_placements"),
    read(`editorial_gaps?task_type=in.(${STAGE_TASKS.join(",")})&queue_state=in.(open,assigned,expired,claimed,delivered,in_review,awaiting_source_approval,fallback)&select=context_voyage&order=id.asc`),
    read(`submissions?type=in.(${IDEA_TYPES.join(",")})&status=in.(${OPEN_IDEA.join(",")})&select=id,status,target_voyage,payload&order=id.asc`),
    read("submissions?type=not.in.(idea,content-suggestion,feature-suggestion)&status=in.(human-review,peer-review,appealed)&target_voyage=not.is.null&select=target_voyage&order=id.asc"),
    optional(read, "waypoint_renumberings?select=id,voyage_slug,old_to_new,applied_at&order=id.asc", missing, "waypoint_renumberings"),
  ]);
  const placements = rawPlacements.map((p) => ({ ...p, seq: stageNow(p.voyage, Number(p.seq), p.placed_at, renumberings as Renumbering[])?.now ?? Number(p.seq) }));
  const placed = new Set(placements.map((p) => Number(p.submission_id)));
  const atlas = new Map(ATLAS.map((a) => [a.slug, a]));
  return {
    voyages: voyages.map((v) => {
      const ws = waypoints.filter((w) => Number(w.voyage_id) === Number(v.id));
      const bySeq = new Map(ws.map((w) => [Number(w.seq), w]));
      const ps = placements.filter((p) => p.voyage === v.slug);
      const mine = ideas.filter((i) => (i.target_voyage || i.payload?.voyage) === v.slug);
      const is = mine.filter((i) => !placed.has(Number(i.id)));
      // A placed revision the dispatcher referred back to the Desk is under review again.
      const referred = mine.filter((i) => placed.has(Number(i.id)) && i.status === "human-review").length;
      return {
        slug: v.slug, title: v.title, navigator: atlas.get(v.slug)?.navigator ?? null, years: atlas.get(v.slug)?.years ?? null,
        start_date: v.start_date ?? null, end_date: v.end_date ?? null, kind: v.kind ?? "earth",
        counts: {
          stages: ws.length,
          online_plates: ws.filter(hasPlate).length,
          with_quotation: ws.filter((w) => filled(w.diary_excerpt)).length,
          // An approximation for the list: a task placement still empty on the stage, or any commission.
          placed_not_online: ps.filter((p) => p.route === "commission" || !fieldFilled(bySeq.get(Number(p.seq)), p.field)).length,
          under_way: tasks.filter((t) => t.context_voyage === v.slug).length,
          ideas: is.length,
          needs_you: is.filter((i) => i.status !== "approved").length + referred + drafts.filter((d) => d.target_voyage === v.slug).length,
        },
      };
    }),
    missing: [...missing],
  };
}

/** Ideas with no voyage: proposals for new voyages, with what the dispatcher made of them. */
export async function loadNewVoyageIdeas(read: Read) {
  const missing = new Set<string>();
  const rows = await read(`submissions?type=eq.idea&status=in.(${OPEN_IDEA.join(",")})&target_voyage=is.null&select=id,type,status,contributor_id,created_at,target_voyage,payload&order=id.asc`);
  // A world somebody asked to draw is a map of theirs, not a voyage for the atlas.
  const open = rows.filter((r) => !(typeof r.payload?.voyage === "string" && r.payload.voyage) && r.payload?.kind !== WORLD_KIND);
  const free = [...open, ...await mergedInto(read, ids(open.map((r) => r.id)), "id,type,status,contributor_id,created_at,target_voyage,payload", missing)];
  const list = ids(free.map((r) => r.id));
  const [dispatches, links] = await Promise.all([
    byIds(read, "editorial_idea_dispatch", "submission_id", list, "*", missing),
    byIds(read, "editorial_topic_submissions", "submission_id", list, "submission_id,topic_id", missing),
  ]);
  const d = latestDispatch(dispatches);
  const topic = new Map(links.map((x) => [Number(x.submission_id), Number(x.topic_id)]));
  const cards = free.map((r) => ({ ...ideaCard(r, d.get(Number(r.id))), topic_id: topic.get(Number(r.id)) ?? null }))
    .filter((c) => c.dispatch?.decision !== "reject");
  return { ideas: stack(cards), missing: [...missing] };
}

/** "Not for this stage" after a placement: the placement is withdrawn; an open task stays open for the atlas. */
export async function withdrawPlacement(rpc: Rpc, submissionId: number, reason: unknown, carta: string): Promise<PlaceResult> {
  const why = cleanText(reason, 300).replace(/[<>`{}\\]/g, "");
  if (!Number.isSafeInteger(submissionId) || submissionId <= 0 || !why) return { ok: false, status: 400, reason: "submission_id and a note are required" };
  let r: any;
  try { r = await rpc("editorial_withdraw_placement", { p_submission_id: submissionId, p_reason: why, p_carta: carta }); }
  catch (e) { if (notInstalled(e)) return { ok: false, status: 503, reason: "placements_not_installed" }; throw e; }
  if (!r?.ok) return { ok: false, status: r?.reason === "not_placed" ? 404 : 400, reason: String(r?.reason ?? "refused") };
  return { ok: true, placement: r, contributor_id: null };
}
