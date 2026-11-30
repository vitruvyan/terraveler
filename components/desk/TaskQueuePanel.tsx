import type { DeskDelivery, DeskTask, TopicTaskQueue } from "@/lib/deskTaskQueue";

/* The topic's typed task queue (docs/AGENT_TASK_QUEUE.md section 10).
 *
 * Presentational and read-only: no button here acts. The only actions the Desk
 * has are the ones that exist today (approve or reject the compiled submission,
 * retract, the source decision), so each row only LINKS to them. Everything
 * printed is a machine fact (state, id, check code, expiry), set in the machine
 * voice; no agent-typed text is shown as evidence. */

const stamp = (iso: string | null) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? `${new Date(t).toISOString().slice(0, 16).replace("T", " ")} UTC` : "—";
};

function Evidence({ deliveries }: { deliveries: DeskDelivery[] }) {
  if (!deliveries.length) return <span className="ec-meta">No delivery</span>;
  return <ul className="tq-evidence">{deliveries.map(d => <li key={d.id}>
    <span className="ec-meta">Delivery #{d.id} · {d.check_passed ? "checks passed" : "checks failed"}</span>
    {d.codes.length > 0 && <span className="tq-codes">{d.codes.map(c => <code key={c} className="dk-id">{c}</code>)}</span>}
    {d.injection_flag && <span className="tq-flag">Flagged for a human</span>}
  </li>)}</ul>;
}

function Place({ t }: { t: DeskTask }) {
  if (!t.place && t.waypoint_seq == null) return <span className="ec-meta">—</span>;
  return <>{t.waypoint_seq != null && <span className="ec-meta">Stop {t.waypoint_seq} · </span>}{t.place ?? ""}</>;
}

export function TaskQueuePanel({ queue, topicId }: { queue: TopicTaskQueue; topicId: number }) {
  if (queue.error !== undefined)
    return <section className="tq-panel" aria-labelledby={`tq-title-${topicId}`}><h3 id={`tq-title-${topicId}`}>Task queue</h3><p className="ec-error" role="alert">{queue.error}</p></section>;
  const { tasks, new_evidence } = queue;
  const human = tasks.filter(t => t.needs_human);
  const awaiting = tasks.filter(t => t.awaiting_source);
  const fallback = tasks.filter(t => t.fallback);
  return <section className="tq-panel" aria-labelledby={`tq-title-${topicId}`}>
    <h3 id={`tq-title-${topicId}`}>Task queue</h3>
    {new_evidence > 0 && <p className="ec-notice" role="status">New evidence for {new_evidence} waypoint{new_evidence === 1 ? "" : "s"} since the last compile. Compile again to see what it changes. <a className="desk-btn" href={`/desk/projects/${topicId}/preview`}>Compile again (dry run)</a></p>}
    {human.length > 0 && <div className="tq-attention" role="region" aria-label="Deliveries waiting for you">
      <h4>Waiting for you ({human.length})</h4>
      <p>These deliveries were held back because the source text matched an injection pattern. They stay here until you have looked at them; nothing moves on its own.</p>
      <ul>{human.map(t => <li key={t.id}><strong>Task #{t.id}</strong> · {t.type_label}{t.place ? ` · ${t.place}` : ""}<Evidence deliveries={t.deliveries} /></li>)}</ul>
    </div>}
    {awaiting.map(t => <p key={t.id} className="ec-notice">{`Task #${t.id}: This stop’s source is waiting for your decision: ${t.awaiting_source!.label}. Approve the item, not the whole site. `}<a href={`/desk?tab=sources&sub=pending#source-proposal-${t.awaiting_source!.proposal_id}`}>Open source proposal #{t.awaiting_source!.proposal_id}</a></p>)}
    {fallback.map(t => <p key={t.id} className="ec-meta">{`Task #${t.id}: No agent delivered within ${t.fallback!.hours ?? "the allowed number of"} hours. The next plan version will include it.`}{t.fallback!.needs_corpus_source ? " Needs a source the internal corpus does not hold." : ""}</p>)}
    {tasks.length === 0 ? <p>No tasks yet. Tasks appear here when a compile leaves a stop without a source.</p> : <div className="tq-scroll"><table className="tq-table">
      <thead><tr><th scope="col">Task</th><th scope="col">Waypoint</th><th scope="col">State</th><th scope="col">Held by</th><th scope="col">Lease ends</th><th scope="col">Evidence</th></tr></thead>
      <tbody>{tasks.map(t => <tr key={t.id}>
        <td><span className="ec-meta">#{t.id}</span> {t.type_label}</td>
        <td><Place t={t} /></td>
        <td>{t.state_label}</td>
        <td>{t.held_by ? <span className="dk-id">{t.held_by}</span> : <span className="ec-meta">—</span>}</td>
        <td><span className="ec-meta">{stamp(t.lease_ends)}</span></td>
        <td><Evidence deliveries={t.deliveries} /></td>
      </tr>)}</tbody>
    </table></div>}
  </section>;
}
