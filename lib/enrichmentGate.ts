/**
 * The auto-publication gate's own record of a stage enrichment, made readable.
 *
 * The gate (orchestration/motus/nodes/enrichment.py) writes one audit row per
 * enrichment: action `enrichment-gate`, verdict `would-publish`, `would-block`
 * or `auto-publish`, and findings of the form ["CHECK", 0, "name:pass"] or
 * ["CHECK", 0, "name:fail:code"], followed by ["MODE", 0, "shadow" | "live"].
 * This file only reads that row. Pure; null when there is no gate row.
 */
type AuditRow = { action: string; verdict: string | null; findings: unknown; created_at: string; actor?: string };

export type GateOutcome = "would-publish" | "would-block" | "auto-publish";
export type GateCheck = { name: string; label: string; passed: boolean; code: string | null };
export type GateRecord = {
  outcome: GateOutcome;
  /** null when the row does not say: the page then claims neither. */
  mode: "shadow" | "live" | null;
  checks: GateCheck[];
  failed: number;
  headline: string;
  explanation: string;
  at: string;
};

/* What each check establishes, as a sentence that is true when it passes. A
   check this file does not know is shown under its own name, never dropped. */
const CHECK_LABEL: Record<string, string> = {
  class_allowed: "The change is of a kind the gate may publish",
  accepted_by_crew: "The crew reviewer accepted the delivery",
  no_injection_flag: "The delivered item carries no injection flag",
  stage_still_empty: "The field on the stage is still empty",
  stage_identity: "The stage is still the one the task named",
  review_image_checks: "The reviewer's image checks all passed",
  file_predates_task: "The file existed before the task did",
  plate_complete: "The plate is complete and matches the source that was read",
  span_verified: "The quotation was found word for word in the source that was read",
  fixed_edition: "The source is a fixed edition, not a page anyone can edit",
  rights_public_domain: "The source is in the public domain",
  authorize: "The database authorized the publication",
};

const OUTCOMES: GateOutcome[] = ["would-publish", "would-block", "auto-publish"];

export function gateRecord(audit: AuditRow[] | null | undefined): GateRecord | null {
  const row = [...(audit ?? [])].reverse().find((a) => a.action === "enrichment-gate");
  if (!row || !OUTCOMES.includes(row.verdict as GateOutcome)) return null;
  const outcome = row.verdict as GateOutcome;
  const findings = Array.isArray(row.findings) ? row.findings : [];
  const checks: GateCheck[] = [];
  let mode: GateRecord["mode"] = null;
  for (const f of findings) {
    if (!Array.isArray(f) || typeof f[2] !== "string") continue;
    if (f[0] === "MODE" && (f[2] === "shadow" || f[2] === "live")) mode = f[2];
    if (f[0] !== "CHECK") continue;
    const [name, result, ...rest] = f[2].split(":");
    if (!name || (result !== "pass" && result !== "fail")) continue;
    checks.push({ name, label: CHECK_LABEL[name] ?? name, passed: result === "pass", code: result === "fail" ? rest.join(":") || "failed" : null });
  }
  const failed = checks.filter((c) => !c.passed).length;
  const of = `${failed} of ${checks.length} ${checks.length === 1 ? "check" : "checks"}`;
  const text: Record<GateOutcome, [string, string]> = {
    "would-publish": [
      "Shadow run: the gate would have published this",
      "Every check passed. Nothing was published: in shadow mode the gate records what it would do and leaves the decision to you.",
    ],
    "would-block": [
      "The gate would not publish this",
      checks.length ? `${of} failed, so it waits for you. You can still publish it yourself.` : "It did not record which check failed. Read the audit trail before deciding.",
    ],
    "auto-publish": ["Published by the gate", "Every check passed and the gate is live. You can still retract it."],
  };
  return { outcome, mode, checks, failed, headline: text[outcome][0], explanation: text[outcome][1], at: row.created_at };
}

/** How the gate has ruled across a queue: the figure the editor watches during a shadow run. */
export function gateTally(submissions: { audit: AuditRow[] }[]): { wouldPublish: number; wouldBlock: number; published: number; total: number; line: string } | null {
  const t = { wouldPublish: 0, wouldBlock: 0, published: 0 };
  for (const s of submissions) {
    const g = gateRecord(s.audit);
    if (!g) continue;
    if (g.outcome === "would-publish") t.wouldPublish++;
    else if (g.outcome === "would-block") t.wouldBlock++;
    else t.published++;
  }
  const total = t.wouldPublish + t.wouldBlock + t.published;
  if (!total) return null;
  const parts = [
    t.wouldPublish && `would have published ${t.wouldPublish}`,
    t.wouldBlock && `would have held back ${t.wouldBlock}`,
    t.published && `published ${t.published}`,
  ].filter(Boolean);
  return { ...t, total, line: `Of the ${total} ${total === 1 ? "enrichment" : "enrichments"} here, the gate ${parts.join(", ")}.` };
}
