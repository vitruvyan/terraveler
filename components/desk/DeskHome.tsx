import { deskHref } from "@/lib/deskPlaces";
import {
  briefing, coverCount, coverStart, crewState, orderDecisions, stageCells, waited, workerLine, DECISION_LABEL,
  type DeskDecision, type DeskHomeData,
} from "@/lib/deskHome";
import "./DeskHome.css";

/* The desk's home, set as the contents page of a magazine read after dark.
   Three verbs, top to bottom: Decide (what waits for the editor, as a figure
   and a numbered list), Follow (what moves without them, by stage), Crew (who
   is doing it). A view only: it fetches nothing, so the specimen can render it
   with fixtures and the gated desk can render it with records. It carries the
   night register itself, so it reads the same wherever it is mounted. */

const ROLE: Record<string, string> = { coordinator: "Coordinator", research: "Researcher", writer: "Writer", reviewer: "Reviewer" };
const CREW: Record<string, string> = { working: "Task running", ready: "Ready", paused: "Paused" };
const STAGE_NOTE: Record<string, string> = { proposed: "Ideas not yet a project.", published: "Voyages in the atlas." };
const STAGE_HREF = deskHref("voyages", "under-way", undefined, "projects");
const PLATE = { src: "/login-backgrounds/fra-mauro-map-cover.jpg", credit: "Fra Mauro, world map, c. 1450. Public domain, Wikimedia Commons.", source: "https://commons.wikimedia.org/wiki/File:FraMauroDetailedMap.jpg" };
/** Rows set on the cover. The rest stay on the page, one disclosure down. */
const COVER_ROWS = 6;
const UNREAD = <p className="desk-home-unread">State unavailable. This is not an empty queue.</p>;

const utc = (iso: string, options: Intl.DateTimeFormatOptions) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "time unknown" : new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(date);
};
const day = (iso: string) => utc(iso, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const stamp = (iso: string) => `${utc(iso, { day: "numeric", month: "short" })}, ${clock(iso)}`;
const clock = (iso: string) => `${utc(iso, { hour: "2-digit", minute: "2-digit", hour12: false })} UTC`;

function QueueRow({ d, n, now }: { d: DeskDecision; n: number; now: string }) {
  return <li className="desk-queue-row" data-kind={d.kind}>
    <span className="desk-queue-folio" aria-hidden="true">{n}</span>
    <div className="desk-queue-body">
      <h3 className="desk-queue-title">{d.title}</h3>
      <p className="desk-queue-question">{d.question}</p>
      <p className="desk-queue-meta"><span className="desk-queue-kind">{DECISION_LABEL[d.kind]}{d.waiting_since && `, ${waited(d.waiting_since, now)}`}</span> <span>{d.record}</span></p>
    </div>
    <a className="desk-queue-action" href={d.href}>{d.action}</a>
  </li>;
}

export function DeskHomeView({ data, now = data.checked_at, refresh, idPrefix = "desk-home" }: { data: DeskHomeData; now?: string; refresh?: () => void; idPrefix?: string }) {
  const brief = briefing(data);
  const count = coverCount(data);
  const decisions = data.decisions && orderDecisions(data.decisions);
  const start = decisions && coverStart(decisions, now);
  const cover = decisions?.slice(0, COVER_ROWS) ?? [];
  const rest = decisions?.slice(COVER_ROWS) ?? [];
  const gateway = data.gateway.status === "ready" ? `${data.gateway.models} ${data.gateway.models === 1 ? "model" : "models"} visible` : data.gateway.status === "not-configured" ? "not configured" : "unavailable";

  return <section className="desk-home desk-night" aria-label="Today">
    <div className="desk-cover">
      <img className="desk-cover-plate" src={PLATE.src} alt="" decoding="async" />
      <div className="desk-cover-sheet">
        <header className="desk-cover-head">
          <p className="desk-cover-masthead">The Desk</p>
          <p className="desk-cover-date">{day(data.checked_at)}<br />checked {clock(data.checked_at)}{refresh && <>, <button type="button" className="desk-home-refresh" onClick={refresh}>check again</button></>}</p>
        </header>
        {data.errors.length > 0 && <p className="ec-error desk-cover-error" role="alert">Could not read: {data.errors.join(", ")}. What could be read is shown below.</p>}

        <div className="desk-cover-columns">
          <section className="desk-cover-lead" aria-labelledby={`${idPrefix}-yours`}>
            <p className="desk-verb">Decide</p>
            <div>
              <h1 className="desk-cover-count" id={`${idPrefix}-yours`} aria-label={brief.headline}>
                <span className="desk-cover-figure" data-quiet={count.quiet} aria-hidden="true">{count.figure}</span>
                <span className="desk-cover-line" aria-hidden="true">{count.line}</span>
              </h1>
              {start?.waited && <p className="desk-cover-detail">{start.waited}</p>}
            </div>
            {start && <a className="desk-cover-go" href={start.href}>{start.label}</a>}
          </section>

          <div className="desk-cover-queue">
            {decisions === null ? UNREAD : decisions.length === 0
              ? <p className="desk-home-empty">No decision is waiting. Verdicts, appeals, drafts to read, deliveries the crew could not settle and source proposals appear here, oldest first.</p>
              : <>
                <ol className="desk-queue">{cover.map((d, i) => <QueueRow key={d.id} d={d} n={i + 1} now={now} />)}</ol>
                {rest.length > 0 && <details className="desk-queue-rest">
                  <summary>{rest.length} more, in the same order</summary>
                  <ol className="desk-queue" start={COVER_ROWS + 1}>{rest.map((d, i) => <QueueRow key={d.id} d={d} n={COVER_ROWS + i + 1} now={now} />)}</ol>
                </details>}
              </>}
            <p className="desk-cover-credit"><a href={PLATE.source}>{PLATE.credit}</a></p>
          </div>
        </div>
      </div>
    </div>

    <section className="desk-band" aria-labelledby={`${idPrefix}-works`}>
      <div className="desk-band-head">
        <h2 className="desk-verb" id={`${idPrefix}-works`}>Follow</h2>
        <p>{brief.detail}</p>
      </div>
      <ol className="desk-board">{stageCells(data).filter(cell => cell.key !== "yours").map(cell => {
        const works = data.works?.filter(w => w.stage === cell.key) ?? [];
        return <li className="desk-board-col" key={cell.key} data-stage={cell.key}>
          <h3><a className="desk-board-head" href={STAGE_HREF}><b>{cell.value ?? "–"}</b><span>{cell.label}</span></a></h3>
          {works.map(w => <a className="desk-card" key={w.id} href={w.href}>
            <span className="desk-card-title">{w.title}</span>
            <span className="desk-card-next">{w.next_step}</span>
            {w.running > 0 && <span className="desk-card-running">{w.running} {w.running === 1 ? "task" : "tasks"} running</span>}
          </a>)}
          {STAGE_NOTE[cell.key] && <p className="desk-board-note">{STAGE_NOTE[cell.key]}</p>}
        </li>;
      })}</ol>
      {data.works === null ? UNREAD : data.works.length === 0 && <p className="desk-home-empty">No work is in progress. An approved idea becomes a project, and the project appears here.</p>}
    </section>

    <section className="desk-band desk-band-crew" aria-labelledby={`${idPrefix}-crew`}>
      <div className="desk-band-head">
        <h2 className="desk-verb" id={`${idPrefix}-crew`}>Crew</h2>
        <a href={deskHref("crew")}>Manage the crew</a>
      </div>
      {data.crew === null ? UNREAD : data.crew.length === 0
        ? <p className="desk-home-empty">No agent is configured. The crew is created in Manage the crew.</p>
        : <ul className="desk-crew">{data.crew.map(member => {
          const state = crewState(member);
          return <li className="desk-crew-member" key={member.key}>
            <span className="desk-crew-initial" aria-hidden="true">{member.name.trim().charAt(0).toUpperCase()}</span>
            <h3 className="desk-crew-name">{member.name}</h3>
            <p className="ec-meta">{ROLE[member.role] ?? member.role} · {member.model} · v{member.version}</p>
            <p className="ec-meta">{member.last ? `Last result ${stamp(member.last.at)} · ${member.last.what}` : member.last === null ? "No result recorded" : "Last result could not be read"}</p>
            <span className="desk-crew-state" data-state={state}>{CREW[state]}</span>
          </li>;
        })}</ul>}
      <p className="ec-meta desk-home-platform">Limen: {gateway} · work requests {data.execution_configured ? "enabled" : "disabled"} · {workerLine(data.workers, now)}. A heartbeat says a worker looked at the queue; a running task records a lease, not a live check.</p>
    </section>
  </section>;
}
