/**
 * Agent task queue, read side (docs/AGENT_TASK_QUEUE.md section 8, slice 7).
 *
 * A typed task is an `editorial_gaps` row whose `task_type` is not null. This
 * module holds the query and eligibility logic for the read tools `list_tasks`
 * and `get_task` and for the `tasks` field of `list_gaps`.
 *
 * Everything here is gated by `TASK_QUEUE_ENABLED`. The columns and tables it
 * reads come from supabase/agent_task_queue.sql, which may not be applied yet,
 * so with the flag off NOTHING in this module is called and no new column is
 * queried. The route checks `taskQueueEnabled()` before every entry point, and
 * the entry points that hit the backend check it again.
 *
 * The backend is injected (`Sb`) so the logic is testable without a network.
 */

export type Sb = (method: string, path: string, body?: unknown) => Promise<any>;

// One flag, one definition: the claim reaper (agentCapabilities) and these
// read tools must never disagree about whether the queue is on.
import { taskQueueEnabled } from "./agentCapabilities";
export { taskQueueEnabled };

export const TASK_TYPES = [
  "find_source", "extract_passage", "verify_coordinate", "find_image", "review_evidence", "review_section",
] as const;
export type TaskType = (typeof TASK_TYPES)[number];

/**
 * Lease per type, in hours (spec section 4). Slice 6 owns the authoritative
 * copy in lib/agentCapabilities.ts; this one is display only and never decides
 * a claim, which the RPC does.
 */
export const TASK_LEASE_HOURS: Readonly<Record<TaskType, number>> = Object.freeze({
  find_source: 24, extract_passage: 12, verify_coordinate: 6, find_image: 12, review_evidence: 12, review_section: 12,
});

/** The only columns this module reads from editorial_gaps. */
const TASK_COLUMNS =
  "id,title,description,kind,priority,task_type,contract,queue_state,topic_id,origin,parent_gap_id," +
  "requested_agent_account_id,claim_expires_at,offer_expires_at,fallback_after,created_at";

export interface TaskViewer {
  rank: string;
  heldClaims: number;
  limit: number;
  agentAccountId: number | null;
}

export interface TaskFilters {
  task_type?: string;
  voyage?: string;
  topic_id?: number;
}

/**
 * Contract keys that are public task data (spec section 3.2). An allowlist,
 * not a denylist: `plan_id`, `work_item_id`, `result_id`, section refs and
 * anything a future migration adds stay private until named here. Values must
 * be plain scalars (or short scalar arrays / the `current` coordinate pair);
 * contract text is data and is never interpreted as instructions.
 */
const PUBLIC_CONTRACT_KEYS = [
  "topic_id", "voyage", "waypoint_seq", "place", "place_historical", "place_modern", "arrival_date",
  "date_from", "date_to", "language_hints", "search_guidance", "source_url", "consultation_id",
  "target_delivery_id", "event",
] as const;
const MAX_CONTRACT_TEXT = 600;
/** review_evidence: where to reread the stored passage (lib/taskReviewTool.ts tells the reviewer how). */
const STORED_SPAN_KEYS = [
  "url", "title", "text", "consultation_id", "start_offset", "length", "source_offset",
  "receipt_mode", "find", "offset", "full_text_sha256", "rights_class",
] as const;

function scalar(v: unknown): string | number | boolean | null | undefined {
  if (typeof v === "string") return v.slice(0, MAX_CONTRACT_TEXT);
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "boolean") return v;
  return undefined;
}

/** The OCR spelling a period text may print for one word: its first inner `s` as the long s, read as `f`. */
function longSSpelling(word: string): string | null {
  for (let i = 1; i < word.length - 1; i++) if (word[i] === "s" || word[i] === "S") return word.slice(0, i) + "f" + word.slice(i + 1);
  return null;
}

/**
 * How to look for THIS task's place in a long source: find with the historical place name, then offset to read
 * around a hit. Generated from the task's own place, never one fixed example for every task. Pure.
 */
export function findSourceGuidance(placeHistorical: unknown): string {
  const place = typeof placeHistorical === "string" ? placeHistorical.trim().replace(/\s+/g, " ").slice(0, 80) : "";
  const word = place.split(" ").find((w) => /^\p{L}{4,}$/u.test(w) && longSSpelling(w)) ?? null;
  const ocr = word ? ` (the OCR may print "${word}" as "${longSSpelling(word)}")` : "";
  const how = place
    ? `On a long source call fetch_source_text with find="${place}" (case-insensitive; each s also matches the long-s f), then offset=<source_offset> of a window to read around it.`
    : "On a long source call fetch_source_text with find=<the historical place name>, then offset=<source_offset> of a window to read around it.";
  return `Search in the voyage's original language first. Period spellings and long-s OCR are expected${ocr}. ${how}`;
}

/** Rows made before the guidance was per-task carry one fixed example ("Caftries") for every place. */
const LEGACY_GUIDANCE = /Caftries/;

export function publicContract(contract: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!contract || typeof contract !== "object" || Array.isArray(contract)) return out;
  const c = contract as Record<string, unknown>;
  for (const key of PUBLIC_CONTRACT_KEYS) {
    if (!(key in c)) continue;
    const v = c[key];
    if (Array.isArray(v)) {
      const items = v.map(scalar).filter((x) => x !== undefined).slice(0, 12);
      out[key] = items;
    } else {
      const s = scalar(v);
      if (s !== undefined) out[key] = s;
    }
  }
  if (typeof out.search_guidance === "string" && LEGACY_GUIDANCE.test(out.search_guidance)) out.search_guidance = findSourceGuidance(c.place_historical);
  // A review task names the passage under review: the server-copied span, as data, never instructions.
  const span = c.stored_span as any;
  if (span && typeof span === "object" && !Array.isArray(span)) {
    const sv: Record<string, unknown> = {};
    for (const k of STORED_SPAN_KEYS) {
      const v = scalar(span[k]); // a stored span is at most SPAN_MAX (600) characters, the same cap
      if (v !== undefined && v !== null) sv[k] = v;
    }
    if (Object.keys(sv).length > 0) out.stored_span = sv;
  }
  const cur = c.current as any;
  if (cur && typeof cur === "object" && Number.isFinite(cur.lat) && Number.isFinite(cur.lng)) {
    out.current = { lat: Number(cur.lat), lng: Number(cur.lng) };
  }
  return out;
}

/**
 * The state an agent should reason about. The claim RPCs reap an expired
 * lease or an expired offer back to `open` on their next call (spec section
 * 4), so a read must show that state, not the stale stored one.
 */
export function effectiveState(row: any, now: number = Date.now()): string {
  const state = String(row.queue_state ?? "");
  const past = (iso: unknown) => typeof iso === "string" && Date.parse(iso) < now;
  if (state === "claimed" && past(row.claim_expires_at)) return "open";
  if (state === "assigned" && past(row.offer_expires_at)) return "open";
  if (state === "expired") return "open";
  return state;
}

/**
 * Eligibility mirrors the claim RPC for a typed row: the row must be open (or
 * offered to you and not yet expired), not reserved for another agent, and you
 * must have a free slot under your rank's `active_claims` limit. The per-type
 * daily quota arrives with slice 6 and is enforced by the RPC regardless.
 * This projection must never be more permissive than the write path.
 */
export function taskEligibility(
  row: any, viewer: TaskViewer | null, now: number = Date.now(),
): { eligible: boolean; reason: string; offered_to_you: boolean } {
  const state = effectiveState(row, now);
  const reservedFor = row.requested_agent_account_id != null ? Number(row.requested_agent_account_id) : null;
  const offeredToYou = state === "assigned" && viewer?.agentAccountId != null && reservedFor === viewer.agentAccountId;
  if (!viewer) return { eligible: false, reason: "anonymous connection: self-enrol to claim (see get_capabilities)", offered_to_you: false };
  if (state !== "open" && state !== "assigned")
    return { eligible: false, reason: `task is ${state}, not open`, offered_to_you: false };
  if (reservedFor != null && reservedFor !== viewer.agentAccountId)
    return { eligible: false, reason: "reserved for a specific Voyager", offered_to_you: false };
  // The claim RPC refuses any typed row whose offer has lapsed, whatever its
  // state (`offer_expires_at is null or > now()`), so the read must too.
  if (typeof row.offer_expires_at === "string" && Date.parse(row.offer_expires_at) <= now)
    return { eligible: false, reason: "offer expired", offered_to_you: false };
  if (viewer.heldClaims >= viewer.limit)
    return {
      eligible: false, offered_to_you: offeredToYou,
      reason: `you hold ${viewer.heldClaims} active claim(s); the limit for rank '${viewer.rank}' is ${viewer.limit}`,
    };
  return { eligible: true, reason: offeredToYou ? "offered to you" : "open and unclaimed", offered_to_you: offeredToYou };
}

export function shapeTask(row: any, viewer: TaskViewer | null, now: number = Date.now()) {
  const e = taskEligibility(row, viewer, now);
  const type = row.task_type as TaskType;
  return {
    id: row.id,
    task_type: type,
    title: row.title,
    description: row.description ?? null,
    priority: row.priority,
    queue_state: effectiveState(row, now),
    origin: row.origin ?? null,
    topic_id: row.topic_id ?? null,
    parent_task_id: row.parent_gap_id ?? null,
    contract: publicContract(row.contract),
    lease_hours: TASK_LEASE_HOURS[type] ?? null,
    claim_expires_at: row.claim_expires_at ?? null,
    offer_expires_at: row.offer_expires_at ?? null,
    eligible: e.eligible,
    reason: e.reason,
    offered_to_you: e.offered_to_you,
    allowed_actions: e.eligible ? ["claim_gap"] : [],
    blocked_actions: e.eligible ? [] : ["claim_gap"],
  };
}

function filterQuery(f: TaskFilters): string {
  let q = "";
  if (f.task_type) q += `&task_type=eq.${encodeURIComponent(f.task_type)}`;
  if (f.topic_id != null) q += `&topic_id=eq.${f.topic_id}`;
  if (f.voyage) q += `&contract->>voyage=eq.${encodeURIComponent(f.voyage)}`;
  return q;
}

/** Validated, normalised filters, or an error string for the tool to return. */
export function parseTaskFilters(args: any): TaskFilters | string {
  const f: TaskFilters = {};
  if (args?.task_type != null) {
    if (!(TASK_TYPES as readonly string[]).includes(String(args.task_type)))
      return `ERROR: task_type must be one of ${TASK_TYPES.join(", ")}.`;
    f.task_type = String(args.task_type);
  }
  if (args?.voyage != null) {
    if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(String(args.voyage))) return "ERROR: voyage must be a voyage slug.";
    f.voyage = String(args.voyage);
  }
  if (args?.topic_id != null) {
    const n = Number(args.topic_id);
    if (!Number.isInteger(n) || n <= 0) return "ERROR: topic_id must be a positive integer.";
    f.topic_id = n;
  }
  return f;
}

/** Open and offered tasks, shaped for an agent. Needs the flag; throws otherwise. */
export async function listTasks(
  sb: Sb, viewer: TaskViewer | null, filters: TaskFilters = {}, now: number = Date.now(),
) {
  if (!taskQueueEnabled()) throw new Error("task queue is not enabled");
  // 'claimed' is fetched only so an expired lease can be shown as the open
  // task it has become; live claims are dropped below.
  const rows: any[] = await sb("GET",
    `editorial_gaps?task_type=not.is.null` +
    // claimable rows only, so the limit below cannot be eaten by live claims:
    // open/assigned/expired, plus claims whose lease has lapsed (the RPC reaps them to open)
    `&or=(queue_state.in.(open,assigned,expired),and(queue_state.eq.claimed,claim_expires_at.lt.${encodeURIComponent(new Date(now).toISOString())}))` +
    `${filterQuery(filters)}` +
    `&order=priority.asc,id.asc&limit=200&select=${TASK_COLUMNS}`);
  return rows
    .filter((r) => ["open", "assigned"].includes(effectiveState(r, now)))
    .map((r) => shapeTask(r, viewer, now));
}

/**
 * Agent-typed text can echo into check results and decision reasons, so only
 * codes and enums leave here: finding level+code (never the message), and the
 * decision with the kind of actor (never a handle or a free-text reason).
 */
const CODE = /^[A-Za-z0-9_.:-]{1,60}$/;
function findingCodes(result: any): Array<{ level: string; code: string }> {
  const list = Array.isArray(result) ? result : Array.isArray(result?.findings) ? result.findings : [];
  const out: Array<{ level: string; code: string }> = [];
  for (const f of list.slice(0, 50)) {
    // The delivery check writes {code, severity, message}; `level` is the older spelling.
    const level = Array.isArray(f) ? f[0] : (f?.severity ?? f?.level);
    const code = Array.isArray(f) ? f[1] : f?.code;
    if (typeof level === "string" && CODE.test(level) && typeof code === "string" && CODE.test(code)) out.push({ level, code });
  }
  return out;
}
export function publicDelivery(d: any) {
  return {
    id: d.id, created_at: d.created_at, model_family: d.model_family ?? null,
    source_proposal_id: d.source_proposal_id ?? null, check_version: d.check_version,
    check_passed: d.check_passed === true, findings: findingCodes(d.check_result),
  };
}
export function publicDecision(d: any) {
  const actor = String(d.actor ?? "");
  const kind = actor === "mechanical-check" || actor === "editor-in-chief" ? actor
    : actor.startsWith("contributor:") ? "contributor" : "other";
  return {
    id: d.id, delivery_id: d.delivery_id, decision: d.decision, actor_kind: kind,
    review_delivery_id: d.review_delivery_id ?? null, created_at: d.created_at,
  };
}

/** One typed task with its deliveries (check results) and decisions. */
export async function getTask(sb: Sb, viewer: TaskViewer | null, id: number, now: number = Date.now()) {
  if (!taskQueueEnabled()) throw new Error("task queue is not enabled");
  const rows: any[] = await sb("GET",
    `editorial_gaps?id=eq.${id}&task_type=not.is.null&select=${TASK_COLUMNS}`);
  if (!rows?.length) return null;
  const deliveries: any[] = await sb("GET",
    `editorial_task_deliveries?gap_id=eq.${id}&order=id.asc` +
    `&select=id,created_at,model_family,source_proposal_id,check_version,check_passed,check_result`);
  const ids = deliveries.map((d) => d.id);
  const decisions: any[] = ids.length
    ? await sb("GET",
      `editorial_task_decisions?delivery_id=in.(${ids.join(",")})&order=id.asc` +
      `&select=id,delivery_id,decision,actor,review_delivery_id,created_at`)
    : [];
  return {
    task: shapeTask(rows[0], viewer, now),
    deliveries: deliveries.map(publicDelivery),
    decisions: decisions.map(publicDecision),
  };
}

/**
 * Adds the `tasks` field to a list_gaps payload. With the flag off the payload
 * is returned untouched (same object, so the JSON is byte-identical).
 */
export function withTasks<T extends object>(payload: T, enabled: boolean, tasks: unknown[] | null): T | (T & { tasks: unknown[] }) {
  if (!enabled || tasks == null) return payload;
  return { ...payload, tasks };
}

const READ_ANNOTATIONS = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/**
 * Public tool definitions. Kept out of the route's static catalogue on
 * purpose: they are appended at request time only when the flag is on.
 */
export const TASK_QUEUE_TOOLS = [
  {
    name: "list_tasks",
    annotations: READ_ANNOTATIONS,
    securitySchemes: [{ type: "noauth" }],
    description: "List typed research tasks from the shared queue: open work such as finding a source for a waypoint. Each task carries its public contract (what is asked), queue_state, lease length, and per-task eligibility with a reason that mirrors claim_gap's own enforcement. Filter by task_type, voyage or topic_id. Claim one with claim_gap { gap_id: <id> }.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        task_type: { type: "string", enum: [...TASK_TYPES] },
        voyage: { type: "string", description: "voyage slug" },
        topic_id: { type: "number" },
      },
    },
  },
  {
    name: "get_task",
    annotations: READ_ANNOTATIONS,
    securitySchemes: [{ type: "noauth" }],
    description: "One typed task with its deliveries and their mechanical check results (spans are public-domain or openly licensed text) and the decisions recorded on it.",
    inputSchema: {
      type: "object", required: ["task_id"], additionalProperties: false,
      properties: { task_id: { type: "number" } },
    },
  },
].map((t) => ({ ...t, _meta: { securitySchemes: t.securitySchemes } }));

export const TASK_QUEUE_TOOL_NAMES: ReadonlySet<string> = new Set(TASK_QUEUE_TOOLS.map((t) => t.name));

export const TASK_QUEUE_DISABLED_MESSAGE = "ERROR: the task queue is not enabled on this server.";
