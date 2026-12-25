/* The voyage as a ship's log: what the Desk reads, and what it says about it.
 *
 * A voyage page lists the stages down a column and, under each, its content in
 * layers by the state it is really in: online, ready, under way, an idea in
 * the margin. The types here are the shape the page draws. lib/deskVoyageRead
 * turns the backend's voyage read (GET /api/desk/voyages/[slug]) into it; the
 * specimen page feeds it from lib/deskVoyageFixture. Where the backend's read
 * does not carry a field, the field is null here and the page says so: nothing
 * is filled in.
 *
 * One rule the types enforce: a placement's state is given, never worked out.
 * Nothing here reads a submission's state, and a ruling is not a place in the log.
 *
 * Pure: no React, no fetch. test/desk-voyage.test.ts holds it.
 */

export type StageField = "narration" | "quotation" | "plate";

/** Where a placed fragment stands. The backend's words, in the backend's order. */
export type PlacementState = "placed" | "task_open" | "delivered" | "accepted" | "online" | "withdrawn" | "slot_filled";

/** A plate and its provenance. The backend's read gives the provenance as one line (`creditLine`) and no caption. */
export type LogPlate = {
  url: string | null; caption: string | null; credit: string | null; license: string | null; source: string | null; date: string | null;
  creditLine?: string | null;
};

export type LogQuotation = { text: string; citation: string | null };

/**
 * A complete draft and who it waits for: the editor, the crew's review, the
 * automatic publisher, or the veto window. `field` is null where the read does
 * not say which field the draft is for; `kind` is the backend's own word for it.
 */
export type LogReady = {
  id: number; field: StageField | null; kind?: string | null; summary: string | null;
  waits: "you" | "crew" | "publisher" | "veto"; vetoEnds?: string | null;
};

/** An open task. `holder` is the agent holding it, or null while nobody does; `delivered` once it is with the crew. */
export type LogTask = { id: number; kind: string; field: StageField; summary: string | null; holder: string | null; delivered?: boolean };

export type PlacementStep = { mark: "done" | "now" | "todo"; text: string };

/** A fragment the editor placed in this stage. It is part of the layout and not yet (or no longer) public. */
export type LogPlacement = {
  ideaId: number;
  field: StageField;
  /** The idea's words. The backend's read does not carry them for a placed idea: null there. */
  summary: string | null;
  state: PlacementState;
  placedBy: string;
  placedAt: string;
  /** "task": an agent fetches it and the publisher may put it online. "commission": a draft that waits for the editor. */
  route?: "task" | "commission";
  mode?: "fill" | "replace";
  task?: { id: number | null; kind: string; holder: string | null } | null;
  plate?: LogPlate | null;
  /** The file the idea named, passed to the agent as a hint. */
  suggestedFile?: string | null;
  withdrawnReason?: string | null;
  /** The backend's own step lines. Where they are given, they are printed as they are. */
  steps?: PlacementStep[];
  /** Why a placement stands still: "needs_desk", "waiting_for_dispatcher" or "task_closed". */
  detail?: string | null;
};

/** A proposal in the margin. `ruled` marks one already accepted that has no place yet. */
export type LogIdea = {
  id: number; field: StageField | null; by: string | null; at: string | null; proposal: string; note?: string | null;
  title?: string | null;
  /** Whether "Place it here" may be offered. Where it is not given, an idea that names a field can be placed. */
  placeable?: boolean;
  ruled?: boolean;
  /** Its placement was taken back. A withdrawal is final, so it is shown and cannot be placed again. */
  withdrawn?: boolean;
  suggestedFile?: string | null;
  /** Other ideas asking for the same thing, stacked under this one. */
  duplicates?: { id: number; title: string | null }[];
};

export type LogStage = {
  seq: number;
  place: string;
  modern: string | null;
  date: string | null;
  certainty?: string | null;
  /** `narration.text` is null where the read only says that a narration is online. */
  online: { narration: { text: string | null } | null; quotation: LogQuotation | null; plate: LogPlate | null };
  ready: LogReady[];
  tasks: LogTask[];
  placements: LogPlacement[];
  ideas: LogIdea[];
};

export type VoyageLog = {
  slug: string;
  title: string;
  start: string | null;
  end: string | null;
  witness: string | null;
  /** Ideas for the voyage as a whole, bound to no stage. */
  ideas: LogIdea[];
  /** Drafts bound to no stage. */
  ready?: LogReady[];
  stages: LogStage[];
  /** What the read could not give, said to the editor in plain words. */
  notices?: string[];
};

export type VoyageEntry = { slug: string; title: string };

/** The three filters of a voyage page, by their ?show= value. */
export type LogShow = "everything" | "needs-you" | "under-way";

/** A placement still on its way: it is in the layout and readers cannot see it. */
export const placementActive = (p: LogPlacement) => p.state !== "online" && p.state !== "withdrawn" && p.state !== "slot_filled";

/** A placement that stands still until the editor decides: sent back to the Desk, or its task closed. */
export const placementStalled = (p: LogPlacement) => placementActive(p) && (p.detail === "needs_desk" || p.detail === "task_closed");

/** Something here waits for the editor: an idea in the margin, a draft that needs a decision, a placement that stalled. */
export const stageNeedsYou = (s: LogStage) => s.ideas.length > 0 || s.ready.some((r) => r.waits === "you") || s.placements.some(placementStalled);

/** Something here is being worked: an open task, or a placed fragment being made real. */
export const stageUnderWay = (s: LogStage) => s.tasks.length > 0 || s.placements.some(placementActive);

/** Anything at all beyond what is online. */
export const stageHasNews = (s: LogStage) => s.ready.length > 0 || stageNeedsYou(s) || stageUnderWay(s);

export function stageShown(s: LogStage, show: LogShow): boolean {
  return show === "needs-you" ? stageNeedsYou(s) : show === "under-way" ? stageUnderWay(s) : stageHasNews(s);
}

/** The ledger line under the title. Every figure is counted from the stages, none is supplied. */
export function voyageLedger(log: VoyageLog) {
  const all = log.stages;
  return {
    online: all.filter((s) => s.online.narration).length,
    quoted: all.filter((s) => s.online.quotation).length,
    placed: all.reduce((n, s) => n + s.placements.filter(placementActive).length, 0),
    underWay: all.reduce((n, s) => n + s.tasks.length, 0),
    ideas: log.ideas.length + all.reduce((n, s) => n + s.ideas.length, 0),
  };
}

/** Figures for the filter row: only the one that is a request. */
export function voyageCounts(log: VoyageLog): Record<string, number> {
  const waiting = (ready: LogReady[]) => ready.filter((r) => r.waits === "you").length;
  return { "needs-you": log.ideas.length + waiting(log.ready ?? [])
    + log.stages.reduce((n, s) => n + s.ideas.length + waiting(s.ready) + s.placements.filter(placementStalled).length, 0) };
}

export type LogRow = { kind: "stage"; stage: LogStage } | { kind: "fold"; stages: LogStage[]; range: string; places: string; reason: string };

const FOLD_REASON: Record<LogShow, string> = {
  everything: "online, nothing new",
  "needs-you": "nothing waiting for you",
  "under-way": "nothing under way",
};

/** "4" and "San Juan de Ulua"; "1 – 2" and "Cuba, Cozumel"; "7 – 10" and "Villa Rica to Iztapalapan". */
export function foldLabel(stages: LogStage[]): { range: string; places: string } {
  const first = stages[0], last = stages[stages.length - 1];
  if (stages.length === 1) return { range: String(first.seq), places: first.place };
  return { range: `${first.seq} – ${last.seq}`, places: stages.length === 2 ? `${first.place}, ${last.place}` : `${first.place} to ${last.place}` };
}

/** A valid filter for a voyage page; anything else is the whole log. */
export function logShow(show: string | null | undefined): LogShow {
  return show === "needs-you" || show === "under-way" ? show : "everything";
}

/** The log, top to bottom: the stages the filter shows, and each run of the others folded into one line. */
export function logRows(log: VoyageLog, show: LogShow): LogRow[] {
  const rows: LogRow[] = [];
  let run: LogStage[] = [];
  const close = () => {
    if (run.length) rows.push({ kind: "fold", stages: run, ...foldLabel(run), reason: FOLD_REASON[show] });
    run = [];
  };
  for (const stage of log.stages) {
    if (stageShown(stage, show)) { close(); rows.push({ kind: "stage", stage }); }
    else run.push(stage);
  }
  close();
  return rows;
}

const FIELD_NAME: Record<StageField, string> = { narration: "narration", quotation: "quotation", plate: "plate" };

/**
 * The empty fields of a stage, said out loud. A field is empty when nothing is
 * online for it; the sentence also says whether anything is on its way, so a
 * gap nobody is working on reads differently from one that is covered.
 */
export function stageGaps(s: LogStage): string | null {
  const empty = (["narration", "quotation", "plate"] as StageField[]).filter((f) => !s.online[f]);
  const covered = (f: StageField) => s.tasks.some((t) => t.field === f) || s.ready.some((r) => r.field === f)
    || s.placements.some((p) => p.field === f && placementActive(p)) || s.ideas.some((i) => i.field === f);
  const open = empty.filter((f) => !covered(f));
  if (!open.length) return null;
  if (open.length === 1) return `No ${FIELD_NAME[open[0]]} yet, and no task open for one.`;
  const names = open.map((f) => FIELD_NAME[f]);
  return `No ${names.slice(0, -1).join(", no ")} and no ${names[names.length - 1]} yet, and no task open for ${open.length === 2 ? "either" : "any of them"}.`;
}

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
/** "17 Dec". A date that cannot be read is printed as it came. */
export function logDay(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  return Number.isNaN(t) ? iso : DAY.format(t);
}

/** The steps left before a placed fragment is online: the backend's own lines, or the same read from the state it gave. */
export function placementSteps(p: LogPlacement): PlacementStep[] {
  if (p.steps?.length) return p.steps;
  const order: PlacementState[] = ["placed", "task_open", "delivered", "accepted", "online"];
  const at = order.indexOf(p.state);
  if (p.route === "commission") {
    return [
      { mark: "done", text: `placed by ${p.placedBy} · ${logDay(p.placedAt)}` },
      { mark: at >= 2 ? "done" : "now", text: at >= 1 ? "draft commissioned · the newsroom is writing it" : "commission · waiting for the dispatcher" },
      { mark: at >= 3 ? "done" : at === 2 ? "now" : "todo", text: "draft ready · waiting for you" },
      { mark: at >= 4 ? "done" : at === 3 ? "now" : "todo", text: "online, only after your decision" },
    ];
  }
  const kind = p.task?.kind ?? (p.field === "plate" ? "find_image" : "find_source");
  const working = p.state === "placed" ? "task not opened yet"
    : p.state === "task_open" ? (p.task?.holder ? `${p.task.holder} is on it` : "open, no agent yet")
    : "delivered";
  const check = p.field === "plate" ? "six plate fields checked" : p.field === "quotation" ? "quotation checked against its source" : "text checked by the crew";
  const mark = (done: boolean, now: boolean): PlacementStep["mark"] => (done ? "done" : now ? "now" : "todo");
  return [
    { mark: "done", text: `placed by ${p.placedBy} · ${logDay(p.placedAt)}` },
    { mark: mark(at >= 2, at < 2), text: `${kind}${p.task?.id ? ` #${p.task.id}` : ""} · ${working}` },
    { mark: mark(at >= 3, at === 2), text: check },
    { mark: mark(at >= 4, at === 3), text: "online, automatic publisher" },
  ];
}

/** What a placement that left the layout says instead of its steps. */
export function placementEnded(p: LogPlacement): string | null {
  if (p.state === "withdrawn") return `Withdrawn. Placed by ${p.placedBy} on ${logDay(p.placedAt)}, then taken back${p.withdrawnReason ? `: ${p.withdrawnReason}` : "."}`;
  if (p.state === "slot_filled") return `The ${FIELD_NAME[p.field]} of this stage was filled by something else. Nothing was replaced.`;
  return null;
}

/** Why a placement stands still, in plain words. */
export function placementDetail(p: LogPlacement): string | null {
  if (!placementActive(p)) return null;
  if (p.detail === "needs_desk") return "The dispatcher sent this back to the Desk. It waits for your decision.";
  if (p.detail === "task_closed") return "Its task was closed with nothing delivered. It waits for your decision.";
  if (p.detail === "waiting_for_dispatcher") return "Waiting for the idea dispatcher's next run.";
  return null;
}

/** "1519-02 – 1521-09", or whichever end is known. */
export function voyageDates(log: Pick<VoyageLog, "start" | "end">): string {
  return [log.start, log.end].filter(Boolean).join(" – ");
}

/* -- placing: what the editor's buttons do to the log -------------------------
 *
 * The rules as docs/DESK_PLACEMENTS.md states them, worked out on a log in
 * hand. The voyage pages do not use them: there the backend decides and the
 * page reads its answer (lib/deskVoyageWrite). They serve the specimen page,
 * which has no backend, so that it behaves as the real page does.
 */

const mapStage = (log: VoyageLog, seq: number, change: (s: LogStage) => LogStage): VoyageLog =>
  ({ ...log, stages: log.stages.map((s) => (s.seq === seq ? change(s) : s)) });

/** Whether a field of the stage is already taken: something is online for it, or a fragment is placed in it. */
export function slotFilled(s: LogStage, field: StageField): boolean {
  return Boolean(s.online[field]) || s.placements.some((p) => p.field === field && placementActive(p));
}

/** Whether an idea may be offered a place: the backend's word where it gave one, else an idea that names its field. */
export const ideaPlaceable = (idea: LogIdea) => !idea.withdrawn && (idea.placeable ?? Boolean(idea.field));

/** What placing an idea starts. A plate or a quotation opens a task; anything else is a commissioned draft. */
export const placeRoute = (field: StageField | null, mode: "fill" | "replace" = "fill"): "task" | "commission" =>
  mode === "fill" && (field === "plate" || field === "quotation") ? "task" : "commission";

export type PlaceOutcome = "placed" | "slot_filled" | "missing";

/**
 * "Place it here". The idea leaves the margin and takes its slot in the stage,
 * with its task open as the first step. If the slot is taken nothing moves:
 * a replacement is not a gap fill and is a different decision.
 */
export function placeIdea(log: VoyageLog, seq: number, ideaId: number, by: string, at: string): { log: VoyageLog; outcome: PlaceOutcome } {
  const stage = log.stages.find((s) => s.seq === seq);
  const idea = stage?.ideas.find((i) => i.id === ideaId);
  if (!stage || !idea || !ideaPlaceable(idea)) return { log, outcome: "missing" };
  const field = idea.field ?? "narration";
  const route = placeRoute(field);
  if (route === "task" && slotFilled(stage, field)) return { log, outcome: "slot_filled" };
  const placement: LogPlacement = {
    ideaId, field, summary: idea.proposal, state: route === "task" ? "task_open" : "placed", placedBy: by, placedAt: at, route, mode: "fill",
    task: route === "task" ? { id: null, kind: field === "plate" ? "find_image" : "find_source", holder: null } : null,
  };
  return {
    outcome: "placed",
    log: mapStage(log, seq, (s) => ({ ...s, ideas: s.ideas.filter((i) => i.id !== ideaId), placements: [...s.placements, placement] })),
  };
}

/** "Replace it". The idea becomes a commission that waits for the editor; it never goes online on its own. */
export function replaceWithIdea(log: VoyageLog, seq: number, ideaId: number, by: string, at: string): VoyageLog {
  return mapStage(log, seq, (s) => {
    const idea = s.ideas.find((i) => i.id === ideaId);
    if (!idea?.field) return s;
    const placement: LogPlacement = { ideaId, field: idea.field, summary: idea.proposal, state: "placed", placedBy: by, placedAt: at, route: "commission", mode: "replace" };
    return { ...s, ideas: s.ideas.filter((i) => i.id !== ideaId), placements: [...s.placements, placement] };
  });
}

/** "Withdraw placement". The fragment leaves its slot for good: the idea does not return to the margin. */
export function withdrawPlaced(log: VoyageLog, seq: number, ideaId: number, reason: string): VoyageLog {
  return mapStage(log, seq, (s) => ({ ...s, placements: s.placements.map((p) =>
    (p.ideaId === ideaId && placementActive(p) ? { ...p, state: "withdrawn" as const, withdrawnReason: reason, steps: undefined } : p)) }));
}
