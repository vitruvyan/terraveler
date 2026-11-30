import type { DeskSubmission } from "@/lib/deskPresentation";

/* An idea's triage verdict (docs/AGENT_TASK_QUEUE.md section 10). The reasons are
 * server-authored codes and English text, never the proposer's own words; the
 * deterministic checks sit below, shut, because the record is for inspecting and
 * the sentence above it is what the editor decides from. */
const OUTCOME: Record<string, string> = { accepted: "Accepted", rejected: "Rejected", needs_sources: "Needs sources" };

export default function TriageCard({ triage }: { triage: NonNullable<DeskSubmission["triage"]> }) {
  const reason = triage.reasons.map(r => r[2]).join(" ");
  return <section className="tq-triage" aria-label="Proposal triage">
    <p><strong>Triaged by {triage.triager}: {OUTCOME[triage.outcome] ?? triage.outcome}</strong> — {reason || "no reason recorded"}</p>
    <details><summary>Deterministic checks ({triage.reasons.length})</summary>
      <ul>{triage.reasons.map((r, i) => <li key={i}><code className="dk-id">{r[1]}</code> <span className="ec-meta">{r[0]}</span> {r[2]}</li>)}</ul>
      <pre className="ec-meta">{JSON.stringify(triage.checks, null, 2)}</pre>
    </details>
  </section>;
}
