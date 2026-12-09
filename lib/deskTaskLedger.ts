/**
 * The Desk's task ledger read (supabase/desk_task_ledger.sql): parameter parsing and the one enrichment the database
 * cannot do (a voyage slug to its title). The function returns ids, enums, timestamps and handles only; nothing an
 * agent wrote is ever added here.
 */
import { ATLAS } from "@/lib/voyages";

export const LEDGER_STATES = ["open", "offered", "fallback", "claimed", "delivered", "in_review", "accepted", "returned"] as const;
export const NEEDS_EDITOR_REASONS = [
  "flagged_instruction", "unverifiable_three_rounds", "review_needs_desk", "returned_twice", "claim_past_ttl", "offer_expired_no_taker",
] as const;

export type LedgerQuery = { state: string | null; needs_editor: boolean | null; limit: number; cursor: number | null };

/** Parse and bound the query string. Returns an error message for a value that is present but not valid. */
export function parseLedgerQuery(params: URLSearchParams): LedgerQuery | { error: string } {
  const state = params.get("state");
  if (state !== null && !(LEDGER_STATES as readonly string[]).includes(state))
    return { error: `state must be one of: ${LEDGER_STATES.join(", ")}` };
  const ne = params.get("needs_editor");
  if (ne !== null && ne !== "true" && ne !== "false") return { error: "needs_editor must be true or false" };
  let limit = 50;
  if (params.get("limit") !== null) {
    limit = Number(params.get("limit"));
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) return { error: "limit must be an integer from 1 to 200" };
  }
  let cursor: number | null = null;
  if (params.get("cursor") !== null) {
    cursor = Number(params.get("cursor"));
    if (!Number.isInteger(cursor) || cursor < 1) return { error: "cursor must be a positive integer" };
  }
  return { state, needs_editor: ne === null ? null : ne === "true", limit, cursor };
}

const TITLES: ReadonlyMap<string, string> = new Map(ATLAS.map((v) => [v.slug, v.title]));

/** Add the voyage title beside its slug. Unknown slugs keep the slug alone. */
export function withVoyageTitles(ledger: any): any {
  if (!ledger || !Array.isArray(ledger.tasks)) return ledger;
  return {
    ...ledger,
    tasks: ledger.tasks.map((t: any) => t?.voyage?.slug
      ? { ...t, voyage: { ...t.voyage, title: TITLES.get(t.voyage.slug) ?? null } }
      : t),
  };
}

/** worker id, roles, last_seen_at, code_sha: all the heartbeat rows carry. */
export function shapeWorkers(rows: unknown): { worker_id: string; roles: string[]; last_seen_at: string; code_sha: string | null }[] | null {
  if (!Array.isArray(rows)) return null;
  return rows.map((w: any) => ({
    worker_id: String(w.worker_id), roles: Array.isArray(w.roles) ? w.roles.map(String) : [],
    last_seen_at: String(w.last_seen_at), code_sha: w.code_sha ?? null,
  }));
}
