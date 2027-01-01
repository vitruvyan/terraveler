/* The desk's home page, as data. Everything the page says is derived here from
   records, so the sentence at the top cannot disagree with the queue under it.
   A projection that could not be read is `null`, never an empty list: an
   unread queue is unknown, not healthy. */

export type DecisionKind = "appeal" | "verdict" | "draft" | "blocked" | "brief" | "delivery" | "returned" | "source" | "claim" | "offer" | "map";

export type DeskDecision = {
  kind: DecisionKind;
  /** Stable key for the row: the kind and the record's own id. */
  id: string;
  title: string;
  /** What is being decided, in a sentence. Derived from the record, never the record itself. */
  question: string;
  /** The machine's line: identifiers, who, what state. */
  record: string;
  waiting_since: string;
  href: string;
  action: string;
};

export type WorkStage = "research" | "draft" | "review";
export type DeskWork = { id: number; title: string; stage: WorkStage; next_step: string; running: number; href: string };

export type DeskCrewMember = {
  key: string; name: string; role: string; model: string; version: number; enabled: boolean;
  /** Tasks holding a running lease. A lease is a record, not a health check. */
  running: number;
  /** `null` is a finding: no result on record. `undefined` is unread: the results could not be read. */
  last?: { at: string; what: string } | null;
};

/** A worker's heartbeat: when it last looked at the queue. An observation, not proof that a task is moving. */
export type DeskWorker = { worker_id: string; roles: string[]; last_seen_at: string; code_sha: string | null };

export type DeskHomeData = {
  checked_at: string;
  decisions: DeskDecision[] | null;
  works: DeskWork[] | null;
  /** Counts the works list does not carry: ideas not yet a project, voyages in the atlas. */
  proposed: number | null;
  published: number | null;
  crew: DeskCrewMember[] | null;
  gateway: { status: "ready" | "not-configured" | "unavailable"; models: number };
  /** `null` is unread; an empty list is a finding: no worker has ever reported. */
  workers: DeskWorker[] | null;
  execution_configured: boolean;
  errors: string[];
};

export const DECISION_LABEL: Record<DecisionKind, string> = {
  appeal: "Appeal", verdict: "Verdict", draft: "Draft", blocked: "Blocked", brief: "No brief", delivery: "Delivery", returned: "Returned twice", source: "Source", claim: "Overdue claim", offer: "No taker", map: "Map",
};

/** Kinds that are a work standing at the editor's stage. A source proposal or a single task of the queue is a decision, not a work. */
const WORK_KINDS: DecisionKind[] = ["appeal", "verdict", "draft", "blocked", "brief"];

/** An appeal is the one alarm (Carta §5); after it, whoever has waited longest. */
export function orderDecisions(list: DeskDecision[]): DeskDecision[] {
  return [...list].sort((a, b) =>
    Number(b.kind === "appeal") - Number(a.kind === "appeal")
    /* A record with no date cannot claim to have waited longest: it goes after the dated ones. */
    || Number(!a.waiting_since) - Number(!b.waiting_since) || a.waiting_since.localeCompare(b.waiting_since));
}

/** How long a record has waited, in the coarsest unit that is still true. */
export function waited(since: string, now: string): string {
  const ms = Date.parse(now) - Date.parse(since);
  if (!Number.isFinite(ms) || ms < 0) return "time unknown";
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 1) return "under an hour";
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"}`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"}`;
}

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
const count = (n: number) => WORDS[n] ?? String(n);

/** The two sentences the page opens with: what waits for the editor, then what moves without them. */
export function briefing(data: DeskHomeData): { headline: string; detail: string } {
  const n = data.decisions?.length;
  const headline = n === undefined ? "The decision queue could not be read."
    : n === 0 ? "Nothing waits for you."
    : `${count(n)} ${n === 1 ? "decision waits" : "decisions wait"} for you.`;
  const parts: string[] = [];
  if (n === undefined) parts.push("This is not an empty queue.");
  if (data.works === null) parts.push("Work in progress could not be read.");
  else {
    const w = data.works.length;
    parts.push(w === 0 ? "No work is in progress." : `${count(w)} ${w === 1 ? "work is" : "works are"} moving on ${w === 1 ? "its" : "their"} own.`);
    const running = data.works.reduce((sum, work) => sum + work.running, 0);
    parts.push(running === 0 ? "No task is recorded as running." : `${count(running)} ${running === 1 ? "task is" : "tasks are"} recorded as running.`);
  }
  return { headline, detail: parts.join(" ") };
}

export type StageCell = { key: "proposed" | WorkStage | "yours" | "published"; label: string; value: number | null };

/** The pipeline as six counts. `null` is a count that could not be read. */
export function stageCells(data: DeskHomeData): StageCell[] {
  const at = (stage: WorkStage) => data.works === null ? null : data.works.filter(w => w.stage === stage).length;
  return [
    { key: "proposed", label: "Proposed", value: data.proposed },
    { key: "research", label: "Research", value: at("research") },
    { key: "draft", label: "Draft", value: at("draft") },
    { key: "review", label: "Crew review", value: at("review") },
    { key: "yours", label: "With you", value: data.decisions === null ? null : data.decisions.filter(d => WORK_KINDS.includes(d.kind)).length },
    { key: "published", label: "Published", value: data.published },
  ];
}

/** A worker reports at most once a minute; five minutes of silence is treated as not seen. */
export const HEARTBEAT_FRESH_MS = 5 * 60_000;

/** The worker line: how many reported lately, and which did not. */
export function workerLine(workers: DeskWorker[] | null, now: string): string {
  if (workers === null) return "worker heartbeat could not be read";
  if (workers.length === 0) return "no worker has reported a heartbeat";
  const silent = workers.filter(w => !(Date.parse(now) - Date.parse(w.last_seen_at) <= HEARTBEAT_FRESH_MS));
  const seen = workers.length - silent.length;
  const head = `${seen} of ${workers.length} ${workers.length === 1 ? "worker" : "workers"} seen in the last 5 minutes`;
  return silent.length ? `${head}; silent: ${silent.map(w => `${w.worker_id} (${waited(w.last_seen_at, now)})`).join(", ")}` : head;
}

export type CrewState = "working" | "ready" | "paused";
export function crewState(member: DeskCrewMember): CrewState {
  return !member.enabled ? "paused" : member.running > 0 ? "working" : "ready";
}

/** The cover: the count as a figure, and the rest of the sentence set beside it.
    Read together they say what `briefing` says in words; a queue that could not
    be read has no figure, and an empty one is a zero said out loud. */
export function coverCount(data: DeskHomeData): { figure: string; line: string; quiet: boolean } {
  const n = data.decisions?.length;
  if (n === undefined) return { figure: "–", line: "The decision queue could not be read.", quiet: true };
  if (n === 0) return { figure: "0", line: "Nothing waits for you.", quiet: true };
  return { figure: String(n), line: `${n === 1 ? "decision waits" : "decisions wait"} for you`, quiet: false };
}

/** Where the editor starts: the head of the ordered queue, named for why it is first. */
export function coverStart(ordered: DeskDecision[], now: string): { href: string; label: string; waited: string } | null {
  const first = ordered[0];
  if (!first) return null;
  const oldest = ordered.find(d => d.kind !== "appeal" && d.waiting_since) ?? ordered.find(d => d.waiting_since);
  return {
    href: first.href,
    label: first.kind === "appeal" ? "Start with the appeal" : first.waiting_since ? "Start with the oldest" : "Start with the first",
    waited: oldest ? `The oldest has waited ${waited(oldest.waiting_since, now)}.` : "",
  };
}
