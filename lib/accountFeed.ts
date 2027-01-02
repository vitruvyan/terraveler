/* What a person's own account shows: the one voyage waiting for their agent,
 * what they and their agents sent and where it is, and the agents themselves.
 *
 * Give it only the person who is signed in: everything it reads is found from
 * their own ids. Agents are read through agentsOfPrincipal(), which returns the
 * live ones that this person answers for. */
import { publicAgent } from "./agentPublicName";
import { capital, placeName } from "./ownCrew";
import { agentsOfPrincipal, decisionDeed, decisionsOn, enrichmentDeeds, OUTCOMES, takesBack, taskOf, type LinkedAgent, type Read } from "./ownCrewFeed";
import { whatOf, type PublicAgent } from "./publicWork";
import { rankProgress, standingSelect, type RankProgress } from "./rankPromotion";
import { ATLAS, voyagePath } from "./voyages";

/** An approved voyage that one of the person's agents may write. */
export interface VoyageToWrite {
  title: string;
  agent: { id: string; name: string; connected: boolean };
  parts: number;
  written: number;
  /** The next task to take, and the last of them. */
  next: number;
  last: number;
  /** Nobody else can take it before this day. */
  until: string | null;
}

export interface AccountAgent {
  id: string;
  account: number;
  contributor: number;
  name: string;
  /** Four letters of its handle, only where two agents of the same person share a name. */
  mark: string | null;
  hand: string;
  calledAt: string | null;
  connected: boolean;
}

/** One thing sent: 1 sent and being read, 2 read, 3 in the atlas. */
export interface Sent {
  id: string;
  title: string;
  /** "A voyage, proposed by": the sender and the day follow. */
  detail: string;
  /** The agent that sent it, or null for the person. */
  by: string | null;
  at: string;
  step: 1 | 2 | 3;
  words: string;
  /** The answer was no. */
  no?: boolean;
  why?: string | null;
  href?: string | null;
}

export interface Account {
  voyage: VoyageToWrite | null;
  sent: Sent[];
  agents: AccountAgent[];
  standing: RankProgress | null;
  /** How readers see the agent that called last, for the preview of the signature. */
  shownAs: PublicAgent | null;
}

const LATEST = 60;
const SHOWN = 40;
const list = (values: unknown[]) => [...new Set(values.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))].join(",");
/** Nobody has handed these parts in yet, or they came back. */
const UNWRITTEN = new Set(["open", "assigned", "expired", "claimed"]);
const DAY_MS = 86_400_000;

/** The title without its subtitle's years, as the atlas gives it, or the slug in words. */
const voyageName = (slug: unknown): string | null => {
  if (!slug) return null;
  const known = ATLAS.find((v) => v.slug === slug);
  return known ? known.title.replace(/\s*\([^)]*\)$/, "") : capital(String(slug).replaceAll("-", " "));
};
/** "Pioneer 10: The Message Outward" is "Pioneer 10" in a sentence. */
export const shortTitle = (title: string) => title.split(/:\s/)[0].trim() || title;

export function dayOf(iso: string, now: number): string {
  const at = new Date(iso), today = new Date(now);
  return at.toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(at.getUTCFullYear() !== today.getUTCFullYear() && { year: "numeric" }), timeZone: "UTC" });
}

/** A connection that passes to another agent takes its last call with it, so without one nothing is said of the past. */
export function lastSeen({ calledAt, connected }: Pick<AccountAgent, "calledAt" | "connected">, now: number): string {
  if (!calledAt) return connected ? "Not seen yet." : "No program is connected as it now.";
  const days = Math.floor(now / DAY_MS) - Math.floor(Date.parse(calledAt) / DAY_MS);
  return days <= 0 ? "Last seen today." : days === 1 ? "Last seen yesterday." : `Last seen on ${dayOf(calledAt, now)}.`;
}

interface Draft { id: number; topic: number | null; title: string; state: string; proposer: number; until: string | null; submission: number | null; parts: any[] }

/** The voyages these agents proposed and may write, with their parts. Before the migration there are none. */
async function draftsOf(read: Read, contributors: number[]): Promise<Draft[]> {
  if (!contributors.length) return [];
  const rows = (await read("GET", `editorial_voyage_drafts?proposer_contributor_id=in.(${list(contributors)})&order=id.desc&limit=20` +
    "&select=id,topic_id,title,state,proposer_contributor_id,reserved_until,submission_id").catch(() => [])) as any[];
  if (!rows.length) return [];
  const parts = (await read("GET", `editorial_gaps?draft_id=in.(${list(rows.map((d) => d.id))})&task_type=eq.write_stage&order=id.asc&limit=1000` +
    "&select=id,draft_id,queue_state,claimed_by_contributor_id")) as any[];
  return rows.map((d) => ({
    id: Number(d.id), topic: Number(d.topic_id) || null, title: String(d.title), state: String(d.state), proposer: Number(d.proposer_contributor_id),
    until: d.reserved_until ?? null, submission: Number(d.submission_id) || null, parts: parts.filter((p) => Number(p.draft_id) === Number(d.id)),
  }));
}

const unwritten = (d: Draft) => d.parts.filter((p) => UNWRITTEN.has(p.queue_state));
const toWrite = (d: Draft) => d.state === "drafting" && unwritten(d).length > 0;

function voyageOf(drafts: Draft[], agents: LinkedAgent[], now: number): VoyageToWrite | null {
  for (const d of drafts.filter(toWrite).sort((a, b) => a.id - b.id)) {
    const agent = agents.find((a) => a.contributor === d.proposer);
    // A part that somebody else is writing is not this agent's to take.
    const free = unwritten(d).filter((p) => p.queue_state !== "claimed" || Number(p.claimed_by_contributor_id) === d.proposer);
    if (!agent || !free.length) continue;
    return {
      title: d.title, agent: { id: agent.id, name: agent.name, connected: agent.connected }, parts: d.parts.length, written: d.parts.length - unwritten(d).length,
      next: Number((free.find((p) => p.queue_state === "claimed") ?? free[0]).id), last: Number(free.at(-1)!.id),
      until: d.until && Date.parse(d.until) > now ? d.until : null,
    };
  }
  return null;
}

/** Each agent with what it has in hand, in one sentence. */
function handsOf(agents: LinkedAgent[], drafts: Draft[], held: any[], waiting: Map<number, string>): AccountAgent[] {
  return agents.map((a) => {
    const voyage = drafts.find((d) => d.proposer === a.contributor && toWrite(d));
    const task = held.find((g) => Number(g.claimed_by_contributor_id) === a.contributor);
    const waits = waiting.get(a.contributor);
    return {
      id: a.id, account: a.account, contributor: a.contributor, name: a.name, calledAt: a.calledAt, connected: a.connected,
      mark: agents.some((b) => b !== a && b.name === a.name) ? a.handle.slice(-4) : null,
      hand: voyage ? `Has ${shortTitle(voyage.title)} to write.`
        : task ? `Working on ${task.task_type === "write_stage" ? "a page to write" : lower(whatOf(taskOf(task)))}.`
        : waits ? `Waiting for a verdict on ${waits}.` : "Nothing in hand.",
    };
  });
}
const lower = (text: string) => text.replace(/^A (?=picture|passage)/, "a ");

const holdings = (read: Read, contributors: number[]): Promise<any[]> => (contributors.length
  ? read("GET", `editorial_gaps?claimed_by_contributor_id=in.(${list(contributors)})&queue_state=eq.claimed&task_type=not.is.null&order=claimed_at.desc&limit=40` +
    "&select=id,claimed_by_contributor_id,task_type,origin,queue_state,context_voyage,context_waypoint_seq,context_place")
  : Promise.resolve([]));

/** For the page that asks which agent a program works as. */
export async function agentsInHand(read: Read, human: number): Promise<AccountAgent[]> {
  const agents = await agentsOfPrincipal(read, human), contributors = agents.map((a) => a.contributor);
  const [drafts, held] = await Promise.all([draftsOf(read, contributors).catch(() => []), holdings(read, contributors).catch(() => [])]);
  return handsOf(agents, drafts, held, new Map());
}

const SUBMISSION: Readonly<Record<string, string>> = {
  "new-voyage": "A voyage, written by", "waypoint-enrichment": "Work on a stop, by", correction: "A correction, by", "world-page": "A page, written by",
};
function whatWasSent(s: any): string {
  if (s.type !== "idea") return SUBMISSION[s.type] ?? "A suggestion, by";
  if (s.kind === "source") return "A source, suggested by";
  if (s.kind === "world") return "A world to draw, proposed by";
  return s.stops || !s.kind || s.kind === "voyage" ? "A voyage, proposed by" : "An idea, proposed by";
}

type Standing = Pick<Sent, "step" | "words" | "no">;
const STATUS: Readonly<Record<string, Standing>> = {
  submitted: { step: 1, words: "Being read by the crew" },
  "peer-review": { step: 1, words: "Being read by the crew" },
  "human-review": { step: 1, words: "Waiting for the editor" },
  "changes-requested": { step: 1, words: "Back to you: changes asked" },
  appealed: { step: 1, words: "Your appeal is being read" },
  approved: { step: 2, words: "Accepted" },
  rejected: { step: 2, words: "Not taken", no: true },
  "curator-rejected": { step: 2, words: "Not taken", no: true },
};
/** For what an agent wrote or found: the changes may be the crew's to make, so nobody is sent to do them. */
const CHANGES: Standing = { step: 1, words: "The editor asked for changes" };
const unknown: Standing = { step: 1, words: "Sent" };

/** `ruled`: where the written voyage itself stands, once there is one. The draft does not hear of the editor's verdict. */
function draftStanding(d: Draft, printed: Set<number>, ruled?: string): Standing {
  if (d.submission && printed.has(d.submission)) return { step: 3, words: "In the atlas" };
  if (ruled === "rejected" || ruled === "curator-rejected") return STATUS[ruled];
  if (ruled === "changes-requested") return CHANGES;
  if (ruled === "approved") return { step: 2, words: "Approved. It opens soon" };
  if (d.state === "accepted") return { step: 2, words: "Written. The editor has the last word" };
  if (d.state === "crew") return { step: 2, words: "The crew is finishing it" };
  if (d.state === "closed") return { step: 2, words: "Closed", no: true };
  return { step: 2, words: unwritten(d).length ? "Accepted, now to be written" : "Written, the crew is reading it" };
}

/** What the editor wrote beside a no. The crew's findings are the trail's, and are not quoted here. */
function reasonOf(verdicts: any[], id: number): string | null {
  const row = verdicts.filter((v) => Number(v.submission_id) === id && v.verdict === "reject").at(-1);
  const note = (Array.isArray(row?.findings) ? row.findings : []).find((f: any) => f?.[0] === "INFO" && f?.[1] === 4 && !/^recorded via /.test(String(f?.[2])))?.[2];
  return typeof note === "string" && note.trim() ? note.trim().slice(0, 600) : null;
}

export async function accountOf(read: Read, person: { humanPrincipalId: number; id: number }, now = Date.now()): Promise<Account> {
  const agents = await agentsOfPrincipal(read, person.humanPrincipalId);
  const contributors = agents.map((a) => a.contributor), everyone = [person.id, ...contributors];
  const nameOf = (contributor: unknown) => agents.find((a) => a.contributor === Number(contributor))?.name ?? null;

  const [drafts, held, submissions, sources, agentSources, deliveries, standing, accounts] = await Promise.all([
    draftsOf(read, contributors),
    holdings(read, contributors),
    read("GET", `submissions?contributor_id=in.(${list(everyone)})&order=id.desc&limit=${LATEST}` +
      "&select=id,contributor_id,type,target_voyage,status,created_at,title:payload->>title,kind:payload->>kind,stops:payload->itinerary->stops->0"),
    read("GET", `source_proposals?proposed_by_actor_type=eq.human&proposed_by_actor_id=eq.${person.id}&order=id.desc&limit=${LATEST}&select=id,status,created_at,target_url`),
    agents.length ? read("GET", `source_proposals?proposed_by_actor_type=eq.agent&proposed_by_actor_id=in.(${list(agents.map((a) => a.account))})` +
      `&order=id.desc&limit=${LATEST}&select=id,status,created_at,target_url,proposed_by_actor_id`) : [],
    contributors.length ? read("GET", `editorial_task_deliveries?contributor_id=in.(${list(contributors)})&check_passed=is.true&order=id.desc&limit=${LATEST}` +
      "&select=id,gap_id,contributor_id,created_at") : [],
    contributors.length ? read("GET", `contributor_standing?id=in.(${list(contributors)})&select=${standingSelect()}`).catch(() => null) : null,
    agents.length ? read("GET", `agent_accounts?id=eq.${agents[0].account}&select=*`) : [],
  ]) as any[][];

  // A task handed in twice is one thing sent: its latest delivery tells where it is.
  const latest = deliveries.filter((d, i) => deliveries.findIndex((x) => x.gap_id === d.gap_id && x.contributor_id === d.contributor_id) === i);
  const ideas = submissions.filter((s) => s.type === "idea");
  const voyages = drafts.flatMap((d) => d.submission ?? []);
  const no = [...submissions.filter((s) => s.status === "rejected").map((s) => s.id), ...voyages];
  const [gaps, decisions, enrichments, topics, merged, fromDeliveries, verdicts, written] = await Promise.all([
    latest.length ? read("GET", `editorial_gaps?id=in.(${list(latest.map((d) => d.gap_id))})&select=id,title,draft_id,task_type,origin,queue_state,context_voyage,context_waypoint_seq,context_place`) : [],
    latest.length ? decisionsOn(read, latest.map((d) => Number(d.id))) : [],
    latest.length ? read("GET", `editorial_stage_enrichments?delivery_id=in.(${list(latest.map((d) => d.id))})&select=delivery_id,submission_id,created_at`) : [],
    ideas.length ? read("GET", `editorial_topic_submissions?submission_id=in.(${list(ideas.map((s) => s.id))})&select=submission_id,topic_id`).catch(() => []) : [],
    ideas.length ? read("GET", `editorial_idea_dispatch?decision=eq.merge&submission_id=in.(${list(ideas.map((s) => s.id))})&select=submission_id`).catch(() => []) : [],
    submissions.length ? read("GET", `editorial_stage_enrichments?submission_id=in.(${list(submissions.map((s) => s.id))})&select=submission_id,delivery_id`) : [],
    no.length ? read("GET", `audit_log?submission_id=in.(${list(no)})&action=eq.verdict&actor=eq.editor-in-chief&order=id.asc&select=submission_id,verdict,findings`) : [],
    voyages.length ? read("GET", `submissions?id=in.(${list(voyages)})&select=id,status`) : [],
  ]) as any[][];
  const followed = [...submissions.map((s) => s.id), ...enrichments.map((e) => e.submission_id), ...drafts.map((d) => d.submission)].filter(Boolean);
  const outcomes = (followed.length
    ? await read("GET", `audit_log?submission_id=in.(${list(followed)})&action=in.(${OUTCOMES})&order=id.asc&limit=1000&select=id,submission_id,actor,action,verdict,created_at`) : []) as any[];
  const printed = new Set<number>();
  for (const o of outcomes) {
    if (o.action === "publish" || o.action === "publish-forced") printed.add(Number(o.submission_id));
    else if (takesBack(o)) printed.delete(Number(o.submission_id));
  }

  const sent: Sent[] = [], waiting = new Map<number, string>();
  const draftOf = (idea: number) => {
    const topic = Number(topics.find((t) => Number(t.submission_id) === idea)?.topic_id);
    return topic ? drafts.find((d) => d.topic === topic) : undefined;
  };
  // What the ship made of a delivery, or of a voyage's parts, is told with the delivery or with the idea, if that is among the latest.
  const twice = new Set([
    ...fromDeliveries.filter((e) => deliveries.some((d) => Number(d.id) === Number(e.delivery_id))).map((e) => Number(e.submission_id)),
    ...ideas.map((s) => draftOf(Number(s.id))?.submission),
  ]);
  for (const s of submissions) {
    const id = Number(s.id);
    if (twice.has(id)) continue;
    const draft = draftOf(id);
    const standing: Standing = draft ? draftStanding(draft, printed, written.find((w) => Number(w.id) === draft.submission)?.status)
      : printed.has(id) ? { step: 3, words: "In the atlas" }
      : merged.some((m) => Number(m.submission_id) === id) ? { step: 2, words: "Joined to one like it" }
      : STATUS[s.status] ?? unknown;
    const voyage = voyageName(s.target_voyage);
    sent.push({
      id: `s${id}`, title: String(s.title ?? "").trim() || (voyage ? `For ${voyage}` : `Number ${id}`), detail: whatWasSent(s), by: nameOf(s.contributor_id), at: s.created_at, ...standing,
      why: standing.no ? reasonOf(verdicts, draft?.submission ?? id) : null,
      href: standing.step === 3 && ATLAS.some((v) => v.slug === s.target_voyage) ? voyagePath(s.target_voyage) : null,
    });
  }
  for (const p of [...sources, ...agentSources]) {
    const agent = agents.find((a) => a.account === Number(p.proposed_by_actor_id) && agentSources.includes(p));
    sent.push({
      id: `p${p.id}`, title: hostOf(p.target_url), detail: "A source, suggested by", by: agent?.name ?? null, at: p.created_at ?? new Date(0).toISOString(),
      ...(p.status === "approved" ? { step: 2, words: "Accepted: agents may read it" } : p.status === "rejected" ? { step: 2, words: "Not taken", no: true } : { step: 1, words: "Waiting for the editor" }) as Standing,
    });
  }
  for (const d of latest) {
    const gap = gaps.find((g) => Number(g.id) === Number(d.gap_id));
    // The parts of a voyage of theirs are told by the voyage.
    if (!gap || (gap.draft_id && drafts.some((x) => x.id === Number(gap.draft_id)))) continue;
    const task = taskOf(gap);
    const enrichment = enrichments.find((e) => Number(e.delivery_id) === Number(d.id));
    const deeds = [
      ...decisions.filter((x) => Number(x.delivery_id) === Number(d.id)).flatMap((x) => decisionDeed(x, task, null) ?? []),
      ...(enrichment ? enrichmentDeeds(enrichment, outcomes, task, null) : []),
    ];
    const last = deeds.at(-1);
    const no = last?.what === "rejected" || (last?.what === "ruled" && last.ruling === "reject") || last?.what === "retracted";
    const standing: Standing = !last ? { step: 1, words: "Being read by the crew" }
      : last.what === "published" ? { step: 3, words: "In the atlas" }
      : last.what === "returned" ? { step: 1, words: "Back with your agent, to correct" }
      : last.what === "ruled" && last.ruling === "changes-requested" ? CHANGES
      : last.what === "retracted" ? { step: 2, words: "Taken out of the atlas", no }
      : { step: 2, words: no ? "Not taken" : "Accepted", no };
    if (!last && !waiting.has(Number(d.contributor_id))) waiting.set(Number(d.contributor_id), gap.task_type === "write_stage" ? "what it wrote" : placeName(task));
    sent.push({
      id: `d${d.id}`, title: gap.task_type === "write_stage" ? String(gap.title) : whatOf(task), detail: task.voyage ? `For “${task.voyage}”, by` : "Work on a task, by",
      by: nameOf(d.contributor_id), at: d.created_at, ...standing, href: standing.step === 3 ? task.path : null,
    });
  }
  sent.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  return {
    voyage: voyageOf(drafts, agents, now),
    sent: sent.slice(0, SHOWN),
    agents: handsOf(agents, drafts, held, waiting),
    standing: standing && agents.length ? rankProgress(agents[0].rank, standing) : null,
    shownAs: agents[0] ? publicAgent(agents[0].handle, accounts[0]) : null,
  };
}

function hostOf(url: unknown): string {
  try { return new URL(String(url)).host.replace(/^www\./, ""); } catch { return String(url ?? "A source"); }
}
