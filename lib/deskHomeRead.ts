import { ATLAS } from "@/lib/voyages";
import { dataApi, dataRpc } from "@/lib/deskAuth";
import { shapeWorkers } from "@/lib/deskTaskLedger";
import { hasEscalateFinding, isEditorialAnnotation } from "@/lib/deskEscalation";
import { editorialTitleFromAudit } from "@/lib/editorActions";
import { readEditorialProjects, editorialExecution } from "@/lib/editorialProjects";
import { teamModelCatalogue } from "@/lib/editorialTeam";
import { deskMapsOn } from "@/lib/agentCapabilities";
import { NO_TABLE, waitingMaps } from "@/lib/mapDeliveries";
import { worldsLinked } from "@/lib/worldLink";
import type { WorldNote } from "@/lib/worldSync";
import type { DeskCrewMember, DeskDecision, DeskHomeData, DeskWork, WorkStage } from "@/lib/deskHome";

/* The desk's home, read from the records. Read-only and server-side: it uses
   the same projections the desk's own sections read, so it adds no route and
   no write. Every projection is independent — one that fails is reported as
   unread and the rest of the page is still shown. A decision queue that is
   only partly read is not shown as a queue at all: a short list would read as
   "this is everything". */

type Read = (method: string, path: string) => Promise<any>;
type Rpc = (name: string, args: Record<string, unknown>) => Promise<any>;

const PROJECTS = "/desk/projects";
const WORKSPACE = "/desk?tab=workspace";
const SOURCES = "/desk?tab=sources&sub=pending";
/** Where a held task is released by hand. */
const CLAIMS = "/desk?tab=waypoints";
const STAGE: Record<string, WorkStage> = { researching: "research", writing: "draft", reviewing: "review" };
/** Statuses read for the queue: the two that are the editor's by rule, and the two a Curator may escalate. */
const QUEUE_STATUSES = ["appealed", "human-review", "submitted", "peer-review"];

async function rows(path: string, read: Read) {
  const all: any[] = [];
  while (all.length < 20000) {
    const page = await read("GET", `${path}&limit=500&offset=${all.length}`);
    if (!Array.isArray(page)) throw Error("Invalid desk response");
    if (!page.length) return all;
    all.push(...page);
  }
  throw Error("Desk inspection limit exceeded");
}

const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
const host = (url: unknown) => { try { return new URL(String(url)).hostname.replace(/^www\./, ""); } catch { return text(url) ?? "Unknown host"; } };

async function readSubmissions(read: Read) {
  const subs = await rows(`submissions?status=in.(${QUEUE_STATUSES.join(",")})&select=id,type,target_voyage,status,created_at,contributor_id,title:payload->>title,kind:payload->>kind,meta_title:payload->meta->>title&order=id.asc`, read);
  if (!subs.length) return { decisions: [] as DeskDecision[], proposed: 0 };
  const ids = subs.map(s => s.id).join(",");
  const [audit, contributors] = await Promise.all([
    rows(`audit_log?submission_id=in.(${ids})&select=id,submission_id,actor,action,findings,created_at&order=id.asc`, read),
    rows("contributors?select=id,handle&order=id.asc", read),
  ]);
  const handle = new Map<number, string>(contributors.map(c => [c.id, c.handle]));
  const decisions: DeskDecision[] = [];
  let proposed = 0;
  for (const s of subs) {
    const log = audit.filter(a => a.submission_id === s.id);
    const substantive = log.filter(a => !isEditorialAnnotation(a.action));
    const escalated = substantive.length > 0 && hasEscalateFinding(substantive[substantive.length - 1].findings);
    const title = editorialTitleFromAudit(log, "submission", s.id).title ?? text(s.title) ?? text(s.meta_title) ?? text(s.target_voyage) ?? `Submission #${s.id}`;
    const type = text(s.type) ?? "contribution";
    const who = handle.get(s.contributor_id) ?? "unknown contributor";
    const base = { id: `submission-${s.id}`, title, href: WORKSPACE };
    if (s.status === "appealed") decisions.push({ ...base, kind: "appeal", action: "Read the appeal",
      waiting_since: text(log[log.length - 1]?.created_at) ?? text(s.created_at) ?? "",
      question: "A contributor appeals a verdict. Under the Carta an appeal is settled by the Editor-in-chief alone.",
      record: `#${s.id} · ${type} · appealed by ${who}` });
    else if (s.status === "human-review") decisions.push({ ...base, kind: "verdict", action: "Read and rule", waiting_since: text(s.created_at) ?? "",
      question: s.kind === "world" ? "Somebody asks to draw an imaginary world. They send a first stop only if you say yes." : type === "idea" ? "An idea. It becomes a project only if you approve it." : `A contribution of type ${type} that skips crew review and waits for your verdict.`,
      record: `#${s.id} · ${type} · ${who}` });
    else if (escalated) decisions.push({ ...base, kind: "verdict", action: "Read the finding",
      waiting_since: text(substantive[substantive.length - 1]?.created_at) ?? text(s.created_at) ?? "",
      question: "The Curator escalated this contribution: one of its findings asks for a human reading.",
      record: `#${s.id} · ${type} · ${who} · ${s.status}, escalated` });
    else proposed += 1;
  }
  return { decisions, proposed };
}

async function readSourceProposals(read: Read): Promise<DeskDecision[]> {
  const pending = await rows("source_proposals?status=eq.submitted&select=id,target_url,created_at,proposed_by_actor_type,proposed_by_actor_id,source_proposal_intents(timestamp)&order=id.asc", read);
  return pending.map(p => {
    const first = (Array.isArray(p.source_proposal_intents) ? p.source_proposal_intents : []).map((i: any) => text(i?.timestamp)).filter(Boolean).sort()[0];
    return { kind: "source" as const, id: `source-${p.id}`, title: host(p.target_url), waiting_since: text(p.created_at) ?? first ?? "", href: SOURCES, action: "Review the scope",
      question: "A proposal to trust this host. Approving it rules on the whole host, not on the one address that was proposed.",
      record: `proposal #${p.id} · ${text(p.target_url) ?? "no address"} · suggested by ${p.proposed_by_actor_type === "agent" ? "agent" : "human"} #${p.proposed_by_actor_id}` };
  });
}

/* The typed-task queue, read through the Desk's ledger: only the tasks the
   ledger itself marks as needing the editor, with its own reason. The ledger
   carries ids, enums, timestamps and handles; nothing an agent wrote. */
const LEDGER_LIMIT = 200;
const TASK: Record<string, { kind: DeskDecision["kind"]; action: string; question: string }> = {
  flagged_instruction: { kind: "delivery", action: "Read the delivery",
    question: "This delivery, or a review of it, carries text that reads like an instruction. No agent may accept it; only you can." },
  unverifiable_three_rounds: { kind: "delivery", action: "Read the delivery",
    question: "Three crew reviews could not verify this delivery against its source. It waits for a human reading." },
  review_needs_desk: { kind: "delivery", action: "Read the delivery",
    question: "The crew could not verify this delivery and its agent did not correct it (out of returns, or out of time), or no reviewer was left to check it. It waits for a human reading." },
  returned_twice: { kind: "returned", action: "Reword or withdraw",
    question: "Work on this question has been returned twice. The task itself may be the problem." },
  claim_past_ttl: { kind: "claim", action: "Release the claim",
    question: "The claim on this task has run past its time and has not been released." },
  offer_expired_no_taker: { kind: "offer", action: "Reassign the task",
    question: "The offer lapsed and nobody took the task." },
};
const who = (actor: any) => actor?.handle ? `${actor.handle} (${actor.kind ?? "unknown"})` : null;

export function ledgerDecision(t: any): DeskDecision | null {
  const rule = TASK[t?.needs_editor_reason];
  if (!rule) return null;
  const since = rule.kind === "delivery" ? t.review?.reviewed_at ?? t.delivery?.delivered_at
    : rule.kind === "returned" ? t.delivery?.delivered_at
    : rule.kind === "claim" ? t.lease_expires_at : t.offer_expires_at;
  const where = [text(t.voyage?.slug), t.waypoint?.seq != null ? `stop ${t.waypoint.seq}` : null, text(t.waypoint?.place)].filter(Boolean).join(" · ");
  const holder = rule.kind === "delivery" || rule.kind === "returned" ? who(t.delivery?.by) && `delivered by ${who(t.delivery.by)}`
    : rule.kind === "claim" ? who(t.claimed_by) && `claimed by ${who(t.claimed_by)}` : who(t.offered_to) && `offered to ${who(t.offered_to)}`;
  const more = Array.isArray(t.needs_editor_reasons) ? t.needs_editor_reasons.slice(1) : [];
  return { kind: rule.kind, id: `task-${t.id}`, title: text(t.title) ?? `${t.task_type} task #${t.id}`, href: rule.kind === "claim" ? CLAIMS : PROJECTS, action: rule.action,
    question: rule.question, waiting_since: text(since) ?? text(t.created_at) ?? "",
    record: [`task #${t.id}`, t.task_type, where, t.state, holder, ...more].filter(Boolean).join(" · ") };
}

async function readLedger(rpc: Rpc): Promise<DeskDecision[]> {
  const ledger = await rpc("desk_task_ledger", { p_state: null, p_needs_editor: true, p_limit: LEDGER_LIMIT, p_cursor: null });
  if (!ledger || ledger.error || !Array.isArray(ledger.tasks)) throw Error("Invalid ledger response");
  /* A page that is not the whole answer would read as the whole answer. */
  if (ledger.next_cursor != null) throw Error("More tasks need the editor than one read returns");
  return ledger.tasks.flatMap((t: any) => { const d = ledgerDecision(t); return d ? [d] : []; });
}

async function readMaps(read: Read): Promise<DeskDecision[]> {
  if (!deskMapsOn()) return [];
  const [maps, states] = await Promise.all([waitingMaps(read), worldsLinked() ? read("GET", "world_state?select=world,notes,checked_at").catch((e: unknown) => { if (NO_TABLE.test(String(e))) return []; throw e; }) : []]);
  const notes = (states ?? []).flatMap((s: any): DeskDecision[] => (s.notes as WorldNote[]).filter(n => n.you).map((n, i) => ({ kind: "map", id: `world-${s.world}-${i}`,
    title: n.pull ? `Proposal ${n.pull} for ${s.world}` : `The repository of ${s.world}`, waiting_since: s.checked_at, href: `/desk/worlds/${s.world}`,
    action: "See what happened", question: n.text, record: "what readers see has not changed" })));
  return [...notes, ...maps.map((m): DeskDecision => ({ kind: "map", id: `map-${m.id}`, title: m.from ? `${m.title}, ${m.from}` : m.title, waiting_since: m.created_at, href: `/desk/maps/${m.id}`,
    action: m.kind === "sample" ? "Look at the first stop" : "Look at the map",
    question: m.kind === "sample" ? "The first stop of an imaginary world. Its author paints the rest only if you accept it."
      : "The map of an imaginary world. It enters Terraveler only if you accept it.",
    record: `map #${m.id} · ${m.kind === "sample" ? "first stop" : "whole map"} · ${m.handle ?? "unknown contributor"}${m.seen ? " · changed since you last looked" : ""}` }))];
}

/** The home page's data. `read`, `catalogue` and `rpc` are injectable so the projection can be tested without a backend. */
export async function readDeskHome(read: Read = dataApi, catalogue = teamModelCatalogue, rpc: Rpc = dataRpc): Promise<DeskHomeData> {
  const outcomes = await Promise.allSettled([
    readEditorialProjects(read),
    rows("editorial_specialist_agents_current?select=agent_key,name,role,model,enabled,version&order=agent_key.asc", read),
    rows("editorial_results?select=id,task_id,created_at&order=id.desc", read),
    readSubmissions(read),
    readSourceProposals(read),
    catalogue(),
    rows("editorial_pipeline_runs?select=id,topic_id,state_changed_at&order=id.desc", read),
    readLedger(rpc),
    rpc("desk_worker_health", {}).then(shapeWorkers).then(w => { if (w === null) throw Error("Invalid heartbeat response"); return w; }),
    readMaps(read),
  ]);
  const LABELS = ["Projects", "Agent registry", "Agent results", "Submissions", "Source proposals", "Limen catalogue", "Stage dates", "Task ledger", "Worker heartbeat", "Delivered maps"];
  const value = (i: number): any => outcomes[i].status === "fulfilled" ? (outcomes[i] as PromiseFulfilledResult<any>).value : null;
  const errors = outcomes.flatMap((o, i) => o.status === "rejected" ? [LABELS[i]] : []);
  const projects: any[] | null = value(0), agents: any[] | null = value(1), results: any[] | null = value(2), gateway = value(5);
  const submissions: { decisions: DeskDecision[]; proposed: number } | null = value(3);
  const sources: DeskDecision[] | null = value(4);
  const tasks: DeskDecision[] | null = value(7);
  const maps: DeskDecision[] | null = value(9);
  /* When the project entered its present stage: the latest run of each topic, newest first. */
  const stageAt = new Map<number, string>();
  for (const run of (value(6) as any[] | null) ?? []) if (!stageAt.has(run.topic_id) && text(run.state_changed_at)) stageAt.set(run.topic_id, run.state_changed_at);

  /* Results carry only a task id; the projects projection knows which topic and which agent a task belongs to. */
  const taskOf = new Map<number, { topic: number; title: string; role: string; agent_key: string | null; agent_name: string | null }>();
  for (const p of projects ?? []) for (const t of p.tasks) taskOf.set(t.id, { topic: p.id, title: p.title, role: t.role, agent_key: t.assignment?.agent_key ?? null, agent_name: t.agent?.name ?? null });
  const lastDraft = (topic: number) => results?.find(r => { const t = taskOf.get(r.task_id); return t?.topic === topic && t.role === "writer"; })?.created_at;

  const works: DeskWork[] | null = projects === null ? null : projects.flatMap(p => STAGE[p.pipeline?.state] ? [{
    id: p.id, title: p.title, stage: STAGE[p.pipeline.state], next_step: p.pipeline.next_step, href: PROJECTS,
    running: p.tasks.filter((t: any) => t.state === "running").length }] : []);

  const fromProjects: DeskDecision[] | null = projects === null ? null : projects.flatMap((p): DeskDecision[] => {
    const base = { id: `project-${p.id}`, title: p.title, href: PROJECTS, record: `project #${p.id} · ${p.topic_key}` };
    if (p.pipeline?.state === "awaiting-editor") return [{ ...base, kind: "draft", action: "Read the draft", waiting_since: stageAt.get(p.id) ?? text(lastDraft(p.id)) ?? "",
      question: "The crew wrote this draft and reviewed it. Nothing is public until you authorize it." }];
    if (p.pipeline?.state === "attention") return [{ ...base, kind: "blocked", action: "Inspect the blocker", waiting_since: stageAt.get(p.id) ?? "", question: p.pipeline.next_step }];
    return [];
  });
  /* Projects with no brief are one decision about the backlog, not one row each: listed singly they bury the rest. */
  const unbriefed = (projects ?? []).filter(p => !p.pipeline);
  if (fromProjects && unbriefed.length) fromProjects.push({ kind: "brief", id: "projects-without-brief", href: PROJECTS, waiting_since: "",
    action: unbriefed.length === 1 ? "Define the brief" : "Open the projects",
    title: unbriefed.length === 1 ? unbriefed[0].title : `${unbriefed.length} projects have no brief`,
    question: unbriefed.length === 1 ? "A project with no work commissioned. The crew starts only once you define the brief."
      : "No work is commissioned on these projects. The crew starts on each only once you define its brief.",
    record: unbriefed.slice(0, 8).map(p => `#${p.id} ${p.topic_key}`).join(" · ") + (unbriefed.length > 8 ? ` · and ${unbriefed.length - 8} more` : "") });

  /* Every part or none: a queue missing one of them would look complete. */
  const decisions = fromProjects && submissions && sources && tasks && maps ? [...submissions.decisions, ...fromProjects, ...tasks, ...sources, ...maps] : null;

  const crew: DeskCrewMember[] | null = agents === null ? null : agents.map(a => {
    const mine = (t: { agent_key: string | null; agent_name: string | null } | undefined) => !!t && (t.agent_key === a.agent_key || (t.agent_key === null && t.agent_name === a.name));
    const running = (projects ?? []).reduce((n, p) => n + p.tasks.filter((t: any) => t.state === "running" && mine(taskOf.get(t.id))).length, 0);
    const found = results === null || projects === null ? undefined : results.find(r => mine(taskOf.get(r.task_id)));
    return { key: a.agent_key, name: a.name, role: a.role, model: a.model, version: a.version, enabled: a.enabled === true, running,
      last: results === null || projects === null ? undefined : found ? { at: found.created_at, what: taskOf.get(found.task_id)!.title } : null };
  });

  return { checked_at: new Date().toISOString(), decisions, works, crew,
    proposed: submissions ? submissions.proposed : null, published: ATLAS.length,
    gateway: { status: gateway?.status ?? "unavailable", models: Array.isArray(gateway?.models) ? gateway.models.length : 0 },
    workers: value(8), execution_configured: editorialExecution().configured, errors };
}
