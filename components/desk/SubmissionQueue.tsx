"use client";
import { ATLAS } from "@/lib/voyages";
import { useEffect, useState, type ReactNode } from "react";
import SubmissionBrief from "./SubmissionBrief";
import TriageCard from "./TriageCard";
import EnrichmentGate, { gateWord } from "./EnrichmentGate";
import { gateRecord, gateTally } from "@/lib/enrichmentGate";
import {
  appealReason,
  changesPossible,
  INTENT_TYPES,
  mayRule,
  submissionNextStep,
  submissionTitle,
  type DeskSubmission,
} from "@/lib/deskPresentation";
import { queueSummary, statusLabel, type QueueKind } from "@/lib/deskSubmissions";
import { enrichmentPreview, type EnrichmentPreview } from "@/lib/enrichmentPreview";

export type VerdictFeedback = { error?: string; needsOverride?: boolean };
export default function SubmissionQueue({
  submissions,
  loading,
  error,
  onRetry,
  onVerdict,
  busy = false,
  onSelectionChange,
  renderTools,
  head,
}: {
  /** The night desk opens the queue with its verb and figure; without it the list stands alone. */
  head?: { verb: string; queue: QueueKind };
  submissions: DeskSubmission[];
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  busy?: boolean;
  onSelectionChange?: (id: number | null) => void;
  renderTools?: (s: DeskSubmission) => ReactNode;
  onVerdict?: (
    id: number,
    verdict: string,
    note: string,
    override?: string,
  ) => Promise<VerdictFeedback>;
}) {
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [override, setOverride] = useState("");
  const [feedback, setFeedback] = useState<VerdictFeedback>({});
  const [success, setSuccess] = useState("");
  useEffect(() => {
    const sync = () => {
      const p = new URLSearchParams(window.location.search);
      setQuery(p.get("q") ?? "");
      setType(p.get("type") ?? "");
      setStatus(p.get("status") ?? "");
      const id = Number(p.get("submission"));
      setSelected(Number.isSafeInteger(id) && id > 0 ? id : null);
      onSelectionChange?.(Number.isSafeInteger(id) && id > 0 ? id : null);
      setNote("");
      setOverride("");
      setFeedback({});
    };
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [onSelectionChange]);
  function filters(q: string, t: string, st: string) {
    setQuery(q);
    setType(t);
    setStatus(st);
    const p = new URLSearchParams(window.location.search);
    for (const [k, v] of [
      ["q", q],
      ["type", t],
      ["status", st],
    ]) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    window.history.replaceState(null, "", `${window.location.pathname}?${p}`);
  }
  function open(id: number | null) {
    const p = new URLSearchParams(window.location.search);
    if (id) p.set("submission", String(id));
    else p.delete("submission");
    window.history.pushState(null, "", `${window.location.pathname}?${p}`);
    setSelected(id);
    onSelectionChange?.(id);
    setNote("");
    setOverride("");
    setFeedback({});
    setSuccess("");
  }
  async function rule(s: DeskSubmission, verdict: string) {
    if (!onVerdict) return;
    setFeedback({});
    setSuccess("");
    try {
      const result = await onVerdict(
        s.id,
        verdict,
        note,
        feedback.needsOverride ? override.trim() : undefined,
      );
      setFeedback(result);
      if (!result.error)
        setSuccess(
          verdict === "approve"
            ? isWorld(s) ? "Approval recorded. Whoever asked can now send a first stop of this map." : INTENT_TYPES.has(s.type)
              ? "Approval recorded. Nothing was created and nothing was published: an image or a quotation reaches a stage through a task or an enrichment, not through an approved idea."
              : "Your authorization was recorded. The Publisher must still publish and deploy the content."
            : "Decision recorded.",
        );
    } catch {
      setFeedback({
        error:
          "Could not save your decision. Check the current record before retrying.",
      });
    }
  }
  if (loading)
    return (
      <p className="dk-empty sq" role="status">
        Loading contributions…
      </p>
    );
  if (error)
    return (
      <div className="ec-error sq" role="alert">
        <p>{error}</p>
        <button className="desk-btn" onClick={onRetry}>
          Retry contributions
        </button>
      </div>
    );
  const s = submissions.find((v) => v.id === selected);
  if (selected && s)
    return (
      <section className="ec-detail sq" data-status={s.status}>
        <button className="desk-btn" onClick={() => open(null)}>
          ← Back to contributions
        </button>
        <h2>{submissionTitle(s)}</h2>
        {renderTools?.(s)}
        <p className="ec-meta">
          #{s.id} · {s.type} · {statusLabel(s.status)} ·{" "}
          {s.contributor?.handle ?? "Contributor not recorded"} · Carta{" "}
          {s.carta_version}
        </p>
        <p className="ec-next" role="status">
          {submissionNextStep(s)}
        </p>
        {s.status === "appealed" && (
          <section className="ec-next">
            <h3>Appeal grounds</h3>
            <p>{appealReason(s)}</p>
          </section>
        )}
        {s.triage && <TriageCard triage={s.triage} />}
        <SubmissionBrief type={s.type} payload={s.payload} stageNow={s.stage_now} />
        <EnrichmentChange preview={enrichmentPreview(s.type, s.payload)} />
        {Array.isArray(s.payload?.waypoints) && (
          <section>
            <h3>Editorial preview</h3>
            {s.payload.waypoints
              .filter((w: any) => w && typeof w === "object")
              .map((w: any, i: number) => (
                <details key={i} className="ec-stage">
                  <summary>
                    Stage {w.seq ?? i + 1} ·{" "}
                    {w.place_historical ??
                      w.place_modern ??
                      "Place not recorded"}
                  </summary>
                  <p>
                    {String(
                      w.narrative ??
                        w.description ??
                        w.summary ??
                        "Narrative not supplied in this field.",
                    )}
                  </p>
                  {(w.excerpt || w.diary_excerpt) && (
                    <blockquote>{w.excerpt ?? w.diary_excerpt}</blockquote>
                  )}
                  <p className="ec-meta">
                    Confidence: {w.confidence ?? "not recorded"} · Date:{" "}
                    {w.arrival_date ?? "not recorded"}
                  </p>
                </details>
              ))}
          </section>
        )}
        <h3>Review dossier</h3>
        <p>
          Reviews advise; you retain the publication decision. A missing review
          is not a passed check.
        </p>
        {s.reviews.length === 0 ? (
          <p className="ec-meta">No review recorded.</p>
        ) : (
          s.reviews.map((r, i) => (
            <details key={i}>
              <summary>
                {r.reviewer?.handle ?? "Reviewer not recorded"} · {r.verdict}
              </summary>
              <p className="ec-meta">
                {r.created_at}
                {r.source === "newsroom" && <> · newsroom crew{r.newsroom_verdict ? ` · ${r.newsroom_verdict}` : ""}{r.task_id != null ? ` · task #${r.task_id}` : ""}</>}
              </p>
              <ReviewFindings findings={r.findings} />
            </details>
          ))
        )}
        <EnrichmentGate gate={gateRecord(s.audit)} />
        {mayRule(s) && (
          <section className="ec-decision">
            <h3>
              {INTENT_TYPES.has(s.type)
                ? "Your editorial decision"
                : "Your publication authorization"}
            </h3>
            <p>
              {isWorld(s)
                ? "Approving lets whoever asked send a first stop of this map. It publishes nothing: every picture comes back here for your yes."
                : INTENT_TYPES.has(s.type)
                ? "Approving records this idea as accepted, and does nothing else. It creates no task and publishes nothing, even when the idea names a specific image or quotation: those reach a stage through a task or an enrichment."
                : "Authorization is recorded by the existing verdict service. Publication and deployment are separate steps."}
            </p>
            <label htmlFor="ec-note">
              Decision note (saved in the audit trail)
            </label>
            <textarea
              id="ec-note"
              className="desk-input"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              disabled={busy}
            />
            {feedback.error && (
              <p role="alert" className="ec-error">
                {feedback.error}
              </p>
            )}
            {feedback.needsOverride && (
              <label>
                Override reason (required to proceed despite the dossier)
                <textarea
                  className="desk-input"
                  value={override}
                  onChange={(e) => setOverride(e.target.value)}
                  disabled={busy}
                />
              </label>
            )}
            <div className="ec-actions">
              <button
                className="desk-btn desk-btn-primary"
                disabled={
                  busy ||
                  !onVerdict ||
                  (feedback.needsOverride && !override.trim())
                }
                onClick={() => rule(s, "approve")}
              >
                {busy
                  ? "Saving…"
                  : INTENT_TYPES.has(s.type)
                    ? "Record as accepted"
                    : feedback.needsOverride
                      ? "Authorize with recorded override"
                      : "Authorize publication"}
              </button>
              {changesPossible(s.type) && (
                <button
                  className="desk-btn"
                  disabled={busy || !onVerdict}
                  onClick={() => rule(s, "changes")}
                >
                  Request changes
                </button>
              )}
              <button
                className="desk-btn"
                disabled={busy || !onVerdict}
                onClick={() => rule(s, "reject")}
              >
                Reject
              </button>
            </div>
          </section>
        )}
        {success && (
          <p role="status" className="ec-next">
            {success}
          </p>
        )}
        <details>
          <summary>Audit trail · {s.audit.length} events</summary>
          {s.audit.map((a, i) => (
            <div key={i}>
              <p className="ec-meta">
                {a.created_at} · {a.actor} · {a.action} · {a.verdict}
              </p>
              <pre>{JSON.stringify(a.findings, null, 2)}</pre>
            </div>
          ))}
        </details>
        <details>
          <summary>Original submission record</summary>
          <pre>{JSON.stringify(s.payload, null, 2)}</pre>
        </details>
      </section>
    );
  const visible = submissions.filter(
    (s) =>
      (!type || s.type === type) &&
      (!status || s.status === status) &&
      `${submissionTitle(s)} ${s.target_voyage ?? ""} ${s.contributor?.handle ?? ""} ${s.id}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const summary = head ? queueSummary(head.queue, submissions, Date.now()) : null;
  const types = [...new Set(submissions.map((s) => s.type))];
  const tally = gateTally(submissions);
  return (
    <section className="sq">
      {head && summary && (
        <>
          <header className="sq-head">
            <div>
              <h1 className="desk-verb">{head.verb}</h1>
              <p className="sq-count">
                <span className="sq-figure" data-quiet={summary.quiet}>{summary.figure}</span>
                <span className="sq-line">{summary.line}</span>
              </p>
              {summary.detail && <p className="sq-detail">{summary.detail}</p>}
            </div>
            {onRetry && <button className="desk-btn" type="button" onClick={onRetry}>Check again</button>}
          </header>
          {summary.statuses.length > 1 && (
            <ul className="sq-states" aria-label="Show one state">
              {summary.statuses.map((st) => (
                <li key={st.key}>
                  <button type="button" data-status={st.key} aria-pressed={status === st.key} onClick={() => filters(query, type, status === st.key ? "" : st.key)}>
                    <b>{st.count}</b> {st.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {selected && (
        <p role="status">
          Submission #{selected} is not in this queue.{" "}
          <button className="desk-btn" onClick={() => open(null)}>
            Clear selection
          </button>
        </p>
      )}
      {tally && (
        <p className="sq-gate" role="status">
          <strong>{tally.published ? "Auto-publication gate" : "Auto-publication gate, shadow run"}</strong>{" "}
          {tally.line} Open one to read its checks.
        </p>
      )}
      {submissions.length > 0 && (
        <div className="sq-bar">
          <label className="sq-search">
            <span>Search title, voyage, contributor or ID</span>
            <input className="desk-input" type="search" value={query} onChange={(e) => filters(e.target.value, type, status)} />
          </label>
          {types.length > 1 && (
            <label className="sq-search sq-type">
              <span>Contribution type</span>
              <select className="desk-input" value={type} onChange={(e) => filters(query, e.target.value, status)}>
                <option value="">All types</option>
                {types.map((t) => <option key={t} value={t}>{TYPE_LABEL[t] ?? t}</option>)}
              </select>
            </label>
          )}
          {!head && (
            <label className="sq-search sq-type">
              <span>State</span>
              <select className="desk-input" value={status} onChange={(e) => filters(query, type, e.target.value)}>
                <option value="">All states</option>
                {[...new Set(submissions.map((s) => s.status))].map((t) => <option key={t} value={t}>{statusLabel(t)}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      {(query || type || status) && submissions.length > 0 && (
        <p className="ec-meta sq-showing" role="status">
          Showing {visible.length} of {submissions.length}.{" "}
          <button className="sq-clear" type="button" onClick={() => filters("", "", "")}>Show all</button>
        </p>
      )}
      {visible.length === 0 ? (
        submissions.length ? <p className="dk-empty">No matching contributions. Clear the search or filters.</p>
          : head ? null : <p className="dk-empty">No contributions in this queue.</p>
      ) : (
        <ol className="sq-list">
          {visible.map((s) => (
            <li className="sq-row" key={s.id} data-status={s.status}>
              <div className="sq-main">
                <button className="sq-title" type="button" onClick={() => open(s.id)}>
                  {rowTitle(s)}
                </button>
                <p className="ec-meta">
                  #{s.id} · {isWorld(s) ? "imaginary world to draw" : TYPE_LABEL[s.type] ?? s.type}{s.target_voyage && rowTitle(s) !== s.target_voyage ? ` · ${s.target_voyage}` : ""} ·{" "}
                  {s.contributor?.handle ?? "Contributor not recorded"} ·{" "}
                  {new Date(s.created_at).toLocaleDateString()}
                </p>
              </div>
              <div className="sq-side">
                <span className="sq-state">{statusLabel(s.status)}</span>
                <p>{submissionNextStep(s)}</p>
                {gateWord(gateRecord(s.audit)) && (
                  <p className="sq-gate-word" data-outcome={gateRecord(s.audit)?.outcome}>{gateWord(gateRecord(s.audit))}</p>
                )}
              </div>
              <button className="desk-btn sq-open" type="button" onClick={() => open(s.id)}>Open</button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/* What a reviewer found. Issues written as sentences are read as a list; any
   other recorded shape is shown as it is, and an empty record is said. */
/* A stage enrichment is a change, not an idea: one empty field, before and after. Approve publishes it. */
export function EnrichmentChange({ preview }: { preview: EnrichmentPreview | null }) {
  if (!preview) return null;
  return (
    <section>
      <h3>{preview.heading}</h3>
      {preview.image_url && <img src={preview.image_url} alt="" loading="lazy" style={{ maxWidth: "100%" }} />}
      <table>
        <thead><tr><th scope="col">Field</th><th scope="col">Now</th><th scope="col">After publication</th></tr></thead>
        <tbody>
          {preview.rows.map((r) => (
            <tr key={r.label}>
              <th scope="row">{r.label}</th>
              <td>{r.before}</td>
              <td>{r.href ? <a href={r.href} target="_blank" rel="noopener noreferrer">{r.after}</a> : r.after}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>Only an empty field is filled; nothing already published is replaced. Retraction stays possible after publication.</p>
    </section>
  );
}

export function ReviewFindings({ findings }: { findings: unknown }) {
  if (findings == null || (Array.isArray(findings) && findings.length === 0)) return <p className="ec-meta">No issue recorded.</p>;
  if (Array.isArray(findings) && findings.every((f) => typeof f === "string"))
    return <ol className="review-findings">{findings.map((f, i) => <li key={i}>{f}</li>)}</ol>;
  return <pre>{JSON.stringify(findings, null, 2)}</pre>;
}

/* A row is told apart by what it is about and what it does. A contribution
   with no title of its own takes the voyage's title rather than its slug, and
   its type is said in words; the slug stays in the machine's line. */
const VOYAGE_TITLE: ReadonlyMap<string, string> = new Map(ATLAS.map((v) => [v.slug, v.title]));
/** Somebody asks to draw an imaginary world (lib/worldProposal.ts). */
const isWorld = (s: { type: string; payload?: any }) => s.type === "idea" && s.payload?.kind === "world";
export const TYPE_LABEL: Record<string, string> = {
  idea: "idea for a voyage", "content-suggestion": "content suggestion", "feature-suggestion": "feature suggestion",
  "waypoint-enrichment": "stage added to a voyage", "new-voyage": "new voyage", "world-page": "page on a painted map", correction: "correction",
};
export function rowTitle(s: Parameters<typeof submissionTitle>[0]): string {
  const title = submissionTitle(s);
  return (title === s.target_voyage && VOYAGE_TITLE.get(title)) || title;
}
