/** What a contribution queue opens with, derived from its records. */
export type QueueKind = "needs_verdict" | "peer_review" | "history" | "filtered";
type Row = { status: string; created_at: string };

const STATUS_LABEL: Record<string, string> = {
  submitted: "Submitted", "peer-review": "In crew review", "human-review": "Awaiting you", appealed: "Appealed",
  approved: "Approved", "changes-requested": "Changes requested", rejected: "Rejected", "curator-rejected": "Rejected by the curator",
};
export function statusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status;
}

/** How long the oldest record has stood, in the largest whole unit; null when no date can be read. */
export function oldestWait(rows: Row[], now: number): string | null {
  const times = rows.map(r => Date.parse(r.created_at)).filter(Number.isFinite);
  if (!times.length) return null;
  const minutes = Math.max(0, Math.floor((now - Math.min(...times)) / 60000));
  const [n, unit] = minutes >= 2880 ? [Math.floor(minutes / 1440), "days"] : minutes >= 120 ? [Math.floor(minutes / 60), "hours"] : minutes >= 2 ? [minutes, "minutes"] : [0, ""];
  return n ? `${n} ${unit}` : "less than two minutes";
}

export type QueueSummary = { figure: string; line: string; detail: string | null; quiet: boolean; statuses: { key: string; label: string; count: number }[] };

/** The figure claims the editor only where the queue is the editor's; a zero is said in words. */
export function queueSummary(kind: QueueKind, rows: Row[], now: number): QueueSummary {
  const n = rows.length, one = n === 1;
  const line = kind === "needs_verdict" ? (n ? `${one ? "decision waits" : "decisions wait"} for you` : "No decision waits for you.")
    : kind === "peer_review" ? (n ? `${one ? "contribution is" : "contributions are"} with the crew` : "Nothing is with the crew.")
    : kind === "history" ? (n ? `${one ? "contribution is" : "contributions are"} on record` : "Nothing is on record yet.")
    : (n ? `${one ? "contribution" : "contributions"} in this view` : "No contribution is in this view.");
  const wait = kind === "needs_verdict" || kind === "peer_review" ? oldestWait(rows, now) : null;
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  return {
    figure: String(n), line, quiet: n === 0 || kind !== "needs_verdict",
    detail: wait ? `The oldest has waited ${wait}.` : null,
    statuses: [...counts].map(([key, count]) => ({ key, label: statusLabel(key), count })),
  };
}

export type WorkspaceLane = "drafts" | "ready" | "published";
/** What Review & publish opens with: the drafts ready for the editor's decision. The lanes are its three figures.
 *  `undecided` is how many of the "ready" lane still need that decision: the rest are authorized and wait for the Publisher. */
export function workspaceSummary(counts: Record<WorkspaceLane, number | null>, undecided: number = counts.ready ?? 0): { figure: string; line: string; quiet: boolean; lanes: { key: WorkspaceLane; label: string; count: string }[] } {
  const ready = undecided, show = (v: number | null) => (v == null ? "—" : String(v));
  return {
    figure: String(ready), quiet: ready === 0,
    line: ready ? `${ready === 1 ? "draft is" : "drafts are"} ready for your decision` : "No draft is ready for your decision.",
    lanes: [
      { key: "drafts", label: "Proposals & drafts", count: show(counts.drafts) },
      { key: "ready", label: "To publish", count: show(counts.ready) },
      { key: "published", label: "Published", count: show(counts.published) },
    ],
  };
}
