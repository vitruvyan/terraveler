import type { GateRecord } from "@/lib/enrichmentGate";

/* The gate's ruling on one enrichment, set beside the decision it informs.
 * The audit trail holds the same row as JSON; a verdict cannot be weighed
 * from that. The sentence is the reading voice, each check's name and code
 * the machine's. */
export default function EnrichmentGate({ gate }: { gate: GateRecord | null }) {
  if (!gate) return null;
  return (
    <section className="eg" data-outcome={gate.outcome}>
      <h3>{gate.headline}</h3>
      <p>{gate.explanation}</p>
      {gate.checks.length > 0 && (
        <ul className="eg-checks">
          {gate.checks.map((c) => (
            <li key={c.name} data-passed={c.passed}>
              <span className="eg-mark">{c.passed ? "passed" : "failed"}</span>
              <span className="eg-label">{c.label}</span>
              {c.code && <code className="eg-code">{c.code}</code>}
            </li>
          ))}
        </ul>
      )}
      <p className="ec-meta">
        Recorded {gate.at}
        {gate.mode ? ` · ${gate.mode} mode` : ""}
      </p>
    </section>
  );
}

/** One word for a queue row. */
export function gateWord(gate: GateRecord | null): string | null {
  if (!gate) return null;
  return gate.outcome === "would-publish" ? "Gate: would publish" : gate.outcome === "would-block" ? "Gate: would hold back" : "Gate: published";
}
