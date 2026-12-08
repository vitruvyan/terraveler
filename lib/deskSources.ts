/** What the Sources pages open with, derived from the records already loaded for them. */
export type SourcesSub = "pending" | "dossier" | "reverify";
export type SourcesFacts = {
  pending: number;
  endpoints: { status: string; trust_mode: string | null; last_verified_at: string | null }[];
  drifts: number;
  /** Whether any check has ever left a row, whatever it found. */
  pipelineRan: boolean;
};
export type SourcesSummary = {
  verb: string; figure: string; line: string; detail: string | null; quiet: boolean;
  tabs: { key: SourcesSub; label: string; count: string }[];
};

const FLAGGED = new Set(["needs_human_review", "quarantined"]);

/** Only the proposals claim the editor. A check that never ran is said as that, never as a clean result. */
export function sourcesSummary(sub: SourcesSub, f: SourcesFacts): SourcesSummary {
  const trusted = f.endpoints.filter(e => e.trust_mode != null);
  const verified = trusted.filter(e => e.last_verified_at != null).length;
  const flagged = f.endpoints.filter(e => FLAGGED.has(e.status)).length;
  const hosts = f.endpoints.length;
  const tabs: SourcesSummary["tabs"] = [
    { key: "pending", label: "Proposals", count: String(f.pending) },
    { key: "dossier", label: "Registry", count: String(hosts) },
    { key: "reverify", label: "Checks", count: `${verified}/${trusted.length}` },
  ];
  if (sub === "pending") return {
    verb: "Proposals", figure: String(f.pending), quiet: f.pending === 0, tabs,
    line: f.pending ? `${f.pending === 1 ? "proposal waits" : "proposals wait"} for you` : "No proposal waits for you.",
    detail: f.pending ? "Your ruling applies to the whole host unless the card says otherwise." : null,
  };
  if (sub === "dossier") return {
    verb: "Registry", figure: String(trusted.length), quiet: true, tabs,
    line: trusted.length ? `${trusted.length === 1 ? "source is" : "sources are"} trusted` : "No source is trusted yet.",
    detail: hosts ? `${hosts} ${hosts === 1 ? "host" : "hosts"} on file${flagged ? `, ${flagged} flagged for review` : ""}.` : null,
  };
  return {
    verb: "Checks", figure: f.pipelineRan ? String(verified) : "0", quiet: true, tabs,
    line: !f.pipelineRan ? "No check has ever run." : `of ${trusted.length} trusted ${trusted.length === 1 ? "source carries" : "sources carry"} a recorded check`,
    detail: f.drifts ? `${f.drifts} material ${f.drifts === 1 ? "drift is" : "drifts are"} on record.` : f.pipelineRan ? "No material drift is on record." : null,
  };
}
