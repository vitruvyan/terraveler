"use client";
import { useState } from "react";

type Dropped = { kind: string; id: string; reason: string };
type Report = {
  target_voyage: string; review_verdict: string | null; review_issues: string[]; plates_review_verdict: string | null;
  included: { waypoints: number; paragraphs: number; references: number; plates: number };
  stops: { seq: number; place: string; arrival_date: string; source: string }[];
  dropped: Dropped[]; gate_failures: string[];
};
type Outcome = { status?: "dry-run" | "created" | "duplicate"; report?: Report | null; submission_id?: number | null; warning?: string; error?: string; code?: string };
const VERDICTS: Record<string, string> = { "ready-for-editor": "Revisione degli agenti completata, nessun rilievo", "changes-requested": "I revisori hanno chiesto modifiche", blocked: "I revisori hanno segnalato un blocco" };
const KINDS: Record<string, string> = { waypoint: "Tappa", paragraph: "Paragrafo", reference: "Fonte", plate: "Tavola" };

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
      if (!response.ok) { setOut(data.report ? data : null); throw new Error(data.error || "Operazione non riuscita. Riprova."); }
      setOut(data);
    } catch (e) { setError(e instanceof Error ? e.message : "Il compilatore non è raggiungibile. Riprova."); }
    finally { setBusy(false); }
  }
  const report = out?.report ?? null;
  const verdict = report?.review_verdict ?? null;
  const needsAck = report !== null && verdict !== "ready-for-editor";
  const done = out?.status === "created" || out?.status === "duplicate";
  return <section className="preview-compile" id="dossier-compile" aria-labelledby="compile-title">
    <h2 id="compile-title">Pubblicazione nel viaggio</h2>
    <p>Il dossier diventa un contributo di arricchimento per un viaggio già in atlante. Non viene pubblicato nulla: il contributo entra nella coda di revisione e resta in attesa della tua approvazione. Ogni fonte è verificata sulla consultazione governata; nessun testo è generato.</p>
    <button className="desk-btn" type="button" disabled={busy} onClick={() => { setOut(null); setAck(false); void call(false); }}>{busy && !report ? "Verifica in corso…" : "Prepara contributo per la pubblicazione"}</button>
    {error && <p role="alert">{error}</p>}
    {report && <div className="preview-compile-report" role="status">
      <p className="preview-citations">Viaggio di destinazione · {report.target_voyage}</p>
      {report.gate_failures.length > 0
        ? <><p><strong>Il contributo non può essere creato.</strong></p><ul>{report.gate_failures.map((f, i) => <li key={i}>{f}</li>)}</ul></>
        : <p>Entrano nel contributo: {report.included.waypoints} tappe, {report.included.paragraphs} paragrafi, {report.included.references} fonti, {report.included.plates} tavole.</p>}
      {report.stops.length > 0 && <ol className="preview-compile-stops">{report.stops.map(s => <li key={s.seq}><span>{s.seq}. {s.place}</span> <span className="preview-citations">{s.arrival_date} · {s.source}</span></li>)}</ol>}
      <p>Il Publisher inserirà queste tappe in ordine cronologico nel viaggio esistente e rinumererà le tappe successive.</p>
      {report.dropped.length > 0 && <><h3>Esclusi ({report.dropped.length})</h3><ul>{report.dropped.map((d, i) => <li key={i}><span className="preview-citations">{KINDS[d.kind] ?? d.kind} · {d.id}</span> {d.reason}</li>)}</ul></>}
      <h3>Verdetto dei revisori</h3>
      <p>{verdict ? `${VERDICTS[verdict] ?? verdict}.` : "Nessuna revisione completata registrata per questa versione."} Non è un’autorizzazione alla pubblicazione.</p>
      {report.review_issues.length > 0 && <details><summary>Rilievi dei revisori ({report.review_issues.length})</summary><ul>{report.review_issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul></details>}
      {report.gate_failures.length === 0 && !done && <>
        {needsAck && <label className="preview-compile-ack"><input type="checkbox" checked={ack} disabled={busy} onChange={e => setAck(e.target.checked)} /> Ho letto i rilievi dei revisori e voglio creare il contributo comunque.</label>}
        <button className="desk-btn desk-btn-primary" type="button" disabled={busy || (needsAck && !ack)} onClick={() => void call(true)}>{busy ? "Creazione in corso…" : "Crea contributo"}</button>
      </>}
    </div>}
    {done && out?.submission_id && <p role="status">{out.status === "duplicate" ? "Esiste già un contributo identico" : "Contributo creato"}: n. {out.submission_id}. <a href="/desk?tab=submissions&sub=needs_verdict">Apri la coda dei contributi</a> per approvarlo.</p>}
    {done && out?.warning && <p role="alert">{out.warning}</p>}
  </section>;
}
