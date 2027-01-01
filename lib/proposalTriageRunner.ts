/**
 * The operator runner's logic (slice 18), with every outside world injected so it is testable offline.
 * scripts/triage_proposals.ts wires the real ports: PostgREST, the Motus graph subprocess and the
 * bounded preparation entry point (lib/editorialPreparation.ts).
 *
 * One pass: for each open idea proposal with no triage row, run the deterministic checks
 * (lib/proposalTriage.ts, zero tokens); settle it by rule, or hand it to the model graph ONCE; record the
 * outcome through editorial_record_proposal_triage; apply the effects. A malformed or failed model
 * judgment records nothing: the proposal stays in front of the Desk.
 */
import { withRoute } from "./voyageItinerary";
import { triageProposal, triageRpcArgs, type TriageResult } from "./proposalTriage";
import { ATLAS } from "./voyages";
import { applyTriageEffects, type DraftClaim, modelTriageRpcArgs, parseNodeOutput, type EffectPorts, type EffectsResult, type NodeSummary } from "./proposalTriageEffects";

export type RunnerPorts = {
  read: (method: string, path: string) => Promise<any>;
  rpc: EffectPorts["rpc"];
  prepare?: EffectPorts["prepare"];
  /** Credits receipt-backed draft claims; called only after an accepted outcome. */
  credit?: (contributorId: number, submissionId: number, claims: DraftClaim[]) => Promise<unknown>;
  /** Runs the Motus graph for one proposal and returns its parsed JSON, or throws. */
  judge: (req: Record<string, unknown>) => Promise<unknown>;
  carta: string;
  log?: (line: string) => void;
};
export type RunItem = {
  submission_id: number;
  action: "settled_by_rule" | "recorded" | "left_to_desk" | "effects_retried" | "skipped" | "error";
  outcome?: string; effects?: EffectsResult; detail?: string; dry_run?: boolean;
};

const KINDS = new Set([null, undefined, "", "voyage"]);

const PAGE = 100, MAX_PAGES = 50;

/** Open idea proposals of kind voyage that no triage row covers yet. Pages by id so triaged rows never starve the rest. */
export async function pendingProposals(read: RunnerPorts["read"], limit: number) {
  const found: any[] = [];
  let after = 0;
  for (let page = 0; page < MAX_PAGES && found.length < limit; page++) {
    const rows = await read("GET", `submissions?type=eq.idea&status=eq.human-review&id=gt.${after}&order=id.asc&limit=${PAGE}&select=id,contributor_id,payload`);
    if (!Array.isArray(rows) || !rows.length) break;
    after = Math.max(...rows.map((r: any) => Number(r.id)));
    const ids = rows.map((r: any) => Number(r.id)).filter((n: number) => Number.isInteger(n) && n > 0);
    const done = await read("GET", `editorial_proposal_triage?submission_id=in.(${ids.join(",")})&select=submission_id`);
    const seen = new Set((Array.isArray(done) ? done : []).map((d: any) => Number(d.submission_id)));
    for (const r of rows) if (!seen.has(Number(r.id)) && KINDS.has(r.payload?.kind ?? null) && found.length < limit) found.push(r);
    if (rows.length < PAGE) break;
  }
  return found;
}

/** Accepted / needs_sources verdicts by this triager whose topic was never opened (effects failed last time). Paged by id. */
export async function pendingEffects(read: RunnerPorts["read"], limit: number) {
  const found: any[] = [];
  let after = 0;
  for (let page = 0; page < MAX_PAGES && found.length < limit; page++) {
    const rows = await read("GET",
      `editorial_proposal_triage?triager->>agent_key=eq.proposal-triage&outcome=in.(accepted,needs_sources)&id=gt.${after}&order=id.asc&limit=${PAGE}&select=id,submission_id,outcome,reasons,checks,triager`);
    if (!Array.isArray(rows) || !rows.length) break;
    after = Math.max(...rows.map((r: any) => Number(r.id)));
    const ids = rows.map((r: any) => Number(r.submission_id));
    const linked = await read("GET", `editorial_topic_submissions?submission_id=in.(${ids.join(",")})&select=submission_id`);
    const have = new Set((Array.isArray(linked) ? linked : []).map((d: any) => Number(d.submission_id)));
    for (const r of rows) if (!have.has(Number(r.submission_id)) && found.length < limit) found.push(r);
    if (rows.length < PAGE) break;
  }
  return found;
}

/** Section 8: credit only on acceptance. The claims were kept in the proposal payload; the port re-verifies every span. */
async function credit(ports: RunnerPorts, row: any): Promise<unknown> {
  const claims = Array.isArray(row?.payload?.claims) ? row.payload.claims : [];
  const who = Number(row?.contributor_id);
  if (!ports.credit || !claims.length || !Number.isInteger(who) || who <= 0) return undefined;
  try { return await ports.credit(who, Number(row.id), claims); } catch { return { error: "credit failed" }; }
}

/** MAX_DESCRIPTION in orchestration/motus/nodes/proposal_triage.py: what is longer never reaches the model. */
const JUDGE_READS = 2000;

const knownSlugs = () => ATLAS.map((v) => v.slug);

export async function runTriage(ports: RunnerPorts, opts: { limit?: number; dryRun?: boolean } = {}): Promise<RunItem[]> {
  const limit = opts.limit ?? 10, dry = !!opts.dryRun, out: RunItem[] = [];
  const log = ports.log ?? (() => {});

  for (const row of await pendingProposals(ports.read, limit)) {
    const id = Number(row.id);
    const idea = { title: row.payload?.title, description: row.payload?.description, kind: row.payload?.kind ?? null };
    try {
      const det: TriageResult = triageProposal(idea);
      if (det.outcome !== "needs_model_judgment") {
        const args = triageRpcArgs(id, det);
        if (args && !dry) await ports.rpc("editorial_record_proposal_triage", args);
        out.push({ submission_id: id, action: "settled_by_rule", outcome: det.outcome, dry_run: dry || undefined });
        continue;
      }
      const raw = await ports.judge({
        submission_id: id, title: String(idea.title ?? ""), description: withRoute(idea.description, row.payload?.itinerary, JUDGE_READS), kind: idea.kind,
        possible_duplicate_of: det.checks.possible_duplicate_of ?? null, source_hint: det.checks.sources.hint ?? null,
        scope_hint: det.checks.scope.signal ?? null, known_slugs: knownSlugs(),
      });
      const verdict: NodeSummary | null = parseNodeOutput(raw);
      if (!verdict || verdict.route === "human" || !verdict.verdict) {
        out.push({ submission_id: id, action: "left_to_desk", detail: verdict ? "no verdict" : "malformed node output", dry_run: dry || undefined });
        continue;
      }
      if (dry) { out.push({ submission_id: id, action: "recorded", outcome: verdict.verdict.outcome, dry_run: true }); continue; }
      const rec = modelTriageRpcArgs(id, det, verdict)!;
      await ports.rpc("editorial_record_proposal_triage", rec);
      const effects = await applyTriageEffects({ rpc: ports.rpc, prepare: ports.prepare }, { id, title: String(idea.title ?? ""), description: withRoute(idea.description, row.payload?.itinerary) }, verdict, ports.carta);
      if (verdict.verdict.outcome === "accepted") effects.credit = await credit(ports, row);
      out.push({ submission_id: id, action: "recorded", outcome: verdict.verdict.outcome, effects });
    } catch (e: any) {
      log(`proposal #${id}: ${String(e?.message ?? e).slice(0, 160)}`);
      out.push({ submission_id: id, action: "error", detail: String(e?.message ?? e).slice(0, 160) });
    }
  }

  // Effects that failed after the outcome was recorded are retried; every RPC is idempotent.
  if (!dry) for (const r of await pendingEffects(ports.read, limit)) {
    const id = Number(r.submission_id);
    try {
      const sub = await ports.read("GET", `submissions?id=eq.${id}&select=id,contributor_id,payload`);
      const reasonCode = String(r.reasons?.[0]?.[1] ?? "");
      const stored = r.checks?.motus?.places;
      const places: string[] = Array.isArray(stored) ? stored.filter((x: unknown): x is string => typeof x === "string").slice(0, 3) : [];
      const verdict: NodeSummary = { route: r.outcome, model: r.triager?.model ?? null,
        trace: { root: "", status: "", evidence: "", reply_sha256: null, prompt_sha256: null },
        verdict: { outcome: r.outcome, reason_code: reasonCode, reason: String(r.reasons?.[0]?.[2] ?? ""), places } };
      const effects = await applyTriageEffects({ rpc: ports.rpc, prepare: ports.prepare }, { id, title: String(sub?.[0]?.payload?.title ?? ""), description: withRoute(sub?.[0]?.payload?.description, sub?.[0]?.payload?.itinerary) }, verdict, ports.carta);
      if (r.outcome === "accepted") effects.credit = await credit(ports, sub?.[0]);
      out.push({ submission_id: id, action: "effects_retried", outcome: r.outcome, effects });
    } catch (e: any) {
      out.push({ submission_id: id, action: "error", detail: String(e?.message ?? e).slice(0, 160) });
    }
  }
  return out;
}
