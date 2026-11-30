import { CARTA_VERSION } from "@/lib/carta";
import { contentFingerprint, isUniqueViolation } from "@/lib/contentFingerprint";
import { dataApi } from "@/lib/deskAuth";
import { compileDossier, sha256Hex, type CompileReport, type CompiledConsultation, type DossierInput, type TaskEvidence } from "@/lib/dossierCompiler";
import { combinedReviewDetail, previewImages, readWriterDraft } from "@/lib/editorialPreview";
import { positiveTopic } from "@/lib/editorialProjects";
import { taskQueueCompilerLoop, taskQueueEnabled } from "@/lib/agentCapabilities";
import { receiptFromRow, titleFromUrl } from "@/lib/taskDeliveryTool";
import { createFindSourceTasks, type TaskSummary } from "@/lib/compilerTasks";

type Read = (method: string, path: string) => Promise<any>;
type Write = (method: string, path: string, body?: unknown) => Promise<any>;
export type RegistryLookup = (url: string) => Promise<{ whitelisted: boolean; retained: boolean; rights_class: string | null } | null>;
export type DossierDeps = { read?: Read; write?: Write; governedHost?: (url: string) => boolean; registry?: RegistryLookup };
export type DossierRequest = { topic_id: number; result_id: number | null; confirm: boolean; acknowledge_review: boolean };
export type DossierOutcome =
  | { ok: true; status: "dry-run" | "created" | "duplicate"; report: CompileReport; submission_id?: number; warning?: string; tasks?: TaskSummary }
  | { ok: false; code: string; error: string; report?: CompileReport; http: number };

export const PIPELINE_HANDLE = "terraveler-pipeline";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9][a-z0-9-]{0,98}$/;

export function parseDossierRequest(body: unknown): DossierRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  if (Object.keys(b).some(k => !["topic_id", "result_id", "confirm", "acknowledge_review"].includes(k))) return null;
  if (!positiveTopic(b.topic_id)) return null;
  if (b.result_id !== undefined && b.result_id !== null && !positiveTopic(b.result_id)) return null;
  for (const k of ["confirm", "acknowledge_review"]) if (b[k] !== undefined && typeof b[k] !== "boolean") return null;
  return { topic_id: b.topic_id as number, result_id: (b.result_id as number | null | undefined) ?? null, confirm: b.confirm === true, acknowledge_review: b.acknowledge_review === true };
}

const refuse = (code: string, error: string, http = 409, report?: CompileReport): DossierOutcome => ({ ok: false, code, error, http, report });

async function defaultGovernedHost(): Promise<((url: string) => boolean) | undefined> {
  try {
    const { ensureRegistry, isGovernedHost } = await import("@/lib/sourceSearch");
    await ensureRegistry();
    return isGovernedHost;
  } catch { return undefined; }
}

/** Resolve the one existing voyage this dossier is about, or say why not. */
async function targetVoyage(topicId: number, read: Read): Promise<{ slug: string } | { error: string }> {
  const rows = await read("GET", `editorial_topic_submissions?topic_id=eq.${topicId}&select=snapshot`);
  if (!Array.isArray(rows)) throw new Error("Invalid response");
  const slugs = [...new Set(rows.map((r: any) => r?.snapshot?.target_voyage).filter((s: unknown) => s !== undefined && s !== null && s !== ""))] as unknown[];
  if (slugs.length === 0) return { error: "This dossier is not attached to a voyage: no target voyage is recorded." };
  if (slugs.length > 1 || typeof slugs[0] !== "string" || !SLUG.test(slugs[0])) return { error: "This dossier names more than one target voyage, or an unclean one; it cannot be compiled." };
  const voyage = await read("GET", `voyages?slug=eq.${encodeURIComponent(slugs[0])}&select=id&limit=1`);
  if (!Array.isArray(voyage)) throw new Error("Invalid response");
  return voyage[0] ? { slug: slugs[0] } : { error: `The target voyage '${slugs[0]}' does not exist.` };
}

const defaultRegistry: RegistryLookup = async url => (await import("@/lib/sourceSearch")).sourceRegistryEntry(url);
// Only rights the registry classes as public domain are given a label the gate accepts; a CC class
// carries a licence version we cannot derive, so it is not used (never guessed).
const RIGHTS_LABEL: Record<string, string> = { public_domain: "Public domain" };

/**
 * Slice 13 (docs/AGENT_TASK_QUEUE.md §7). Accepted deliveries for THIS topic only: the gap's own
 * topic_id binds them, the latest decision must be 'accepted' and the mechanical check passed.
 * Rights and title come from the registry and the URL, never from delivery data. The compiler
 * re-checks every span against the receipt. Any read failure means no task evidence.
 */
export async function readTaskEvidence(topicId: number, read: Read, registry: RegistryLookup = defaultRegistry): Promise<TaskEvidence[]> {
  const gaps = await read("GET", `editorial_gaps?topic_id=eq.${topicId}&task_type=in.(find_source,extract_passage)&select=id,task_type,contract&limit=500`);
  if (!Array.isArray(gaps) || !gaps.length) return [];
  const gapById = new Map<number, any>();
  for (const g of gaps) if (positiveTopic(g?.id) && Number.isSafeInteger(g?.contract?.waypoint_seq) && g.contract.topic_id === topicId) gapById.set(g.id, g);
  if (!gapById.size) return [];
  const deliveries = await read("GET", `editorial_task_deliveries?gap_id=in.(${[...gapById.keys()].join(",")})&check_passed=eq.true&select=id,gap_id,contributor_id,agent_account_id,declared_model,evidence,mcp_consultation_ids&order=id.asc&limit=500`);
  if (!Array.isArray(deliveries) || !deliveries.length) return [];
  const dids = deliveries.map((d: any) => d.id).filter(positiveTopic);
  if (!dids.length) return [];
  const decisions = await read("GET", `editorial_task_decisions?delivery_id=in.(${dids.join(",")})&select=id,delivery_id,decision&order=id.desc&limit=2000`);
  if (!Array.isArray(decisions)) return [];
  const latest = new Map<number, string>();
  for (const d of decisions) if (!latest.has(d.delivery_id)) latest.set(d.delivery_id, d.decision); // newest first: the first seen wins
  const accepted = deliveries.filter((d: any) => latest.get(d.id) === "accepted" && gapById.has(d.gap_id));
  if (!accepted.length) return [];

  const cids = [...new Set(accepted.flatMap((d: any) => Array.isArray(d.mcp_consultation_ids) ? d.mcp_consultation_ids : []).filter((c: unknown): c is string => typeof c === "string" && UUID.test(c)))];
  if (!cids.length) return [];
  const rows = await read("GET", `editorial_mcp_consultations?id=in.(${cids.join(",")})&tool=eq.fetch_source_text&select=id,tool,arguments,response_text,response_sha256&limit=${cids.length}`);
  if (!Array.isArray(rows)) return [];
  const receipts = new Map<string, NonNullable<ReturnType<typeof receiptFromRow>>>();
  for (const r of rows) { const rc = receiptFromRow(r); if (rc) receipts.set(String(r.id), rc); }
  const cons = [...new Set(accepted.map((d: any) => d.contributor_id).filter(positiveTopic))];
  const [people, agents] = await Promise.all([
    read("GET", `contributors?id=in.(${cons.join(",")})&select=id,handle&limit=${cons.length}`),
    read("GET", `agent_accounts?contributor_id=in.(${cons.join(",")})&select=contributor_id,public_id&limit=${cons.length}`)]);
  const handle = new Map<number, string>(), publicId = new Map<number, string>();
  for (const c of Array.isArray(people) ? people : []) if (typeof c?.handle === "string" && c.handle) handle.set(c.id, c.handle);
  for (const a of Array.isArray(agents) ? agents : []) if (typeof a?.public_id === "string" && a.public_id) publicId.set(a.contributor_id, a.public_id);

  const out: TaskEvidence[] = [];
  for (const d of accepted) {
    const item = Array.isArray(d.evidence?.items) ? d.evidence.items.find((e: any) => e?.kind === "span") : null;
    const cid = typeof item?.consultation_id === "string" ? item.consultation_id : null;
    const receipt = cid && Array.isArray(d.mcp_consultation_ids) && d.mcp_consultation_ids.includes(cid) ? receipts.get(cid) : undefined;
    const row = rows.find((r: any) => r?.id === cid);
    const agent_key = publicId.get(d.contributor_id) ?? handle.get(d.contributor_id);
    if (!item || !receipt || !row || !agent_key || typeof item.text !== "string") continue;
    const entry = await registry(receipt.url).catch(() => null);
    const rights = entry?.rights_class ? RIGHTS_LABEL[entry.rights_class] : undefined;
    const title = titleFromUrl(receipt.url);
    if (!entry || !entry.whitelisted || !entry.retained || !rights || !title) continue;
    out.push({ seq: gapById.get(d.gap_id).contract.waypoint_seq, place_historical: String(gapById.get(d.gap_id).contract.place_historical ?? ""), delivery_id: d.id, task_type: gapById.get(d.gap_id).task_type, url: receipt.url, title, rights,
      span: { text: item.text, start_offset: item.start_offset, length: item.length, source_response_sha256: String(item.source_response_sha256 ?? ""), injection_flag: item.injection_flag === true },
      receipt: { consultation_id: cid!, text: receipt.response_text, row_sha256: sha256Hex(row.response_text) },
      contributor: { agent_key, model: typeof d.declared_model === "string" && d.declared_model ? d.declared_model : null } });
  }
  return out;
}

/** Read everything the compiler needs; the compiler itself does no I/O. */
export async function readDossierInput(topicId: number, resultId: number | null, read: Read, registry?: RegistryLookup): Promise<DossierInput | DossierOutcome> {
  const topics = await read("GET", `editorial_topics?id=eq.${topicId}&select=id&limit=1`);
  if (!Array.isArray(topics)) throw new Error("Invalid response");
  if (!topics[0]) return refuse("no-topic", "The project does not exist.", 404);
  const target = await targetVoyage(topicId, read);
  if ("error" in target) return refuse("no-target-voyage", target.error);
  const row = await readWriterDraft(topicId, resultId, read);
  if (!row) return refuse("no-draft", "No readable saved draft exists for this project and version.", 404);
  const refs: any[] = Array.isArray(row.draft.references) ? row.draft.references.slice(0, 40) : [];
  const ids = [...new Set(refs.map(r => r?.governance?.mcp_consultation_id).filter((c): c is string => typeof c === "string" && UUID.test(c)))];
  const consultations: Record<string, CompiledConsultation> = {};
  if (ids.length) {
    const rows = await read("GET", `editorial_corpus_consultations?id=in.(${ids.join(",")})&select=id,task_id,snapshot,snapshot_sha256&limit=${ids.length}`);
    if (!Array.isArray(rows)) throw new Error("Invalid response");
    const taskIds = [...new Set(rows.map((r: any) => r?.task_id).filter(positiveTopic))];
    const tasks = taskIds.length ? await read("GET", `editorial_tasks?id=in.(${taskIds.join(",")})&select=id,topic_id&limit=${taskIds.length}`) : [];
    if (!Array.isArray(tasks)) throw new Error("Invalid response");
    const topicOf = new Map<number, number>(tasks.map((t: any) => [t.id, t.topic_id]));
    for (const r of rows) if (typeof r?.id === "string" && typeof r.snapshot_sha256 === "string")
      consultations[r.id] = { topic_id: topicOf.get(r.task_id) ?? null, snapshot: r.snapshot, snapshot_sha256: r.snapshot_sha256 };
  }
  const run = await read("GET", `editorial_graph_tasks?task_id=eq.${row.task_id}&select=run_id&limit=1`);
  const review = await combinedReviewDetail(topicId, row.task_id, read);
  const images = await previewImages(topicId, row.task_id, read);
  let agent = null;
  if (images) {
    const caps = await read("GET", `editorial_results?id=eq.${images.result_id}&select=result&limit=1`);
    const c = Array.isArray(caps) ? caps[0]?.result?.candidate : null;
    agent = c && typeof c === "object" ? { agent_key: typeof c.agent_key === "string" ? c.agent_key : null,
      version: Number.isSafeInteger(c.agent_version) ? c.agent_version : null, model: typeof c.reported_model === "string" ? c.reported_model : null } : null;
  }
  let task_evidence: TaskEvidence[] | undefined;
  if (taskQueueEnabled() && taskQueueCompilerLoop()) {
    try { const t = await readTaskEvidence(topicId, read, registry); if (t.length) task_evidence = t; } catch { /* no task evidence: the compile is unchanged */ }
  }
  return { ...(task_evidence ? { task_evidence } : {}), topic_id: topicId, result_id: row.id, pipeline_run_id: Array.isArray(run) && positiveTopic(run[0]?.run_id) ? run[0].run_id : null,
    target_voyage: target.slug, draft: row.draft, consultations, review,
    plates: images && { result_id: images.result_id, plates: images.plates, omitted: images.omitted, agent, review: images.review } };
}

/** Dry run, or (confirm) create the human-review submission. Idempotent on content. */
export async function compileDossierSubmission(req: DossierRequest, deps: DossierDeps = {}): Promise<DossierOutcome> {
  const read = deps.read ?? dataApi, write = deps.write ?? dataApi;
  const input = await readDossierInput(req.topic_id, req.result_id, read, deps.registry);
  if (!("draft" in input)) return input;
  const compiled = compileDossier(input, { governedHost: deps.governedHost ?? await defaultGovernedHost() });
  if (!compiled.ok) return refuse("gate-failed", "The dossier cannot be compiled into a valid submission.", 422, compiled.report);
  if (!req.confirm) return { ok: true, status: "dry-run", report: compiled.report };
  const verdict = compiled.report.review_verdict;
  if (verdict !== "ready-for-editor" && !req.acknowledge_review)
    return refuse("review-not-acknowledged", `The reviewers' combined verdict is '${verdict ?? "none recorded"}'. Acknowledge it explicitly to create the submission.`, 409, compiled.report);

  const contributor = await read("GET", `contributors?handle=eq.${PIPELINE_HANDLE}&select=id&limit=1`);
  if (!Array.isArray(contributor) || !contributor[0]?.id) return refuse("no-contributor", `The '${PIPELINE_HANDLE}' contributor does not exist.`, 409, compiled.report);
  const contributorId: number = contributor[0].id;
  const fingerprint = contentFingerprint("waypoint-enrichment", compiled.payload);
  const existing = async (): Promise<number | null> => {
    const rows = await read("GET", `submissions?contributor_id=eq.${contributorId}&content_fingerprint=eq.${fingerprint}&status=not.in.(rejected,curator-rejected)&select=id&limit=1`);
    return Array.isArray(rows) && rows[0]?.id ? rows[0].id : null;
  };
  // The human has confirmed: only now, and only with the flag on, do dropped waypoints become tasks.
  // A failure here is a warning; it never fails the compile.
  const finish = async (out: Extract<DossierOutcome, { ok: true }>): Promise<DossierOutcome> => {
    if (!(taskQueueEnabled() && taskQueueCompilerLoop())) return out;
    const t = await createFindSourceTasks(input.topic_id, input.target_voyage, compiled.report, input.draft, read, write);
    return { ...out, ...(t.tasks ? { tasks: t.tasks } : {}), ...(t.warning ? { warning: [out.warning, t.warning].filter(Boolean).join(" ") } : {}) };
  };
  const prior = await existing();
  if (prior) return finish({ ok: true, status: "duplicate", report: compiled.report, submission_id: prior });
  let id: number;
  try {
    const created = await write("POST", "submissions", { contributor_id: contributorId, type: "waypoint-enrichment", target_voyage: input.target_voyage,
      payload: compiled.payload, status: "human-review", carta_version: CARTA_VERSION, content_fingerprint: fingerprint });
    id = created?.[0]?.id;
    if (!positiveTopic(id)) throw new Error("Invalid insert response");
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const raced = await existing();
    if (!raced) throw error;
    return finish({ ok: true, status: "duplicate", report: compiled.report, submission_id: raced });
  }
  // The same row the MCP submit_draft path writes when stage0 passes: the
  // gate's verdict, under the gate's name — the editor has not issued a
  // verdict yet (their approve comes in the Desk queue). A failed write is
  // reported, not swallowed: a submission with no audit row breaks Principle 3.
  let audit_recorded = true;
  try {
    await write("POST", "audit_log", { submission_id: id, actor: "curator-gate", action: "verdict", verdict: "pass-gate", carta_version: CARTA_VERSION,
      findings: [["NOTE", 0, `compiled by the editor from dossier topic ${input.topic_id}, writer result ${input.result_id}; newsroom review '${verdict ?? "none"}'${verdict !== "ready-for-editor" ? " acknowledged by the editor" : ""}`]] });
  } catch { audit_recorded = false; }
  if (!audit_recorded) return finish({ ok: true, status: "created", report: compiled.report, submission_id: id, warning: `Submission #${id} was created but its gate row could not be written to audit_log; record it before approving.` });
  return finish({ ok: true, status: "created", report: compiled.report, submission_id: id });
}
