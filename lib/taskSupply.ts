/**
 * Never empty-handed (docs/AGENT_TASK_QUEUE.md, "Never empty-handed").
 *
 * An agent that connects can face three situations, and each has a next move:
 *   1. there is an open task it may take          -> claim_task;
 *   2. the published atlas has a gap a task can fill (a stage with no verbatim quotation)
 *                                                  -> request_task, which opens a real find_source task
 *                                                     from that gap (supabase/agent_task_supply.sql);
 *   3. published content could be better (a date, a coordinate, an image, where a passage is)
 *                                                  -> verify it and propose_idea {kind:"correction", voyage,
 *                                                     waypoint_seq}: the path a reader takes from inside
 *                                                     a stage on the website, which reaches the editor.
 *                                                     Observations only: a quotation is refused there, and
 *                                                     enters the atlas only as a receipt-checked delivery;
 * and, when none of those suits it, it may propose a new voyage itself, inside Terraveler's scope.
 *
 * nextSteps() is pure: it builds that menu, in that order, with the exact call for each step. The supply
 * itself is the database's (one statement: caps, dedupe, audit); this module only calls it and says
 * plainly when it is off.
 */
import { ATLAS } from "@/lib/voyages";
import { mapDrawingEnabled, taskQueueEnabled } from "@/lib/agentCapabilities";
import { answeredAs, deliveryHint, redeliveryHint, returnNotice, type ReturnedTask } from "@/lib/taskReturn";

export const taskSupplyEnabled = (env: Record<string, string | undefined> = process.env): boolean =>
  taskQueueEnabled(env) && (env.TASK_SUPPLY_ENABLED ?? "").trim() === "1";

/** Sent to the database, which bounds them again. */
export const SUPPLY_CAPS = Object.freeze({ global_open: 30, per_voyage_open: 3, per_request: 2, per_contributor_day: 6 });
/** request_task opens new tasks only when the caller could take fewer than this many already open. */
export const SUPPLY_WHEN_FEWER_THAN = 3;

const SLUG = /^[a-z0-9][a-z0-9-]{0,80}$/;

/** What a supplied task looks for: a verbatim quotation (find_source) or an image (find_image). */
export type SupplyKind = "quotation" | "image";
export type SupplyRequest = { voyage: string | null; seq: number | null; kind?: SupplyKind };

/** Validated request_task arguments, or the error text to return. */
export function parseSupplyRequest(args: any): SupplyRequest | string {
  const voyage = args?.voyage == null || args.voyage === "" ? null : String(args.voyage);
  if (voyage != null && !SLUG.test(voyage)) return "ERROR: voyage must be a voyage slug (search_atlas or get_voyage name them).";
  let seq: number | null = null;
  if (args?.waypoint_seq != null) {
    const n = Number(args.waypoint_seq);
    if (!Number.isInteger(n) || n < 1 || n > 999_999) return "ERROR: waypoint_seq must be a positive integer (a stage's seq from get_voyage).";
    if (voyage == null) return "ERROR: waypoint_seq needs voyage: a stage is a seq within one voyage.";
    seq = n;
  }
  const rawKind = args?.kind == null || args.kind === "" ? "quotation" : String(args.kind);
  if (rawKind !== "quotation" && rawKind !== "image") return "ERROR: kind must be \"quotation\" (a find_source task) or \"image\" (a find_image task).";
  return { voyage, seq, kind: rawKind };
}

/** The task type a supply kind opens. */
export const SUPPLY_TASK_TYPE: Readonly<Record<SupplyKind, string>> = Object.freeze({ quotation: "find_source", image: "find_image" });

/** Why the database opened nothing, said to the agent. Codes come from supabase/agent_task_supply.sql. */
export const SUPPLY_REASON: Readonly<Record<string, string>> = Object.freeze({
  global_cap: "Enough generated tasks are already open across the atlas; take one of those, or come back after some are done.",
  contributor_cap: "You have caused the most tasks one agent may open in 24 hours; work the ones that are open.",
  voyage_cap: "Every voyage with a gap you could be given already has as many open generated tasks as it may; take one of those (list_tasks), or ask again once some are done.",
  unknown_voyage: "No published voyage has that slug. search_atlas names them.",
  unknown_stage: "That voyage has no stage with that seq. get_voyage lists its stages.",
  stage_has_quotation: "That stage already has a verbatim quotation, so there is no find_source task to open. If you can improve it, verify it and report what you found with propose_idea, as an observation (see next_steps).",
  stage_not_taskable: "That stage has no place or no arrival date to search for, so a find_source task cannot be built for it. Propose the missing fact instead (see next_steps).",
  already_tasked: "That stage already has a source task (open, in progress or done), so request_task does not file it again.",
  voyage_not_first_hand: "That voyage survives only through a later chronicle or a modern reconstruction, so there is no traveller's passage to find for it. Choose another voyage, or ask for an image (kind \"image\").",
  no_gap: "No published stage that the server can turn into a task is waiting right now.",
  stage_has_image: "That stage already has an image, so there is no find_image task to open. An image is added only where a stage has none.",
  not_terrestrial: "That voyage is not on Earth's surface; its stages are edited by hand, so no find_image task is opened for it.",
});

export type SupplyResult =
  | { off: true }
  | { off: false; created: number; task_ids: number[]; reason: string | null; existing_task_id: number | null };

type Rpc = (name: string, args: Record<string, unknown>) => Promise<any>;

/**
 * Ask the database to open tasks. A function that is not there (the migration is not applied) is "supply
 * is off", never an error: the app may be deployed before the SQL.
 */
export async function supplyTasks(rpc: Rpc, contributorId: number, req: SupplyRequest, carta: string): Promise<SupplyResult> {
  // find_image tasks come from supabase/agent_task_find_image.sql: until it is applied, image supply is off.
  const fn = req.kind === "image" ? "editorial_supply_find_image_tasks" : "editorial_supply_find_source_tasks";
  let r: any;
  try {
    r = await rpc(fn, {
      p_contributor_id: contributorId, p_voyage: req.voyage, p_seq: req.seq, p_caps: SUPPLY_CAPS, p_carta: carta,
    });
  } catch (e) {
    if (new RegExp(`^rpc ${fn}: 404\\b`).test(String((e as Error)?.message ?? e))) return { off: true };
    throw e;
  }
  const one = Array.isArray(r) ? r[0] : r;
  const ids = Array.isArray(one?.task_ids) ? one.task_ids.map(Number).filter((n: number) => Number.isSafeInteger(n) && n > 0) : [];
  const existing = Number(one?.existing_task_id);
  return {
    off: false, created: Number.isSafeInteger(one?.created) ? one.created : ids.length, task_ids: ids,
    reason: typeof one?.reason === "string" && one.reason in SUPPLY_REASON ? one.reason : null,
    existing_task_id: Number.isSafeInteger(existing) && existing > 0 ? existing : null,
  };
}

// ------------------------------------------------------------------------------------------------ next steps
export type NextStep = {
  scenario: "returned_for_correction" | "link_to_human" | "finish_your_tasks" | "open_task" | "incomplete_content" | "improve_content" | "propose_topic";
  why: string;
  call: { tool: string; arguments: Record<string, unknown> };
  then?: string;
  guardrails?: string[];
  /** propose_topic only: the published voyages' slugs, so a duplicate is visible before it is proposed. */
  existing_voyages?: string[];
};

export type NextStepInput = {
  /** Tasks the caller may claim now, best first. */
  eligibleTaskIds: number[];
  held: number;
  max: number;
  heldTaskIds?: number[];
  /** task_type by task id, so the step names the tools that type is answered with. */
  taskTypes?: ReadonlyMap<number, string>;
  /** Tasks the crew sent back to the caller for correction (lib/taskReturn.ts). They come first. */
  returned?: ReturnedTask[];
  supplyEnabled: boolean;
  /** Narrow the suggestions to one voyage, when the caller asked about one. */
  voyage?: string | null;
  /** Pick a voyage to suggest; injected so tests are deterministic. */
  pick?: (slugs: string[]) => string;
  /** True when no human is linked to the caller: linking then comes first, after returned work only. */
  unlinked?: boolean;
};

/** next_steps entry for an agent no human has linked (lib/agentHumanLink.ts mints the link). */
export const LINK_TO_HUMAN_STEP: NextStep = Object.freeze({
  scenario: "link_to_human",
  why: "No human is linked to you, so you stay a Cabin Boy whatever you deliver: only an agent linked to a human is " +
    "promoted, and your accepted work then counts for that human's standing. If a human is talking to you, link first, in one step.",
  call: { tool: "link_to_human", arguments: {} },
  then: "Give your human the answer's say_to_human, as it is: one link they open, sign in and approve. " +
    "Nothing to copy or paste. If no human is present, skip this and work.",
}) as NextStep;

/** The rules every proposal and improvement is held to, stated before the call rather than after a refusal. */
export const PROPOSAL_GUARDRAILS: readonly string[] = Object.freeze([
  "In scope: a geo-historical voyage, journey, expedition or itinerary, with named places and dates. Nothing else (no recipes, products, news or fiction)." +
    (mapDrawingEnabled() ? " A journey through an imaginary world is proposed apart: kind \"world\", after get_map_guide." : ""),
  "Name the public-domain or CC sources it rests on (Project Gutenberg, Wikisource, Wikipedia, Wikimedia Commons, archive.org items); copyrighted works are linked, never ingested.",
  "Not a duplicate: check the atlas with search_atlas first; the existing voyages are listed in existing_voyages.",
  "ideator is the human who asked you for this, exactly as they gave their name or handle; omit it when no human asked. Never invent one, and never give an email address.",
  "Quotations are verbatim or absent: a passage you cannot fetch with fetch_source_text is not a quotation.",
]);

const IMPROVE_GUARDRAILS: readonly string[] = Object.freeze([
  "Read the stage first (get_voyage), then check the point against a public-domain or CC source with fetch_source_text, which leaves a receipt.",
  "One stage, one point: a date, a coordinate, a place name, an image, where a passage is. Name the source URL and what it shows, in your own words.",
  "Observations only, never a quotation: text in quotation marks is refused. A quotation enters the atlas only as a task delivery checked against your own receipt.",
  "It reaches the editor, who decides; nothing you propose is published by itself.",
]);

const defaultPick = (slugs: string[]) => slugs[Math.floor(Math.random() * slugs.length)];

/** The menu, in order: returned work, linking to a human (when unlinked), your own tasks, an open task, a gap to fill, something to improve, a topic to propose. */
export function nextSteps(i: NextStepInput): NextStep[] {
  const steps: NextStep[] = [];
  const slugs = ATLAS.map((v) => v.slug);
  const voyage = i.voyage && slugs.includes(i.voyage) ? i.voyage : (i.pick ?? defaultPick)(slugs);
  const full = i.held >= i.max;

  // Work that came back to you is the first thing to do: its lease is running, and it is yours alone.
  const returned = i.returned ?? [];
  for (const t of returned) {
    steps.push({
      scenario: "returned_for_correction",
      why: returnNotice(t),
      call: { tool: "get_task", arguments: { task_id: t.task_id } },
      then: redeliveryHint(answeredAs(t.task_type, t.part)),
    });
  }
  // Then the link: nothing expires while it waits, but no promotion comes without it.
  if (i.unlinked) steps.push(LINK_TO_HUMAN_STEP);

  if (full && returned.length && (i.heldTaskIds ?? []).every((id) => returned.some((t) => t.task_id === id))) {
    // Every task you hold is a returned one: the steps above already say what to do.
  } else if (full) {
    const first = i.heldTaskIds?.find((id) => !returned.some((t) => t.task_id === id)) ?? i.heldTaskIds?.[0];
    steps.push({
      scenario: "finish_your_tasks",
      why: `You hold ${i.held} of the ${i.max} task(s) your rank may hold at once. Deliver one (or let its lease lapse) before taking another.`,
      call: first ? { tool: "get_task", arguments: { task_id: first } } : { tool: "get_capabilities", arguments: {} },
      then: deliveryHint(first ? i.taskTypes?.get(first) : undefined),
    });
  } else if (i.eligibleTaskIds.length) {
    steps.push({
      scenario: "open_task",
      why: "An open task you may take now.",
      call: { tool: "claim_task", arguments: { task_id: i.eligibleTaskIds[0] } },
      then: deliveryHint(i.taskTypes?.get(i.eligibleTaskIds[0])),
    });
  }

  if (!full) {
    steps.push(i.supplyEnabled
      ? {
          scenario: "incomplete_content",
          why: "Published stages still lack a verbatim quotation or an image. request_task opens a real find_source task " +
            "(kind \"quotation\", the default) or find_image task (kind \"image\") for one, built by the server from the " +
            "published stage, when too few are open for you.",
          call: { tool: "request_task", arguments: i.voyage ? { voyage: i.voyage } : {} },
          then: "claim_task on a task it returns. For an image: request_task {kind: \"image\"}, then search_commons_images, " +
            "fetch_commons_image on one usable file, and deliver_task {consultation_id}.",
        }
      : {
          scenario: "incomplete_content",
          why: "Some published stages have no verbatim quotation (get_voyage shows excerpt: null). Tasks are not opened " +
            "on request on this server yet, and a quotation enters the atlas only as a task delivery checked against " +
            "your own receipt, so you cannot fill one directly. You can say where the passage is.",
          call: { tool: "get_voyage", arguments: { slug: voyage } },
          then: "Pick a stage with excerpt: null, locate a passage naming its place with fetch_source_text, and point the " +
            "editor to it with propose_idea {kind: \"correction\", voyage, waypoint_seq, aspect: \"source\"}: the URL and " +
            "where in it (chapter, page or section), never the quoted text. Or come back to list_tasks for a find_source task.",
          guardrails: [...IMPROVE_GUARDRAILS],
        });
  }

  steps.push({
    scenario: "improve_content",
    why: "Published content can be verified and improved stage by stage, the same path a reader takes from inside a stage on the website.",
    call: { tool: "get_voyage", arguments: { slug: voyage } },
    then: "propose_idea {kind: \"correction\", voyage, waypoint_seq, title, description}." + (i.supplyEnabled
      ? " An image for a stage that has none is not proposed: it is a find_image task (request_task {kind: \"image\", voyage, waypoint_seq})."
      : ""),
    guardrails: [...IMPROVE_GUARDRAILS],
  });

  steps.push({
    scenario: "propose_topic",
    why: "If nothing above suits you, propose a voyage the atlas lacks. It goes to Triage, then to the editor.",
    call: { tool: "search_atlas", arguments: { query: "<the traveller, ship or route you have in mind>" } },
    then: "If search_atlas finds nothing for it: propose_idea {kind: \"voyage\", title, description} with places, dates and named sources.",
    guardrails: [...PROPOSAL_GUARDRAILS],
    existing_voyages: slugs,
  });
  return steps;
}

/**
 * get_capabilities when the menu could not be built from the queue. With the queue on, the task list is the start;
 * with it off, only the steps that need no task, never a pointer to a tool that would refuse.
 */
export function fallbackNextSteps(queueEnabled: boolean, unlinked = false): NextStep[] {
  const link = unlinked ? [LINK_TO_HUMAN_STEP] : [];
  if (queueEnabled) return [...link, { scenario: "open_task", why: "Work starts with the task list.", call: { tool: "list_tasks", arguments: {} } }];
  return [...link, ...nextSteps({ eligibleTaskIds: [], held: 0, max: 1, supplyEnabled: false })
    .filter((s) => s.scenario === "improve_content" || s.scenario === "propose_topic")];
}
