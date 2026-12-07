import { DeskHeading } from "@/components/desk/Quarterdeck";
import {
  briefing, crewState, orderDecisions, stageCells, waited, workerLine, DECISION_LABEL,
  type DeskHomeData,
} from "@/lib/deskHome";
import "./AdminDashboard.css";
import "./DeskHome.css";

/* The desk's home. Read top to bottom it answers three questions in order:
   what waits for the editor, what is moving without them, who is doing it.
   A view only: it fetches nothing, so the specimen can render it with
   fixtures and the gated desk can render it with records. */

const ROLE: Record<string, string> = { coordinator: "Coordinator", research: "Researcher", writer: "Writer", reviewer: "Reviewer" };
const STAGE: Record<string, string> = { research: "Research", draft: "Draft", review: "Crew review" };
const CREW: Record<string, string> = { working: "Task running", ready: "Ready", paused: "Paused" };
const STAGE_HREF = "/desk?tab=content";
const UNREAD = <p className="desk-home-unread">State unavailable. This is not an empty queue.</p>;

const utc = (iso: string, options: Intl.DateTimeFormatOptions) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "time unknown" : new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(date);
};
const day = (iso: string) => utc(iso, { weekday: "long", day: "numeric", month: "long" });
const stamp = (iso: string) => `${utc(iso, { day: "numeric", month: "short" })}, ${clock(iso)}`;
const clock = (iso: string) => `${utc(iso, { hour: "2-digit", minute: "2-digit", hour12: false })} UTC`;

export function DeskHomeView({ data, now = data.checked_at, refresh, idPrefix = "desk-home" }: { data: DeskHomeData; now?: string; refresh?: () => void; idPrefix?: string }) {
  const brief = briefing(data);
  const decisions = data.decisions && orderDecisions(data.decisions);
  const gateway = data.gateway.status === "ready" ? `${data.gateway.models} ${data.gateway.models === 1 ? "model" : "models"} visible` : data.gateway.status === "not-configured" ? "not configured" : "unavailable";
  return <section className="desk-home" aria-label="Editorial desk">
    <DeskHeading eyebrow={`Terraveler · editorial desk · ${day(data.checked_at)}`} title={brief.headline}
      aside={<p className="ec-meta desk-home-checked">Checked {clock(data.checked_at)}{refresh && <> · <button type="button" className="desk-home-refresh" onClick={refresh}>check again</button></>}</p>} />
    <p className="desk-home-detail">{brief.detail}</p>
    {data.errors.length > 0 && <p className="ec-error" role="alert">Could not read: {data.errors.join(", ")}. What could be read is shown below.</p>}

    <section className="desk-home-section" aria-labelledby={`${idPrefix}-yours`}>
      <h2 id={`${idPrefix}-yours`}>Yours to decide{decisions && decisions.length > 0 && <span className="desk-home-count">{decisions.length}</span>}</h2>
      {decisions === null ? UNREAD : decisions.length === 0
        ? <p className="desk-home-empty">No decision is waiting. Verdicts, appeals, drafts to read, deliveries the crew could not settle and source proposals appear here, oldest first.</p>
        : <ol className="desk-queue">{decisions.map(d => <li className="desk-queue-row" key={d.id} data-kind={d.kind}>
          <p className="desk-queue-kind"><span>{DECISION_LABEL[d.kind]}</span>{d.waiting_since && <span className="desk-queue-age">{waited(d.waiting_since, now)}</span>}</p>
          <div>
            <h3 className="desk-queue-title">{d.title}</h3>
            <p className="desk-queue-question">{d.question}</p>
            <p className="ec-meta">{d.record}</p>
          </div>
          <a className="desk-btn desk-queue-action" href={d.href}>{d.action}</a>
        </li>)}</ol>}
    </section>

    <section className="desk-home-section" aria-labelledby={`${idPrefix}-works`}>
      <h2 id={`${idPrefix}-works`}>In the works<a className="desk-home-more" href={STAGE_HREF}>All content →</a></h2>
      <ol className="desk-stages">{stageCells(data).map(cell => <li key={cell.key}>
        <a className="desk-stage" data-stage={cell.key} data-asks={cell.key === "yours" && (cell.value ?? 0) > 0} href={STAGE_HREF}><b>{cell.value ?? "–"}</b><span>{cell.label}</span></a>
      </li>)}</ol>
      {data.works === null ? UNREAD : data.works.length === 0
        ? <p className="desk-home-empty">No work is in progress. An approved idea becomes a project, and the project appears here.</p>
        : <ul className="desk-works">{data.works.map(w => <li className="desk-work" key={w.id}>
          <div><h3 className="desk-work-title"><a href={w.href}>{w.title}</a></h3><p className="desk-work-next">{w.next_step}</p></div>
          <p className="desk-work-state">{w.running > 0 && <span className="ec-meta">{w.running} {w.running === 1 ? "task" : "tasks"} running · </span>}<span className="admin-record-state" data-state={w.stage === "review" ? "reviewing" : w.stage}>{STAGE[w.stage]}</span></p>
        </li>)}</ul>}
    </section>

    <section className="desk-home-section" aria-labelledby={`${idPrefix}-crew`}>
      <h2 id={`${idPrefix}-crew`}>The crew<a className="desk-home-more" href="/desk/team">Manage the crew →</a></h2>
      {data.crew === null ? UNREAD : data.crew.length === 0
        ? <p className="desk-home-empty">No agent is configured. The crew is created in Manage the crew.</p>
        : <ul className="desk-crew">{data.crew.map(member => {
          const state = crewState(member);
          return <li className="desk-crew-member" key={member.key}>
            <div>
              <h3 className="desk-crew-name">{member.name}</h3>
              <p className="ec-meta">{ROLE[member.role] ?? member.role} · {member.model} · v{member.version}</p>
              <p className="ec-meta">{member.last ? `Last result ${stamp(member.last.at)} · ${member.last.what}` : member.last === null ? "No result recorded" : "Last result could not be read"}</p>
            </div>
            <span className="desk-crew-state" data-state={state}>{CREW[state]}</span>
          </li>;
        })}</ul>}
      <p className="ec-meta desk-home-platform">Limen: {gateway} · work requests {data.execution_configured ? "enabled" : "disabled"} · {workerLine(data.workers, now)}. A heartbeat says a worker looked at the queue; a running task records a lease, not a live check.</p>
    </section>
  </section>;
}
