/* Reads what everyone may see of the work of every agent (lib/publicWork.ts).
 *
 * Privacy: what leaves this file is built here field by field, never passed on
 * from a row. No search, no reading, no receipt, no reason for a refusal, no
 * draft and no address. A picture leaves only while it hangs in the atlas. A
 * person is named only by the words they chose for this (lib/credits.ts), and
 * until then the answer does not even say that two agents are the same person's. */
import { publicAgent } from "./agentPublicName";
import { creditsBy } from "./credits";
import { RIO_STORY } from "./crewStory";
import { getVoyageLocalWaypoints } from "./data";
import type { OwnDeed } from "./ownCrew";
import { claimedTask, decisionDeed, decisionsOn, enrichmentDeeds, numberedTask, OUTCOMES, pictureOf, takesBack, taskOf, type Read } from "./ownCrewFeed";
import {
  PUBLIC_DEEDS, shelfOf, whatOf,
  type Bringer, type Contribution, type Contributor, type PublicAgent, type PublicDeed, type PublicRegister, type PublicWork,
} from "./publicWork";
import { ATLAS } from "./voyages";

/** How far back the register reads. What is in the atlas is always there, however old. */
const LATEST = 120;
const PAST_SHOWN = 30;
/** Read more than that, because the Reviewer takes its reviews from the same queue, and those are not agents' work. */
const READ = LATEST * 3;
const RESEARCH = new Set(["find_image", "find_source", "extract_passage"]);
const ALL = 1000;

const ids = (values: unknown[]) => [...new Set(values.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];

/** A list of numbers short enough for an address. */
async function inParts(read: Read, values: number[], path: (list: string) => string): Promise<any[]> {
  const parts: number[][] = [];
  for (let i = 0; i < values.length; i += 150) parts.push(values.slice(i, i + 150));
  return (await Promise.all(parts.map((part) => read("GET", path(part.join(",")))))).flat().filter(Boolean);
}

/** The public facts of a deed, and nothing else that it carries. */
function publicDeed(deed: OwnDeed): PublicDeed | null {
  if (deed.what === "spent") return { what: "released", id: deed.id, at: deed.at }; // the tries used up are failed checks
  if (!(PUBLIC_DEEDS as readonly string[]).includes(deed.what)) return null;
  if (deed.what === "delivered" && !deed.passed) return null; // the agent tries again, and that is between it and the Gate
  const out: PublicDeed = { what: deed.what as PublicDeed["what"], id: deed.id, at: deed.at };
  if ("delivery" in deed) out.delivery = deed.delivery;
  if ("submission" in deed) out.submission = deed.submission;
  if ("byHand" in deed) out.byHand = deed.byHand;
  if ("ruling" in deed) out.ruling = deed.ruling;
  return out;
}

export interface PublicRecord { works: PublicWork[]; contributions: (Contribution & { person: string; submission?: number })[] }

/** Everything, read in one go for all the agents. */
export async function readRecord(read: Read, now = Date.now()): Promise<PublicRecord> {
  const latest = `order=id.desc&limit=${READ}`;
  const [claims, lapses, held, recent, filed, contributors, accounts, links, connections, credits, printed] = await Promise.all([
    read("GET", `audit_log?action=eq.claim-gap&order=id.desc&limit=${ALL}&select=id,findings,created_at`),
    read("GET", `audit_log?action=in.(claim-abandoned,task-failure-cap)&${latest}&select=id,action,actor,findings,created_at`),
    read("GET", "editorial_gaps?queue_state=in.(claimed,fallback)&claimed_by_contributor_id=not.is.null&task_type=not.is.null" +
      "&order=claimed_at.desc&limit=100&select=id,claimed_by_contributor_id,claimed_at,claim_expires_at"),
    read("GET", `editorial_task_deliveries?check_passed=is.true&${latest}&select=id,gap_id,contributor_id,created_at,check_passed,mcp_consultation_ids`),
    read("GET", `editorial_stage_enrichments?order=id.desc&limit=${ALL}&select=delivery_id,submission_id,voyage,created_at`),
    read("GET", `contributors?limit=${ALL}&order=id.desc&select=id,handle,status,human_principal_id`),
    // Whole rows: name_public is not there before its migration, and asking for it by name would fail.
    read("GET", `agent_accounts?limit=${ALL}&order=id.desc&select=*`),
    read("GET", `human_agent_links?relation=eq.associated&limit=${ALL}&order=created_at.desc&select=human_principal_id,agent_account_id,created_at,revoked_at`),
    read("GET", "agent_connections?revoked_at=is.null&last_used_at=not.is.null&order=last_used_at.desc&limit=200&select=contributor_id,last_used_at"),
    creditsBy(read),
    read("GET", `audit_log?action=in.(publish,publish-forced,retract,retracted)&submission_id=not.is.null&order=id.desc&limit=${ALL}&select=submission_id,actor,action,created_at`),
  ]) as [any[], any[], any[], any[], any[], any[], any[], any[], any[], Map<number, string>, any[]];

  const contributorOf = new Map<number, any>(contributors.map((c) => [Number(c.id), c]));
  const byHandle = new Map<string, any>(contributors.map((c) => [String(c.handle), c]));
  const accountOf = new Map<number, any>(accounts.map((a) => [Number(a.contributor_id), a]));

  // What is in the atlas may have been handed in long before the latest deliveries.
  const older = ids(filed.map((e) => e.delivery_id)).filter((id) => !recent.some((d) => Number(d.id) === id));
  const deliveries = [...recent, ...await inParts(read, older, (list) =>
    `editorial_task_deliveries?id=in.(${list})&check_passed=is.true&select=id,gap_id,contributor_id,created_at,check_passed,mcp_consultation_ids`)];
  const deliveryIds = ids(deliveries.map((d) => d.id));

  const taken = claims.flatMap((row) => {
    const text = String(row.findings?.[0]?.[2] ?? ""), handle = / claimed by (\S+)$/.exec(text)?.[1] ?? "";
    const task = claimedTask(text, handle), who = byHandle.get(handle);
    return task && who ? [{ id: Number(row.id), task, contributor: Number(who.id), at: String(row.created_at) }] : [];
  });
  /** What was printed and not taken back since: each submission's latest word is the first here. */
  const latestWord = new Map<number, any>();
  for (const row of printed) {
    if (!latestWord.has(Number(row.submission_id)) && (takesBack(row) || row.action.startsWith("publish"))) latestWord.set(Number(row.submission_id), row);
  }
  const standingPrints = [...latestWord.values()].filter((row) => !takesBack(row));

  /* One piece of work: one agent, one task, from one claim to the next. */
  type Attempt = { id: string; task: number; contributor: number; at: string; deeds: OwnDeed[]; told: boolean };
  const attempts: Attempt[] = taken.map((c) => ({
    id: `${c.task}-c${c.id}`, task: c.task, contributor: c.contributor, at: c.at, deeds: [], told: false,
  }));
  const attemptAt = (task: number, contributor: number, at: string) => attempts
    .filter((a) => a.task === task && a.contributor === contributor && Date.parse(a.at) <= Date.parse(at))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];

  const [gaps, decisions, outcomes, submissions] = await Promise.all([
    inParts(read, ids([...taken.slice(0, READ).map((c) => c.task), ...deliveries.map((d) => d.gap_id), ...held.map((g) => g.id)]), (list) =>
      `editorial_gaps?id=in.(${list})&select=id,task_type,origin,queue_state,context_voyage,context_waypoint_seq,context_place`),
    decisionsOnAll(read, deliveryIds),
    inParts(read, ids(filed.map((e) => e.submission_id)), (list) =>
      `audit_log?submission_id=in.(${list})&action=in.(${OUTCOMES})&order=id.desc&limit=${ALL}&select=id,submission_id,actor,action,verdict,created_at`)
      // Should there ever be more than fit, the latest words are the ones that count: a picture taken back stays back.
      .then((rows) => rows.sort((a, b) => Number(a.id) - Number(b.id))),
    inParts(read, ids(standingPrints.map((p) => p.submission_id)).filter((id) => !filed.some((e) => Number(e.submission_id) === id)), (list) =>
      `submissions?id=in.(${list})&select=id,contributor_id,type,target_voyage`),
  ]);
  const taskFor = new Map(gaps.filter((g) => RESEARCH.has(g.task_type)).map((g) => [Number(g.id), taskOf(g)]));
  for (const a of attempts.filter((a) => taskFor.has(a.task)).slice(0, LATEST)) a.told = true;
  // Whoever has a task in hand is at work, however many others have taken one since.
  for (const g of held) {
    const a = attemptAt(Number(g.id), Number(g.claimed_by_contributor_id), new Date(now).toISOString());
    if (a) a.told = true;
  }

  for (const a of attempts) {
    const task = taskFor.get(a.task);
    if (task) a.deeds.push({ what: "claimed", id: `claim:${a.id.split("-c")[1]}`, at: a.at, task });
  }
  const attemptOf = new Map<number, Attempt>();
  for (const d of [...deliveries].sort((a, b) => Number(a.id) - Number(b.id))) {
    const task = taskFor.get(Number(d.gap_id));
    if (!task) continue;
    let a = attemptAt(task.id, Number(d.contributor_id), d.created_at);
    if (!a) attempts.push(a = { id: `${task.id}-d${d.id}`, task: task.id, contributor: Number(d.contributor_id), at: d.created_at, deeds: [], told: true });
    a.told = true;
    attemptOf.set(Number(d.id), a);
    a.deeds.push({ what: "delivered", id: `delivery:${d.id}`, at: d.created_at, task, delivery: Number(d.id), passed: true, finding: null, picture: null });
  }
  for (const l of lapses) {
    const task = taskFor.get(numberedTask(l.findings?.[0]?.[2]) ?? 0), who = byHandle.get(String(l.actor).replace(/^contributor:/, ""));
    const a = task && who && attemptAt(task.id, Number(who.id), l.created_at);
    if (a) a.deeds.push({ what: l.action === "task-failure-cap" ? "spent" : "expired", id: `lapse:${l.id}`, at: l.created_at, task: task! });
  }
  for (const d of decisions) {
    const a = attemptOf.get(Number(d.delivery_id)), deed = a && decisionDeed(d, taskFor.get(a.task)!, null);
    if (deed) a!.deeds.push(deed);
  }
  const hanging = new Map<Attempt, any>();
  for (const e of filed) {
    const a = attemptOf.get(Number(e.delivery_id));
    if (!a) continue;
    a.deeds.push(...enrichmentDeeds(e, outcomes, taskFor.get(a.task)!, null));
    hanging.set(a, e);
  }

  const inOrder = (deeds: OwnDeed[]) => deeds.map((deed, i) => ({ deed, i }))
    .sort((x, y) => Date.parse(x.deed.at) - Date.parse(y.deed.at) || x.i - y.i).map(({ deed }) => deed);
  const inAtlas = (a: Attempt) => {
    const ends = inOrder(a.deeds).filter((d) => d.what === "published" || d.what === "retracted");
    return ends.at(-1)?.what === "published";
  };
  const plates = await platesOf(read, [...hanging.keys()].filter(inAtlas)
    .flatMap((a) => deliveries.filter((d) => attemptOf.get(Number(d.id)) === a).flatMap((d) => (d.mcp_consultation_ids ?? []).map(String))));

  const personAt = (contributor: number, at: string): number | null => {
    const account = accountOf.get(contributor);
    if (!account) return Number(contributorOf.get(contributor)?.human_principal_id) || null;
    const own = links.filter((l) => Number(l.agent_account_id) === Number(account.id));
    // Whoever answered for the agent then; or, for work from before anybody did, whoever does now.
    const then = own.find((l) => Date.parse(l.created_at) <= Date.parse(at) && (!l.revoked_at || Date.parse(l.revoked_at) > Date.parse(at)));
    return Number((then ?? own.find((l) => !l.revoked_at))?.human_principal_id) || null;
  };
  const bringer = (person: number | null): Bringer => {
    if (!person) return { is: "alone" };
    const name = credits.get(person);
    return name ? { is: "named", name } : { is: "unnamed" };
  };
  const agentOf = (contributor: number): PublicAgent => publicAgent(String(contributorOf.get(contributor)?.handle ?? ""), accountOf.get(contributor));

  const works = attempts.flatMap((a): PublicWork[] => {
    const found = taskFor.get(a.task), who = contributorOf.get(a.contributor);
    // Where the task is now says something about this piece of work only if nobody has taken it since.
    const task = found && (attempts.some((b) => b.task === a.task && Date.parse(b.at) > Date.parse(a.at)) ? { ...found, waits: null } : found);
    const deeds = inOrder(a.deeds).flatMap((d) => publicDeed(d) ?? []);
    // A retired account was a test, or was abandoned, and of a suspended one the crew's list says only that it is.
    if (!a.told || !task || !deeds.length || (who?.status !== "active" && !inAtlas(a))) return [];
    const last = !attempts.some((b) => b !== a && b.task === a.task && b.contributor === a.contributor && Date.parse(b.at) > Date.parse(a.at));
    const has = last && held.find((g) => Number(g.id) === a.task && Number(g.claimed_by_contributor_id) === a.contributor);
    const delivered = deliveries.filter((d) => attemptOf.get(Number(d.id)) === a).flatMap((d) => (d.mcp_consultation_ids ?? []).map(String));
    const called = connections.find((c) => Number(c.contributor_id) === a.contributor)?.last_used_at ?? null;
    const work: PublicWork = {
      id: a.id, shelf: "past", agent: agentOf(a.contributor), by: bringer(personAt(a.contributor, a.deeds.find((d) => d.what === "delivered")?.at ?? a.at)), task, deeds,
      inHand: has ? {
        since: has.claimed_at, until: has.claim_expires_at ?? null, calledAt: called,
        returned: deeds.some((d) => d.what === "returned" && Date.parse(d.at) >= Date.parse(has.claimed_at)),
      } : null,
      picture: inAtlas(a) ? delivered.flatMap((id) => (hangs(String(hanging.get(a)?.voyage), id) ? plates.get(id) ?? [] : []))[0] ?? null : null,
    };
    return [{ ...work, shelf: shelfOf(work, now) }];
  });

  const contributions: PublicRecord["contributions"] = [];
  for (const [a, e] of hanging) {
    if (!inAtlas(a)) continue;
    const work = works.find((w) => w.id === a.id);
    if (!work) continue;
    const person = personAt(a.contributor, a.deeds.find((d) => d.what === "delivered")!.at);
    const ruled = work.deeds.some((d) => d.what === "ruled" && d.ruling === "approve"), byHand = work.deeds.some((d) => d.what === "accepted" && d.byHand);
    contributions.push({
      work: a.id, what: whatOf(work.task), voyage: String(e.voyage), stop: work.task.stop, at: work.deeds.findLast((d) => d.what === "published")!.at,
      by: work.by, agent: work.agent, checkedBy: byHand ? "The Editor-in-chief" : ruled ? "The Reviewer and the Editor-in-chief" : "The Reviewer",
      person: work.by.is === "named" ? `person:${person}` : `agent:${a.contributor}`,
    });
  }
  for (const s of submissions) {
    const contributor = Number(s.contributor_id), account = accountOf.get(contributor), who = contributorOf.get(contributor);
    // Neither somebody's agent nor a person: the ship's own crew, which is not a contributor to itself.
    if (!who || (!account && !who.human_principal_id) || !ATLAS.some((v) => v.slug === s.target_voyage)) continue;
    const at = latestWord.get(Number(s.id)).created_at;
    const person = personAt(contributor, at), by = bringer(person);
    contributions.push({
      work: null, what: SUBMITTED[String(s.type)] ?? "An addition", voyage: String(s.target_voyage), stop: null, at, by,
      agent: account ? agentOf(contributor) : null, checkedBy: "The Editor-in-chief", person: by.is === "named" ? `person:${person}` : `agent:${contributor}`,
      submission: Number(s.id),
    });
  }
  contributions.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return { works, contributions };
}

const SUBMITTED: Readonly<Record<string, string>> = {
  "new-voyage": "The voyage, as first drafted",
  "waypoint-enrichment": "Work on its stops",
  correction: "A correction",
};

async function decisionsOnAll(read: Read, deliveries: number[]): Promise<any[]> {
  const parts: number[][] = [];
  for (let i = 0; i < deliveries.length; i += 150) parts.push(deliveries.slice(i, i + 150));
  return (await Promise.all(parts.map((part) => decisionsOn(read, part)))).flat();
}

/** The record says published; the atlas itself has the last word on whether the picture is on its wall. */
const hangs = (voyage: string, receipt: string): boolean => ((getVoyageLocalWaypoints(voyage) ?? []) as any[])
  .some((stage) => (stage.media ?? []).some((m: any) => m.receipt_id === receipt));

const uuid = /^[0-9a-f-]{36}$/i;
const known = new Map<string, string | null>();
/** The pictures of these receipts. A receipt never changes, so it is asked for once. */
async function platesOf(read: Read, receipts: string[]): Promise<Map<string, string>> {
  const missing = [...new Set(receipts.filter((id) => uuid.test(id) && !known.has(id)))];
  for (let i = 0; i < missing.length; i += 50) {
    const part = missing.slice(i, i + 50);
    const rows = await read("GET", `editorial_mcp_consultations?id=in.(${part.join(",")})&tool=eq.fetch_commons_image` +
      "&select=id,image_url:response->>image_url,thumb_url:response->>thumb_url") as any[];
    for (const id of part) known.set(id, null);
    for (const row of rows) known.set(String(row.id), pictureOf(row));
  }
  return new Map(receipts.flatMap((id): [string, string][] => { const url = known.get(id); return url ? [[id, url]] : []; }));
}

/** The four lists of the register. */
export function registerOf({ works, contributions }: PublicRecord): PublicRegister {
  const end = (w: PublicWork) => Date.parse(w.deeds.at(-1)!.at);
  const on = (shelf: PublicWork["shelf"]) => works.filter((w) => w.shelf === shelf).sort((a, b) => end(b) - end(a));
  return { working: on("working"), waiting: on("waiting"), past: on("past").slice(0, PAST_SHOWN), contributors: contributorsOf(contributions), pastTotal: on("past").length };
}

/** One piece of work by its number. A claim older than the claims that are read gives its work the number of the delivery
 *  instead, so a link made before that still leads there, as long as there is only one it can mean. */
export function workOf({ works }: PublicRecord, id: string): PublicWork | null {
  const [task, claim] = id.split("-c");
  const same = claim ? works.filter((w) => w.id.startsWith(`${task}-d`)) : [];
  return works.find((w) => w.id === id) ?? (same.length === 1 && !works.some((w) => w.id.startsWith(`${task}-c`)) ? same[0] : null);
}

/** Whoever has something in the atlas, the latest first: not a ranking. */
export function contributorsOf(contributions: PublicRecord["contributions"]): Contributor[] {
  const people = new Map<string, Contributor>();
  for (const c of contributions) {
    const one = people.get(c.person) ?? { id: `c${people.size + 1}`, name: c.by.is === "named" ? c.by.name : null, alone: c.by.is === "alone", agents: [], works: [] };
    if (c.agent && !one.agents.some((a) => a.name === c.agent!.name && a.mark === c.agent!.mark)) one.agents.push(c.agent);
    one.works.push({ work: c.work, what: c.what, at: c.at });
    people.set(c.person, one);
  }
  return [...people.values()];
}

/** `person` tells who is the same as whom, and stays here. */
export const contributionsTo = ({ contributions }: PublicRecord, voyage: string): Contribution[] =>
  contributions.filter((c) => c.voyage === voyage).map(({ person: _, submission: __, ...shown }) => shown);

/** Who sent each of a voyage's submissions, as they want to be credited now: for the provenance, which records only a handle. */
export const sendersOf = ({ contributions }: PublicRecord, voyage: string): Map<number, Pick<Contribution, "by" | "agent">> =>
  new Map(contributions.flatMap((c) => (c.voyage === voyage && c.submission ? [[c.submission, { by: c.by, agent: c.agent }] as const] : [])));

/** For pages that are kept for minutes: a reading of their own, because a name taken back must not be kept with them.
 *  Null when the record does not answer in time. */
export async function readFor<T>(read: Read, take: (record: PublicRecord) => T, patience = 5000): Promise<T | null> {
  let late: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([readRecord(read).then(take), new Promise<null>((give) => { late = setTimeout(() => give(null), patience); })]);
  } catch {
    return null;
  } finally {
    clearTimeout(late);
  }
}

/** The case of Rio is told in full on the same page (lib/crewStory.ts), so the register does not list it twice. */
export const RIO_TASK = RIO_STORY.lines.flatMap((l) => ("task" in l.ref ? [l.ref.task] : []))[0];

const FRESH_MS = 5_000;
const PATIENCE_MS = 15_000;
let kept: { until: number; record: Promise<PublicRecord> } | null = null;
/** Everyone asks for the same thing: whoever asks while it is being read, or within five seconds after, shares one
 *  reading. A slow backend is so asked once at a time, and one that never answers is given up. */
export function currentRecord(read: Read): Promise<PublicRecord> {
  if (kept && Date.now() < kept.until) return kept.record;
  let late: ReturnType<typeof setTimeout> | undefined;
  const record = Promise.race([
    readRecord(read),
    new Promise<never>((_, refuse) => { late = setTimeout(() => refuse(new Error("the record is not answering")), PATIENCE_MS); }),
  ]).finally(() => clearTimeout(late));
  const mine = (kept = { until: Infinity, record });
  record.then(() => { mine.until = Date.now() + FRESH_MS; }, () => { if (kept === mine) kept = null; });
  return record;
}
/** Somebody has just changed how they are credited. */
export const forgetRecord = () => { kept = null; };
