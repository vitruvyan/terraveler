/**
 * Carry a stop number written against an earlier numbering of a voyage to
 * today's.
 *
 * A chronological merge can renumber a voyage (a new stop inserted at 3 makes
 * the old 3 the new 4). The database's live pointers move with the rows, in
 * the same transaction (orchestration/motus/nodes/waypoint_store.py); a record
 * that may not be rewritten — a content-suggestion's `payload.waypoint`,
 * covered by its approving verdict's subject_sha256 — is translated here
 * instead, through the append-only `waypoint_renumberings` ledger: a stop
 * named at time T passes through every renumbering applied after T, oldest
 * first. Mirrors publisher_assembly.translate_seq.
 */

export interface Renumbering {
  id: number;
  voyage_slug: string;
  /** {"<old seq>": <new seq>}, moved stops only */
  old_to_new: Record<string, number>;
  applied_at: string;
}

export interface StageNow {
  /** the stop as the contribution named it */
  was: number;
  /** the same stop in today's numbering */
  now: number;
}

export function stageNow(
  voyage: string | null | undefined,
  seq: unknown,
  writtenAt: string | null | undefined,
  ledger: Renumbering[],
): StageNow | null {
  const n = typeof seq === "number" ? seq : typeof seq === "string" && /^\d+$/.test(seq) ? Number(seq) : NaN;
  if (!voyage || !Number.isInteger(n)) return null;
  const t = writtenAt ? Date.parse(writtenAt) : NaN;
  // A record with no readable timestamp cannot be dated against the ledger;
  // it is shown as written rather than guessed through every renumbering.
  if (Number.isNaN(t)) return { was: n, now: n };
  let now = n;
  const rows = ledger
    .filter((r) => r.voyage_slug === voyage && Date.parse(r.applied_at) > t)
    .sort((a, b) => a.id - b.id);
  for (const r of rows) {
    const next = r.old_to_new?.[String(now)];
    if (typeof next === "number") now = next;
  }
  return { was: n, now };
}
