/* From the backend's voyage read to the log the page draws.
 *
 * The backend builds three read models in lib/deskPlacements.ts
 * (loadVoyageDetail, loadVoyageList, loadNewVoyageIdeas) and serves them at
 * GET /api/desk/voyages[/slug|/new]; docs/DESK_PLACEMENTS.md describes them.
 * The functions here only rename and regroup what those reads carry. Where a
 * read does not carry something the page has a place for, the place stays
 * empty (null) and the page says so. Nothing is worked out in its stead:
 *
 *  - a stage's narration: the read says that one is online, not its words;
 *  - a plate's caption, and its provenance field by field: one credit line;
 *  - a stage's certainty;
 *  - who proposed an idea;
 *  - the words of an idea once it is placed, and of a task or a draft;
 *  - when a veto window closes.
 *
 * Pure: the shapes are taken as types only. test/desk-voyage-read.test.ts.
 */
import type { loadNewVoyageIdeas, loadVoyageDetail, loadVoyageList } from "./deskPlacements";
import type { LogIdea, LogPlacement, LogReady, LogStage, LogTask, PlacementState, StageField, VoyageEntry, VoyageLog } from "./deskVoyage";

export type VoyageDetail = NonNullable<Awaited<ReturnType<typeof loadVoyageDetail>>>;
export type VoyageList = Awaited<ReturnType<typeof loadVoyageList>>;
export type NewVoyageIdeas = Awaited<ReturnType<typeof loadNewVoyageIdeas>>;

/** Whether the voyage pages are switched on. Server-side only. */
export const voyageViewOn = () => process.env.DESK_VOYAGE_VIEW === "1";

const FIELDS: StageField[] = ["narration", "quotation", "plate"];
const asField = (v: unknown): StageField | null => (FIELDS.includes(v as StageField) ? (v as StageField) : null);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

const TASK_FIELD: Record<string, StageField> = { find_image: "plate", find_source: "quotation", extract_passage: "quotation" };
const DELIVERED = new Set(["delivered", "in_review", "awaiting_source_approval", "fallback"]);

/** The editor is "the Editor-in-chief" in the backend's rows, and is named so on the page. */
const placedBy = (v: unknown) => (!v || v === "editor-in-chief" ? "the Editor-in-chief" : String(v));

type Card = VoyageDetail["voyage_ideas"][number]["lead"];
type Stack = { lead: Card; duplicates: Card[] };

/** A margin note: the oldest idea of a stack, with the others asking for the same thing listed under it. */
export function stackIdea(stack: Stack): LogIdea {
  const { lead, duplicates } = stack;
  return {
    id: lead.id,
    field: asField(lead.suggested_field),
    by: null,
    at: text(lead.created_at),
    title: text(lead.title),
    proposal: text(lead.summary) ?? text(lead.title) ?? `Idea #${lead.id}`,
    placeable: Boolean(lead.placeable),
    ruled: !lead.needs_verdict,
    suggestedFile: text(lead.suggested_file),
    duplicates: duplicates.map((d) => ({ id: d.id, title: text(d.title) })),
  };
}

type RawPlacement = VoyageDetail["stages"][number]["placements"][number];

export function placementFromRead(p: RawPlacement): LogPlacement {
  const field = asField(p.field) ?? "narration";
  return {
    ideaId: p.submission_id,
    field,
    summary: null,
    state: p.step as PlacementState,
    placedBy: placedBy(p.placed_by),
    placedAt: String(p.placed_at ?? ""),
    route: p.route === "commission" ? "commission" : "task",
    mode: p.mode === "replace" ? "replace" : "fill",
    task: p.task_id ? { id: Number(p.task_id), kind: field === "plate" ? "find_image" : "find_source", holder: null } : null,
    suggestedFile: text(p.suggested_file),
    withdrawnReason: text(p.withdrawn_reason),
    steps: p.steps.map((s) => ({ mark: s.state === "current" ? "now" : s.state, text: s.label })),
    detail: p.detail,
  };
}

type RawReady = VoyageDetail["voyage_ready"][number];

/** A draft and who it waits for. An enrichment names its field; any other draft does not. */
export function readyFromRead(r: RawReady): LogReady {
  const kind = String(r.kind);
  const state = String(r.status);
  return {
    id: r.submission_id,
    field: kind === "enrichment:image" ? "plate" : kind === "enrichment:quotation" ? "quotation" : null,
    kind,
    summary: null,
    waits: state === "human-review" || state === "appealed" ? "you" : state === "peer-review" ? "crew" : "publisher",
  };
}

type RawTask = VoyageDetail["stages"][number]["tasks"][number];

export function taskFromRead(t: RawTask): LogTask {
  const kind = String(t.task_type);
  return { id: t.id, kind, field: TASK_FIELD[kind] ?? "quotation", summary: null, holder: text(t.holder), delivered: DELIVERED.has(String(t.queue_state)) };
}

const NOT_INSTALLED: Record<string, string> = {
  editorial_placements: "Placements are not installed on the data plane yet: nothing can be placed from this page, and no placement is shown.",
  editorial_stage_enrichments: "The stage enrichments table is missing: drafts from accepted deliveries are not shown.",
  editorial_idea_dispatch: "The idea dispatcher's decisions are missing: merged duplicates are not stacked.",
  editorial_idea_dispatch_starts: "The idea dispatcher's commissions are missing: a commissioned placement may read as waiting.",
  waypoint_renumberings: "Stage renumberings are missing: an idea written before a renumbering may sit beside the wrong stage.",
  editorial_topic_submissions: "The link between ideas and newsroom topics is missing.",
};
export const missingNotices = (missing: string[]): string[] => missing.map((name) => NOT_INSTALLED[name] ?? `The table ${name} is missing from the read.`);

/** Whether "Place it here" can work at all: the placements migration is applied. */
export const placementsInstalled = (missing: string[]) => !missing.includes("editorial_placements");

/** The year in a title repeats the mono line above it. */
const plainTitle = (title: unknown) => String(title ?? "").replace(/\s*\([\d\s–-]+\)\s*$/, "");

export function logFromRead(d: VoyageDetail): VoyageLog {
  /* The read lists an idea whose placement was withdrawn as placeable again, and the verdict then refuses it
     ("withdrawn": a withdrawal is final). The read's own list of withdrawals settles it before a button is offered. */
  const taken = new Set(d.withdrawn.map((p) => p.submission_id));
  const ideaFromStack = (stack: Stack): LogIdea => { const idea = stackIdea(stack); return taken.has(idea.id) ? { ...idea, withdrawn: true } : idea; };
  const stages: LogStage[] = d.stages.map((s) => ({
    seq: s.seq,
    place: text(s.place) ?? text(s.place_modern) ?? `Stage ${s.seq}`,
    modern: text(s.place_modern),
    date: text(s.arrival_date),
    certainty: null,
    online: {
      narration: s.online.narration ? { text: null } : null,
      quotation: s.online.quotation ? { text: s.online.quotation.text, citation: text(s.online.quotation.citation) } : null,
      plate: s.online.plate ? { url: s.online.plate.url, caption: null, credit: null, license: null, source: null, date: null, creditLine: s.online.plate.credit } : null,
    },
    ready: s.ready.map(readyFromRead),
    tasks: s.tasks.map(taskFromRead),
    placements: s.placements.map(placementFromRead),
    ideas: s.ideas.map(ideaFromStack),
  }));
  return {
    slug: String(d.voyage.slug),
    title: plainTitle(d.voyage.title),
    start: text(d.voyage.start_date),
    end: text(d.voyage.end_date),
    witness: text(d.voyage.navigator),
    ideas: d.voyage_ideas.map(ideaFromStack),
    ready: d.voyage_ready.map(readyFromRead),
    stages,
    notices: missingNotices(d.missing),
  };
}

export const voyagesFromRead = (list: VoyageList): VoyageEntry[] => list.voyages.map((v) => ({ slug: String(v.slug), title: plainTitle(v.title) }));

export const newVoyageIdeasFromRead = (read: NewVoyageIdeas): LogIdea[] => read.ideas.map((stack) => ({ ...stackIdea(stack), placeable: false }));
