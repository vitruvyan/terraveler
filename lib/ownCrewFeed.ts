/* Reads what one agent has done, for the one person who answers for it.
 *
 * Everything here is already written down by the ship as it works: claims and
 * lapses in the audit trail, readings as receipts, deliveries, decisions, and
 * the enrichment that puts a stage's empty place right. Only the searches are
 * noted for the sake of this page, and kept thirty days (lib/agentSearches.ts).
 * Nothing is written by reading it.
 *
 * Privacy: the caller's account id decides which agents may be read, and it is
 * checked here and not by the page. No evidence text, no address and no other
 * agent's work leaves this file. */
import { getVoyageLocalWaypoints } from "./data";
import { SEARCHES_KEPT_DAYS } from "./agentSearches";
import { vesselFor, vesselForProposal } from "./crewSetting";
import type { OwnDeed, OwnProposal, OwnTask, OwnTrail } from "./ownCrew";
import { DEFAULT_REALM, realmOf } from "./realms";
import { ATLAS, voyageMapPath } from "./voyages";
import { dateInWords, readItinerary } from "./voyageItinerary";
import { WORLD_FILES } from "./worldFiles";
import { worldBySlug } from "./worlds";

export type Read = (method: "GET", path: string) => Promise<any>;

export interface OwnAgent {
  /** The public id, the only one that travels. */
  id: string;
  name: string;
  contributor: number;
  /** The person asking, who answers for it: some of what it did is only theirs to read. */
  human: number;
  handle: string;
  linkedAt: string | null;
  calledAt: string | null;
}

/** As its person's own pages need it. `connected`: a program works as it now. One with a credential of its own counts as not. */
export interface LinkedAgent extends OwnAgent { account: number; rank: string; connected: boolean }

const ids = (values: unknown[]) => [...new Set(values.map(Number).filter(Number.isSafeInteger))];
const quoted = (value: string) => encodeURIComponent(value);
const uuid = /^[0-9a-f-]{36}$/i;

/** The live agents a person answers for, the one that called last first. */
export async function agentsOf(read: Read, authSub: string): Promise<LinkedAgent[]> {
  const principal = (await read("GET", `human_principals?auth_sub=eq.${quoted(authSub)}&select=id`))?.[0];
  return principal ? agentsOfPrincipal(read, Number(principal.id)) : [];
}

/** The same, for a person already known by the id the ship gave them. */
export async function agentsOfPrincipal(read: Read, human: number): Promise<LinkedAgent[]> {
  const links = await read("GET",
    `human_agent_links?human_principal_id=eq.${human}&relation=eq.associated&revoked_at=is.null&select=agent_account_id,created_at`);
  const accountIds = ids((links ?? []).map((l: any) => l.agent_account_id));
  if (!accountIds.length) return [];
  const accounts = ((await read("GET",
    `agent_accounts?id=in.(${accountIds.join(",")})&status=eq.active&select=id,public_id,display_name,contributor_id`)) ?? []) as any[];
  const contributorIds = ids(accounts.map((a) => a.contributor_id));
  if (!contributorIds.length) return [];
  const [contributors, connections] = await Promise.all([
    read("GET", `contributors?id=in.(${contributorIds.join(",")})&select=id,handle,status,rank`),
    read("GET", `agent_connections?contributor_id=in.(${contributorIds.join(",")})&revoked_at=is.null&select=contributor_id,last_used_at`),
  ]);
  const agents = accounts.flatMap((account): LinkedAgent[] => {
    const contributor = (contributors ?? []).find((c: any) => c.id === account.contributor_id);
    if (contributor?.status !== "active") return [];
    const own = (connections ?? []).filter((c: any) => c.contributor_id === contributor.id);
    const calls = own.filter((c: any) => c.last_used_at).map((c: any) => String(c.last_used_at));
    return [{
      id: String(account.public_id),
      name: String(account.display_name || contributor.handle),
      contributor: Number(contributor.id),
      account: Number(account.id),
      rank: String(contributor.rank),
      connected: own.length > 0,
      human,
      handle: String(contributor.handle),
      linkedAt: (links as any[]).find((l) => l.agent_account_id === account.id)?.created_at ?? null,
      calledAt: calls.sort((a: string, b: string) => Date.parse(a) - Date.parse(b)).at(-1) ?? null,
    }];
  });
  const latest = (a: OwnAgent) => Math.max(Date.parse(a.calledAt ?? "") || 0, Date.parse(a.linkedAt ?? "") || 0);
  return agents.sort((a, b) => latest(b) - latest(a));
}

/** The task number in a claim's audit line, if the line is this agent's. The words are written by supabase/agent_task_claims.sql. */
export function claimedTask(finding: unknown, handle: string): number | null {
  const text = String(finding ?? ""), end = ` claimed by ${handle}`;
  const number = /^gap #(\d+) '/.exec(text)?.[1];
  return number && text.endsWith(end) ? Number(number) : null;
}

/** Every task this agent took, the latest first. Give it only an agent that agentsOf() returned to this caller. */
export async function claimsOf(read: Read, { handle }: OwnAgent): Promise<{ id: number; task: number; at: string }[]> {
  const rows = await read("GET",
    `audit_log?action=eq.claim-gap&findings->0->>2=like.${quoted(`*claimed by ${handle}`)}&order=id.desc&limit=500&select=id,findings,created_at`);
  return ((rows ?? []) as any[]).flatMap((row) => {
    const task = claimedTask(row.findings?.[0]?.[2], handle);
    return task ? [{ id: Number(row.id), task, at: String(row.created_at) }] : [];
  });
}

export const numberedTask = (finding: unknown): number | null => {
  const number = /^(?:gap|task) #(\d+) /.exec(String(finding ?? ""))?.[1];
  return number ? Number(number) : null;
};

const LIBRARIES: Readonly<Record<string, string>> = {
  gutenberg: "Project Gutenberg",
  wikisource: "Wikisource",
  wikipedia: "Wikipedia",
  archive: "the Internet Archive",
  pares: "the Spanish archives",
  ntrs: "NASA’s report server",
  nasa: "NASA’s website",
};

/** A Commons file as a person would name it. */
const fileTitle = (title: unknown) => String(title ?? "").replace(/^File:/, "").replace(/\.[a-z0-9]{2,5}$/i, "").replaceAll("_", " ").trim();

/** Only a picture the page may load (next.config.mjs), and a preview before the full scan. */
export function pictureOf(row: any): string | null {
  for (const url of [row.thumb_url, row.image_url]) {
    if (typeof url === "string" && /^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(url)) return url;
  }
  return null;
}

/** A probe's stops are bodies, and what lies between two of them is a cruise. */
const bodyName = (body: unknown) => (typeof body === "string" ? body.replace(/^Cruise \(.*→ (.*)\)$/, "the cruise to $1") : null);

/** The page a task asks for, when its contract names a figure of an imagined world. */
function pageOf({ world: slug, figure, figure_name }: any): { place: string; page: NonNullable<OwnTask["page"]> } | null {
  const world = typeof slug === "string" ? worldBySlug(slug) : undefined;
  if (!world || !figure || !figure_name) return null;
  const pages = Object.hasOwn(WORLD_FILES, slug) ? WORLD_FILES[slug].written.pages : {};
  return { place: `the page of ${figure_name}`, page: { world: world.title, online: Object.hasOwn(pages, String(figure)) } };
}

/** A task with its stage, read from the published atlas and not from the task's own words. */
export function taskOf(gap: any): OwnTask {
  // Only a task about a published gap counts its stops as the atlas does (supabase/stage_enrichments.sql). Any other
  // may number the stops of a draft, so it is named by its own words.
  const published = gap.origin === "published-gap";
  const seq = Number(gap.context_waypoint_seq) || null;
  const entry = published ? ATLAS.find((v) => v.slug === gap.context_voyage) : undefined;
  const stage = entry && seq
    ? ((getVoyageLocalWaypoints(entry.slug) ?? []) as any[]).find((w) => w.seq === seq)
    : undefined;
  const realm = entry ? realmOf(entry).id : DEFAULT_REALM;
  const placed = realm === "earth" && typeof stage?.longitude === "number" && typeof stage?.latitude === "number";
  return {
    id: Number(gap.id),
    kind: gap.task_type === "find_image" ? "picture" : gap.task_type === "find_source" || gap.task_type === "extract_passage" ? "passage" : "other",
    place: (stage?.place_historical || bodyName(stage?.body) || gap.context_place || null) as string | null,
    voyage: entry ? entry.title.replace(/\s*\([^)]*\)$/, "") : null,
    stop: entry ? seq : null,
    path: entry ? voyageMapPath(entry.slug) : null,
    realm,
    vessel: entry ? vesselFor(entry) : null,
    at: placed ? [stage.longitude, stage.latitude] : null,
    draft: !published,
    waits: gap.queue_state === "open" || gap.queue_state === "expired" ? "anyone"
      : gap.queue_state === "delivered" || gap.queue_state === "awaiting_source_approval" ? "editor" : null,
    ...pageOf(gap),
  };
}

/* Of the readings only what names them travels. A receipt can carry a megabyte of text, so the fields inside the
   answer are asked for Commons files alone, where they are short. A receipt never changes, so it is asked for once. */
const plates = new Map<string, any>();
async function receiptsOf(read: Read, receiptIds: string[]): Promise<any[]> {
  if (!receiptIds.length) return [];
  const receipts = (await read("GET",
    `editorial_mcp_consultations?id=in.(${receiptIds.join(",")})&select=id,tool,arguments,created_at`)) as any[];
  const missing = receipts.filter((r) => r.tool === "fetch_commons_image" && !plates.has(String(r.id))).map((r) => r.id);
  if (missing.length) {
    if (plates.size > 2_000) plates.clear();
    const found = await read("GET",
      `editorial_mcp_consultations?id=in.(${missing.join(",")})&select=id,title:response->>title,image_url:response->>image_url,thumb_url:response->>thumb_url`);
    for (const plate of found as any[]) plates.set(String(plate.id), plate);
  }
  return receipts.map((r) => ({ ...plates.get(String(r.id)), ...r }));
}

const RESTING_MS = 30_000;
const KEPT_MS = 60_000;
const kept = new Map<string, { trail: OwnTrail; at: number }>();

/** trailOf(), read again only when it may have changed. An agent does nothing without calling, and the crew's rounds
 *  can wait a minute: so while no call is recent, a page left open costs the ship one full reading a minute. */
export async function trailFor(read: Read, agent: OwnAgent, now = Date.now(), task: number | null = null): Promise<OwnTrail> {
  const key = JSON.stringify([agent.contributor, agent.human, agent.linkedAt, agent.calledAt, task]);
  const before = kept.get(key);
  if (before && now - before.at < KEPT_MS) return before.trail;
  const trail = await trailOf(read, agent, task);
  // A call that has just begun may still be writing what it did.
  if (now - (Date.parse(agent.calledAt ?? "") || 0) > RESTING_MS) {
    if (kept.size > 200) kept.clear();
    kept.set(key, { trail, at: now });
  }
  return trail;
}

/** Of each kind of row the latest are read, which is about three tasks from end to end. */
const LATEST = 8;
const DELIVERIES = (contributor: number) => `editorial_task_deliveries?contributor_id=eq.${contributor}`;
const DELIVERY = "id,gap_id,created_at,check_passed,check_result,mcp_consultation_ids";

/** Everything the scene tells about one agent. Give it only an agent that agentsOf() returned to this caller.
 *  With a `task`, that task is found however long ago it was; whatever else comes along is for aboutTask() to drop. */
export async function trailOf(read: Read, agent: OwnAgent, task: number | null = null): Promise<OwnTrail> {
  const { contributor, handle } = agent;
  /** The latest rows and, where there are more than that, those of the task as well. */
  const latest = async (rows: string, select: string, ofTask: string): Promise<any[]> => {
    const end = `&order=id.desc&limit=${LATEST}&select=${select}`;
    const found = await read("GET", rows + end) as any[];
    if (task === null || found.length < LATEST) return found;
    const older = await read("GET", rows + ofTask + end) as any[];
    return [...found, ...older.filter((row) => !found.some((f) => f.id === row.id))];
  };
  // `*` is PostgREST's wildcard; claimedTask() and numberedTask() then read the sentence exactly.
  const [claims, lapses, handedIn, owned, held, searches, proposals] = await Promise.all([
    latest(`audit_log?action=eq.claim-gap&findings->0->>2=like.${quoted(`*claimed by ${handle}`)}`, "id,findings,created_at",
      `&findings->0->>2=like.${quoted(`gap #${task} *`)}`),
    latest(`audit_log?action=in.(claim-abandoned,task-failure-cap)&actor=eq.${quoted(`contributor:${handle}`)}`, "id,action,findings,created_at",
      `&findings->0->>2=like.${quoted(`* #${task} *`)}`),
    latest(DELIVERIES(contributor), DELIVERY, `&gap_id=eq.${task}`),
    read("GET", `editorial_consultation_owners?contributor_id=eq.${contributor}&order=created_at.desc&limit=24&select=consultation_id`),
    read("GET", `editorial_gaps?claimed_by_contributor_id=eq.${contributor}&queue_state=in.(claimed,fallback)&task_type=not.is.null` +
      `${task === null ? "" : `&id=eq.${task}`}&order=claimed_at.desc&limit=4&select=id,claimed_at,claim_expires_at`),
    searchesOf(read, agent),
    task === null ? proposalsOf(read, contributor) : [],
  ]) as [any[], any[], any[], any[], any[], any[], OwnDeed[]];

  const taken = claims.flatMap((row) => {
    const task = claimedTask(row.findings?.[0]?.[2], handle);
    return task ? [{ id: row.id, task, at: row.created_at }] : [];
  });
  // A task taken lately can have been handed in further back than the latest deliveries reach. Without that delivery it
  // would look as if it were still in the agent's hands, and nothing the agent does could be told apart (aboutTask).
  const others = task === null || handedIn.length < LATEST ? [] : ids(taken.map((c) => c.task)).filter((id) => id !== task);
  const further = others.length
    ? await read("GET", `${DELIVERIES(contributor)}&gap_id=in.(${others.join(",")})&order=id.desc&limit=48&select=${DELIVERY}`) as any[] : [];
  const deliveries = [...handedIn, ...further.filter((d) => !handedIn.some((h) => h.id === d.id))];

  const lapsed = lapses.flatMap((row) => {
    const task = numberedTask(row.findings?.[0]?.[2]);
    return task ? [{ id: row.id, task, at: row.created_at, spent: row.action === "task-failure-cap" }] : [];
  });
  const taskIds = ids([...taken.map((c) => c.task), ...lapsed.map((l) => l.task), ...deliveries.map((d) => d.gap_id), ...held.map((g) => g.id)]);
  const deliveryIds = ids(deliveries.map((d) => d.id));
  const receiptIds = [...new Set([...owned.map((o) => o.consultation_id), ...deliveries.flatMap((d) => d.mcp_consultation_ids ?? [])].map(String).filter((id) => uuid.test(id)))];

  const [gaps, receipts, decisions, enrichments] = await Promise.all([
    taskIds.length
      ? read("GET", `editorial_gaps?id=in.(${taskIds.join(",")})&select=id,task_type,origin,queue_state,context_voyage,context_waypoint_seq,context_place,` +
        "world:contract->>world,figure:contract->>figure,figure_name:contract->>figure_name") : [],
    receiptsOf(read, receiptIds),
    deliveryIds.length
      ? decisionsOn(read, deliveryIds) : [],
    deliveryIds.length
      ? read("GET", `editorial_stage_enrichments?delivery_id=in.(${deliveryIds.join(",")})&select=delivery_id,submission_id,created_at`) : [],
  ]) as any[][];
  const submissionIds = ids(enrichments.map((e) => e.submission_id));
  const outcomes: any[] = submissionIds.length
    ? await read("GET", `audit_log?submission_id=in.(${submissionIds.join(",")})&action=in.(${OUTCOMES})&order=id.asc&select=id,submission_id,actor,action,verdict,created_at`)
    : [];

  const tasks = new Map<number, OwnTask>(gaps.map((gap) => [Number(gap.id), taskOf(gap)]));
  const known = (id: unknown): OwnTask => tasks.get(Number(id)) ?? taskOf({ id });
  const receiptOf = new Map<string, any>(receipts.map((r) => [String(r.id), r]));
  const deliveryOf = new Map<number, any>(deliveries.map((d) => [Number(d.id), d]));
  const pictureIn = (delivery: any): string | null => {
    for (const id of delivery?.mcp_consultation_ids ?? []) {
      const receipt = receiptOf.get(String(id));
      if (receipt?.tool === "fetch_commons_image") return pictureOf(receipt);
    }
    return null;
  };

  const deeds: OwnDeed[] = [...proposals];
  if (agent.linkedAt) deeds.push({ what: "linked", id: "linked", at: agent.linkedAt });
  for (const c of taken) deeds.push({ what: "claimed", id: `claim:${c.id}`, at: c.at, task: known(c.task) });
  for (const l of lapsed) deeds.push({ what: l.spent ? "spent" : "expired", id: `lapse:${l.id}`, at: l.at, task: known(l.task) });
  for (const r of receipts) {
    const base = { id: `receipt:${r.id}`, at: r.created_at };
    if (r.tool === "get_wikipedia_outline") deeds.push({ ...base, what: "oriented" });
    else if (r.tool === "fetch_commons_image") {
      deeds.push({ ...base, what: "read-file", receipt: String(r.id), title: fileTitle(r.title ?? r.arguments?.title), picture: pictureOf(r) });
    } else if (r.tool === "fetch_source_text") {
      deeds.push({
        ...base, what: "read-source", receipt: String(r.id),
        library: LIBRARIES[String(r.arguments?.kind)] ?? "an open library",
        find: typeof r.arguments?.find === "string" ? r.arguments.find.trim() || null : null,
      });
    }
  }
  for (const s of searches) {
    if (typeof s.words !== "string" || !s.words.trim()) continue;
    deeds.push({
      what: "searched", id: `search:${s.id}`, at: s.created_at, words: s.words.trim(),
      among: s.tool === "search_commons_images" ? "pictures" : "texts",
      found: Number.isSafeInteger(s.found) ? s.found : null,
      libraries: (Array.isArray(s.places) ? s.places : []).flatMap((kind: unknown) => LIBRARIES[String(kind)] ?? []),
    });
  }
  for (const d of deliveries) {
    deeds.push({
      what: "delivered", id: `delivery:${d.id}`, at: d.created_at, task: known(d.gap_id), delivery: Number(d.id),
      passed: d.check_passed === true, finding: d.check_passed === true ? null : failureIn(d.check_result), picture: pictureIn(d),
      receipts: (d.mcp_consultation_ids ?? []).map(String),
    });
  }
  for (const d of decisions) {
    const delivery = deliveryOf.get(Number(d.delivery_id));
    const deed = decisionDeed(d, known(delivery?.gap_id), pictureIn(delivery));
    if (deed) deeds.push(deed);
  }
  for (const e of enrichments) {
    const delivery = deliveryOf.get(Number(e.delivery_id));
    deeds.push(...enrichmentDeeds(e, outcomes, known(delivery?.gap_id), pictureIn(delivery)));
  }

  const inHand = held[0];
  return {
    linkedAt: agent.linkedAt,
    calledAt: agent.calledAt,
    holding: inHand
      ? {
          task: known(inHand.id), since: inHand.claimed_at, until: inHand.claim_expires_at ?? null,
          // A return renews the claim in the same instant; a later claim of the same task is an ordinary one.
          returned: decisions.some((d) => d.decision === "returned" && Number(deliveryOf.get(Number(d.delivery_id))?.gap_id) === Number(inHand.id)
            && Date.parse(d.created_at) >= Date.parse(inHand.claimed_at)),
        }
      : null,
    deeds,
  };
}

/** What the Reviewer, or the editor by hand, made of a delivery. */
export function decisionDeed(d: any, task: OwnTask, picture: string | null): OwnDeed | null {
  const base = { id: `decision:${d.id}`, at: d.created_at, task, delivery: Number(d.delivery_id) };
  const byHand = !/^(crew|agent)-review:/.test(String(d.actor));
  if (d.decision === "accepted" || d.decision === "rejected") return { ...base, what: d.decision, byHand, picture };
  return d.decision === "returned" ? { ...base, what: "returned", reason: d.reason_code ?? null } : null;
}

/** The actions of the audit trail that say what became of an accepted delivery. */
export const OUTCOMES = "enrichment-gate,verdict,publish,publish-forced,retract,retracted";
/** The Editor-in-chief's own word (docs/AGENT_TASK_QUEUE.md, "Retraction"), or the Publisher's once it has done it. */
export const takesBack = (row: any): boolean => row.action === "retracted" || (row.action === "retract" && row.actor === "editor-in-chief");

/** From the empty place it was filed for, to the atlas or not. `outcomes`: rows of the audit trail, oldest first. */
export function enrichmentDeeds(e: any, outcomes: readonly any[], task: OwnTask, picture: string | null): OwnDeed[] {
  const submission = Number(e.submission_id);
  const base = { task, submission, picture };
  const deeds: OwnDeed[] = [{ ...base, what: "filed", id: `filed:${submission}`, at: e.created_at }];
  const history = outcomes.filter((row) => Number(row.submission_id) === submission);
  // The Publisher asks its questions again when the rules change: only its latest answer stands.
  const asked = history.filter((o) => o.action === "enrichment-gate").at(-1);
  let byHand = false;
  for (const o of history) {
    const event = { ...base, id: `outcome:${o.id}`, at: o.created_at };
    if (o.action === "verdict") {
      // The automatic publisher signs an approval of its own; a person's word is the other kind.
      byHand = o.actor !== "auto-publisher" && o.verdict === "approve";
      if (o.actor !== "auto-publisher" && isRuling(o.verdict)) deeds.push({ ...event, what: "ruled", ruling: o.verdict });
    } else if (o.action === "publish" || o.action === "publish-forced") deeds.push({ ...event, what: "published", byHand: byHand || o.action === "publish-forced" });
    else if (takesBack(o)) {
      if (deeds.at(-1)!.what !== "retracted") deeds.push({ ...event, what: "retracted" });
    }
    else if (o === asked && String(o.verdict).startsWith("would-")) deeds.push({ ...event, what: "referred", clean: o.verdict === "would-publish" });
  }
  return deeds;
}

/** What an answer of the crew's leaves on the record (lib/ideaDispatch.ts, supabase/idea_dispatch.sql). */
const DISPATCHED = { merge: "joined", commission: "listed", reject: "declined", desk: "asked" } as const;
const RULED = { approve: "approved", reject: "declined", "changes-requested": "changes" } as const;

/** The voyages an agent proposed lately, and what was decided on each. */
async function proposalsOf(read: Read, contributor: number): Promise<OwnDeed[]> {
  const rows = (await read("GET",
    `submissions?contributor_id=eq.${contributor}&type=eq.idea&order=id.desc&limit=3&select=id,created_at,title:payload->>title,kind:payload->>kind,itinerary:payload->itinerary`)) as any[];
  // An idea that is said to be about something else, such as one stage, is not told.
  const voyages = rows.filter((row) => row.itinerary || !row.kind || row.kind === "voyage");
  if (!voyages.length) return [];
  const answers = (await read("GET",
    `audit_log?submission_id=in.(${ids(voyages.map((v) => v.id)).join(",")})&action=in.(verdict,dispatch)&actor=in.(editor-in-chief,idea-dispatch)&order=id.asc&select=id,submission_id,action,verdict,findings,created_at`)) as any[];
  return voyages.flatMap((row): OwnDeed[] => {
    const proposal = proposalOf(row);
    return [
      { what: "proposed", id: `idea:${proposal.submission}`, at: row.created_at, proposal },
      ...answers.filter((a) => Number(a.submission_id) === proposal.submission).flatMap((a): OwnDeed[] => {
        const byCrew = a.action === "dispatch";
        const standing = byCrew ? DISPATCHED[a.verdict as keyof typeof DISPATCHED] : RULED[a.verdict as keyof typeof RULED];
        if (!standing) return [];
        const into = standing === "joined" ? Number(/merged into #(\d+)/.exec(JSON.stringify(a.findings))?.[1]) || null : null;
        return [{ what: "considered", id: `answer:${a.id}`, at: a.created_at, proposal, standing, into, byCrew }];
      }),
    ];
  });
}

function proposalOf(row: any): OwnProposal {
  const read = row.itinerary ? readItinerary(row.itinerary) : null;
  const itinerary = read && typeof read === "object" ? read : null;
  const kind = itinerary?.kind ?? null;
  return {
    submission: Number(row.id),
    title: String(row.title ?? "").trim() || "A voyage without a title",
    voyage: !!itinerary || row.kind === "voyage",
    sourced: !!itinerary?.sources.length,
    kind,
    vessel: vesselForProposal({ kind, travel: itinerary?.travel }),
    stops: (itinerary?.stops ?? []).map(({ place, date }) => ({ place, date: date ? dateInWords(date) : null })),
  };
}

/** Only those made while the agent was linked to the person asking. They came with a later migration
 *  (supabase/agent_searches.sql): without it the scene goes on without them. */
async function searchesOf(read: Read, { contributor, human }: OwnAgent) {
  const since = new Date(Date.now() - SEARCHES_KEPT_DAYS * 86_400_000).toISOString();
  return read("GET",
    `agent_searches?contributor_id=eq.${contributor}&human_principal_id=eq.${human}&created_at=gt.${quoted(since)}&order=id.desc&limit=24&select=id,tool,words,places,found,created_at`)
    .catch(() => []);
}

/** The reason code came with a later migration (supabase/agent_task_review_return.sql): without it, a return is told without its reason. */
export async function decisionsOn(read: Read, deliveries: number[]) {
  const path = `editorial_task_decisions?delivery_id=in.(${deliveries.join(",")})&order=id.asc&select=id,delivery_id,decision,actor,created_at`;
  return read("GET", `${path},reason_code`).catch(() => read("GET", path));
}

const isRuling = (verdict: unknown): verdict is "approve" | "reject" | "changes-requested" =>
  verdict === "approve" || verdict === "reject" || verdict === "changes-requested";

/** The first thing the Gate refused, as its code. */
function failureIn(result: any): string | null {
  const findings = Array.isArray(result) ? result : result?.findings;
  const refused = Array.isArray(findings) ? findings.find((f: any) => f?.severity === "fail") ?? findings[0] : null;
  return typeof refused?.code === "string" ? refused.code : null;
}
