"use client";
import { deskHref } from "@/lib/deskPlaces";
import { useState } from "react";

type Dropped = { kind: string; id: string; reason: string };
type Report = {
  target_voyage: string; review_verdict: string | null; review_issues: string[]; plates_review_verdict: string | null;
  included: { waypoints: number; paragraphs: number; references: number; plates: number };
  stops: { seq: number; place: string; arrival_date: string; source: string }[];
  dropped: Dropped[]; gate_failures: string[];
};
type Outcome = { status?: "dry-run" | "created" | "duplicate"; report?: Report | null; submission_id?: number | null; warning?: string; error?: string; code?: string; tasks?: { created: number; existing: number } };
const VERDICTS: Record<string, string> = { "ready-for-editor": "Agent review complete, no issues", "changes-requested": "The reviewers requested changes", blocked: "The reviewers flagged a blocker" };
const KINDS: Record<string, string> = { waypoint: "Stop", paragraph: "Paragraph", reference: "Source", plate: "Plate" };

export default function DossierCompiler({ topicId, resultId }: { topicId: number; resultId: number }) {
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<Outcome | null>(null);
  const [error, setError] = useState("");
  const [ack, setAck] = useState(false);
  async function call(confirm: boolean) {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/desk/projects/compile", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic_id: topicId, result_id: resultId, confirm, acknowledge_review: ack }) });
      const data: Outcome = await response.json();
      if (!response.ok) { setOut(data.report ? data : null); throw new Error(data.error || "That did not work. Try again."); }
      setOut(data);
    } catch (e) { setError(e instanceof Error ? e.message : "The compiler could not be reached. Try again."); }
    finally { setBusy(false); }
  }
  const report = out?.report ?? null;
  const verdict = report?.review_verdict ?? null;
  const needsAck = report !== null && verdict !== "ready-for-editor";
  const done = out?.status === "created" || out?.status === "duplicate";
  return <section className="preview-compile" id="dossier-compile" aria-labelledby="compile-title">
    <h2 id="compile-title">Publish into the voyage</h2>
    <p>The dossier becomes an enrichment contribution to a voyage already in the atlas. Nothing is published yet: the contribution joins the review queue and waits for your approval. Every source is checked against its governed consultation; no text is generated.</p>
    <button className="desk-btn" type="button" disabled={busy} onClick={() => { setOut(null); setAck(false); void call(false); }}>{busy && !report ? "Checking…" : "Prepare contribution for publication"}</button>
    {error && <p role="alert">{error}</p>}
    {report && <div className="preview-compile-report" role="status">
      <p className="preview-citations">Target voyage · {report.target_voyage}</p>
      {report.gate_failures.length > 0
        ? <><p><strong>The contribution cannot be created.</strong></p><ul>{report.gate_failures.map((f, i) => <li key={i}>{f}</li>)}</ul></>
        : <p>Included: {report.included.waypoints} stops, {report.included.paragraphs} paragraphs, {report.included.references} sources, {report.included.plates} plates.</p>}
      {report.stops.length > 0 && <ol className="preview-compile-stops">{report.stops.map(s => <li key={s.seq}><span>{s.seq}. {s.place}</span> <span className="preview-citations">{s.arrival_date} · {s.source}</span></li>)}</ol>}
      <p>The Publisher will insert these stops into the existing voyage in chronological order and renumber the stops that follow.</p>
      {report.dropped.length > 0 && <><h3>Left out ({report.dropped.length})</h3><ul>{report.dropped.map((d, i) => <li key={i}><span className="preview-citations">{KINDS[d.kind] ?? d.kind} · {d.id}</span> {d.reason}</li>)}</ul></>}
      <h3>Reviewers’ verdict</h3>
      <p>{verdict ? `${VERDICTS[verdict] ?? verdict}.` : "No completed review is recorded for this version."} This is not an authorization to publish.</p>
      {report.review_issues.length > 0 && <details><summary>Reviewers’ issues ({report.review_issues.length})</summary><ul>{report.review_issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul></details>}
      {report.gate_failures.length === 0 && !done && <>
        {needsAck && <label className="preview-compile-ack"><input type="checkbox" checked={ack} disabled={busy} onChange={e => setAck(e.target.checked)} /> I have read the reviewers’ issues and want to create the contribution anyway.</label>}
        <button className="desk-btn desk-btn-primary" type="button" disabled={busy || (needsAck && !ack)} onClick={() => void call(true)}>{busy ? "Creating…" : "Create contribution"}</button>
      </>}
    </div>}
    {done && out?.submission_id && <p role="status">{out.status === "duplicate" ? "An identical contribution already exists" : "Contribution created"}: #{out.submission_id}. <a href={deskHref("voyages", "needs-you")}>Open what needs you</a> to approve it.</p>}
    {done && out?.tasks && (out.tasks.created > 0 || out.tasks.existing > 0) && <p role="status">{out.tasks.created > 0 && `${out.tasks.created} source search ${out.tasks.created === 1 ? "task was" : "tasks were"} opened for stops the dossier could not source.`}{out.tasks.created > 0 && out.tasks.existing > 0 && " "}{out.tasks.existing > 0 && `${out.tasks.existing} ${out.tasks.existing === 1 ? "was" : "were"} already open.`} Agents can claim them; follow them in the project’s task queue.</p>}
    {done && out?.warning && <p role="alert">{out.warning}</p>}
  </section>;
}
