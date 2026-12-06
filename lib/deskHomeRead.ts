import { ATLAS } from "@/lib/voyages";
import { dataApi } from "@/lib/deskAuth";
import { hasEscalateFinding, isEditorialAnnotation } from "@/lib/deskEscalation";
import { editorialTitleFromAudit } from "@/lib/editorActions";
import { readEditorialProjects, editorialExecution } from "@/lib/editorialProjects";
import { teamModelCatalogue } from "@/lib/editorialTeam";
import type { DeskCrewMember, DeskDecision, DeskHomeData, DeskWork, WorkStage } from "@/lib/deskHome";

/* The desk's home, read from the records. Read-only and server-side: it uses
   the same projections the desk's own sections read, so it adds no route and
   no write. Every projection is independent — one that fails is reported as
   unread and the rest of the page is still shown. A decision queue that is
   only partly read is not shown as a queue at all: a short list would read as
   "this is everything". */

type Read = (method: string, path: string) => Promise<any>;

const PROJECTS = "/desk/projects";
const WORKSPACE = "/desk?tab=workspace";
const SOURCES = "/desk?tab=sources&sub=pending";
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
  const subs = await rows(`submissions?status=in.(${QUEUE_STATUSES.join(",")})&select=id,type,target_voyage,status,created_at,contributor_id,title:payload->>title,meta_title:payload->meta->>title&order=id.asc`, read);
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
      question: type === "idea" ? "An idea. It becomes a project only if you approve it." : `A contribution of type ${type} that skips peer review and waits for your verdict.`,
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
  const pending = await rows("source_proposals?status=eq.submitted&select=id,target_url,proposed_by_actor_type,proposed_by_actor_id,source_proposal_intents(timestamp)&order=id.asc", read);
  return pending.map(p => {
    const first = (Array.isArray(p.source_proposal_intents) ? p.source_proposal_intents : []).map((i: any) => text(i?.timestamp)).filter(Boolean).sort()[0];
    return { kind: "source" as const, id: `source-${p.id}`, title: host(p.target_url), waiting_since: first ?? "", href: SOURCES, action: "Review the scope",
      question: "A proposal to trust this host. Approving it rules on the whole host, not on the one address that was proposed.",
      record: `proposal #${p.id} · ${text(p.target_url) ?? "no address"} · suggested by ${p.proposed_by_actor_type === "agent" ? "agent" : "human"} #${p.proposed_by_actor_id}` };
  });
}

/** The home page's data. `read` and `catalogue` are injectable so the projection can be tested without a backend. */
export async function readDeskHome(read: Read = dataApi, catalogue = teamModelCatalogue): Promise<DeskHomeData> {
  const outcomes = await Promise.allSettled([
    readEditorialProjects(read),
    rows("editorial_specialist_agents_current?select=agent_key,name,role,model,enabled,version&order=agent_key.asc", read),
    rows("editorial_results?select=id,task_id,created_at&order=id.desc", read),
    readSubmissions(read),
    readSourceProposals(read),
    catalogue(),
  ]);
  const LABELS = ["Projects", "Agent registry", "Agent results", "Submissions", "Source proposals", "Limen catalogue"];
  const value = (i: number): any => outcomes[i].status === "fulfilled" ? (outcomes[i] as PromiseFulfilledResult<any>).value : null;
  const errors = outcomes.flatMap((o, i) => o.status === "rejected" ? [LABELS[i]] : []);
  const projects: any[] | null = value(0), agents: any[] | null = value(1), results: any[] | null = value(2), gateway = value(5);
  const submissions: { decisions: DeskDecision[]; proposed: number } | null = value(3);
  const sources: DeskDecision[] | null = value(4);

  /* Results carry only a task id; the projects projection knows which topic and which agent a task belongs to. */
  const taskOf = new Map<number, { topic: number; title: string; role: string; agent_key: string | null; agent_name: string | null }>();
  for (const p of projects ?? []) for (const t of p.tasks) taskOf.set(t.id, { topic: p.id, title: p.title, role: t.role, agent_key: t.assignment?.agent_key ?? null, agent_name: t.agent?.name ?? null });
  const lastDraft = (topic: number) => results?.find(r => { const t = taskOf.get(r.task_id); return t?.topic === topic && t.role === "writer"; })?.created_at;

  const works: DeskWork[] | null = projects === null ? null : projects.flatMap(p => STAGE[p.pipeline?.state] ? [{
    id: p.id, title: p.title, stage: STAGE[p.pipeline.state], next_step: p.pipeline.next_step, href: PROJECTS,
    running: p.tasks.filter((t: any) => t.state === "running").length }] : []);

  const fromProjects: DeskDecision[] | null = projects === null ? null : projects.flatMap((p): DeskDecision[] => {
    const base = { id: `project-${p.id}`, title: p.title, href: PROJECTS, record: `project #${p.id} · ${p.topic_key}` };
    if (p.pipeline?.state === "awaiting-editor") return [{ ...base, kind: "draft", action: "Read the draft", waiting_since: text(lastDraft(p.id)) ?? "",
      question: "The crew wrote this draft and reviewed it. Nothing is public until you authorize it." }];
    if (p.pipeline?.state === "attention") return [{ ...base, kind: "blocked", action: "Inspect the blocker", waiting_since: "", question: p.pipeline.next_step }];
    if (!p.pipeline) return [{ ...base, kind: "brief", action: "Define the brief", waiting_since: "",
      question: "A project with no work commissioned. The crew starts only once you define the brief." }];
    return [];
  });

  /* All three parts or none: a queue missing one of them would look complete. */
  const decisions = fromProjects && submissions && sources ? [...submissions.decisions, ...fromProjects, ...sources] : null;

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
    execution_configured: editorialExecution().configured, errors };
}
