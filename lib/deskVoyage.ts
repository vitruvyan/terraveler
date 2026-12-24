/* The voyage as a ship's log: what the Desk reads, and what it says about it.
 *
 * A voyage page lists the stages down a column and, under each, its content in
 * layers by the state it is really in: online, ready, under way, an idea in
 * the margin. The types here are the shape the page needs from the backend's
 * voyage read (GET /api/desk/voyages/[slug]); until that exists the page is
 * fed by lib/deskVoyageFixture behind DESK_VOYAGE_VIEW.
 *
 * One rule the types enforce: a placement's state is given, never worked out.
 * Nothing here reads submissions.status, and "approved" is not a state.
 *
 * Pure: no React, no fetch. test/desk-voyage.test.ts holds it.
 */

export type StageField = "narration" | "quotation" | "plate";

/** Where a placed fragment stands. The backend's words, in the backend's order. */
export type PlacementState = "placed" | "task_open" | "delivered" | "accepted" | "online" | "withdrawn" | "slot_filled";

/** A plate carries six fields or it is not shown as online. */
export type LogPlate = { url: string | null; caption: string; credit: string; license: string; source: string; date: string };

export type LogQuotation = { text: string; citation: string };

/** A complete draft, waiting for the editor or for the veto window to close. */
export type LogReady = { id: number; field: StageField; summary: string; waits: "you" | "veto"; vetoEnds?: string | null };

/** An open task, or a draft being written. `holder` is the agent holding it, or null while nobody does. */
export type LogTask = { id: number; kind: string; field: StageField; summary: string; holder: string | null };

/** A fragment the editor placed in this stage. It is part of the layout and not yet (or no longer) public. */
export type LogPlacement = {
  ideaId: number;
  field: StageField;
  summary: string;
  state: PlacementState;
  placedBy: string;
  placedAt: string;
  task?: { id: number | null; kind: string; holder: string | null } | null;
  plate?: LogPlate | null;
};

/** A proposal nobody has ruled on: a pencil note in the margin. */
export type LogIdea = { id: number; field: StageField | null; by: string | null; at: string | null; proposal: string; note?: string | null };

export type LogStage = {
  seq: number;
  place: string;
  modern: string | null;
  date: string | null;
  certainty: string;
  online: { narration: string | null; quotation: LogQuotation | null; plate: LogPlate | null };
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
  stages: LogStage[];
};

export type VoyageEntry = { slug: string; title: string };

/** The three filters of a voyage page, by their ?show= value. */
export type LogShow = "everything" | "needs-you" | "under-way";

/** A placement still on its way: it is in the layout and readers cannot see it. */
export const placementActive = (p: LogPlacement) => p.state !== "online" && p.state !== "withdrawn" && p.state !== "slot_filled";

/** Something here waits for the editor: an idea to rule on, or a draft that needs a decision. */
export const stageNeedsYou = (s: LogStage) => s.ideas.length > 0 || s.ready.some((r) => r.waits === "you");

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
  return { "needs-you": log.ideas.length + log.stages.reduce((n, s) => n + s.ideas.length + s.ready.filter((r) => r.waits === "you").length, 0) };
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

export type PlacementStep = { mark: "done" | "now" | "todo"; text: string };

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
/** "17 Dec". A date that cannot be read is printed as it came. */
export function logDay(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  return Number.isNaN(t) ? iso : DAY.format(t);
}

/** The steps left before a placed fragment is online, from the state the backend gave. */
export function placementSteps(p: LogPlacement): PlacementStep[] {
  const order: PlacementState[] = ["placed", "task_open", "delivered", "accepted", "online"];
  const at = order.indexOf(p.state);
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
  if (p.state === "withdrawn") return `Withdrawn. Placed by ${p.placedBy} on ${logDay(p.placedAt)}, then taken back.`;
  if (p.state === "slot_filled") return `This stage already has a ${FIELD_NAME[p.field]}. Nothing was replaced.`;
  return null;
}

/** "1519-02 – 1521-09", or whichever end is known. */
export function voyageDates(log: Pick<VoyageLog, "start" | "end">): string {
  return [log.start, log.end].filter(Boolean).join(" – ");
}

/* -- placing: what the editor's two buttons do to the log --------------------
 *
 * These are the rules the page shows, written once so the fixture and, later,
 * the backend's answer are read the same way. The backend's "place" verdict
 * returns the placement and its first step, or says the slot is filled; here
 * the same outcome is worked out from the log in hand.
 */

const mapStage = (log: VoyageLog, seq: number, change: (s: LogStage) => LogStage): VoyageLog =>
  ({ ...log, stages: log.stages.map((s) => (s.seq === seq ? change(s) : s)) });

/** Whether a field of the stage is already taken: something is online for it, or a fragment is placed in it. */
export function slotFilled(s: LogStage, field: StageField): boolean {
  return Boolean(s.online[field]) || s.placements.some((p) => p.field === field && placementActive(p));
}

export type PlaceOutcome = "placed" | "slot_filled" | "missing";

/**
 * "Place it here". The idea leaves the margin and takes its slot in the stage,
 * with its task open as the first step. If the slot is taken nothing moves:
 * a replacement is not a gap fill and is a different decision. An idea that
 * names no field cannot be placed from here.
 */
export function placeIdea(log: VoyageLog, seq: number, ideaId: number, by: string, at: string): { log: VoyageLog; outcome: PlaceOutcome } {
  const stage = log.stages.find((s) => s.seq === seq);
  const idea = stage?.ideas.find((i) => i.id === ideaId);
  if (!stage || !idea || !idea.field) return { log, outcome: "missing" };
  const field = idea.field;
  if (slotFilled(stage, field)) return { log, outcome: "slot_filled" };
  const placement: LogPlacement = {
    ideaId, field, summary: idea.proposal, state: "task_open", placedBy: by, placedAt: at,
    task: { id: null, kind: field === "plate" ? "find_image" : "find_source", holder: null },
  };
  return {
    outcome: "placed",
    log: mapStage(log, seq, (s) => ({ ...s, ideas: s.ideas.filter((i) => i.id !== ideaId), placements: [...s.placements, placement] })),
  };
}

/** "Replace it". The idea becomes a draft waiting for a decision; it never publishes on its own. */
export function replaceWithIdea(log: VoyageLog, seq: number, ideaId: number): VoyageLog {
  return mapStage(log, seq, (s) => {
    const idea = s.ideas.find((i) => i.id === ideaId);
    if (!idea?.field) return s;
    const draft: LogReady = { id: ideaId, field: idea.field, waits: "you", summary: `A replacement for what is here now, from idea #${ideaId}: ${idea.proposal}` };
    return { ...s, ideas: s.ideas.filter((i) => i.id !== ideaId), ready: [...s.ready, draft] };
  });
}

/** "Not for this stage". The note leaves this margin; nothing else changes. */
export function setIdeaAside(log: VoyageLog, seq: number, ideaId: number): VoyageLog {
  return mapStage(log, seq, (s) => ({ ...s, ideas: s.ideas.filter((i) => i.id !== ideaId) }));
}
