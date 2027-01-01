/** Presentation derived from records, never an inferred project/draft link. */
export type DeskSubmission = {
  id: number; type: string; target_voyage: string | null; status: string;
  editorial_title?: string | null; title_version?: number;
  carta_version: string; created_at: string; payload: any;
  contributor: { handle: string; rank: string } | null;
  audit: { id?: number; actor: string; action: string; verdict: string | null; findings: any; created_at: string; source?: string; newsroom_verdict?: string | null; task_id?: number | null }[];
  reviews: { reviewer: { handle: string; rank: string } | null; verdict: string; findings: any; created_at: string; source?: string; newsroom_verdict?: string | null; task_id?: number | null }[];
  escalated: boolean;
  /** One of the first voyages, online without a publish receipt. Set by the server (publishedBeforeReceipts), never from the approval. */
  in_atlas?: boolean;
  /** A suggestion's stage in today's numbering (lib/waypointRenumbering.ts). */
  stage_now?: import("./waypointRenumbering").StageNow | null;
  /** Slice 19: the idea's triage verdict. Present only when the task queue is on. */
  triage?: { outcome: "accepted" | "rejected" | "needs_sources"; reasons: [string, string, string][]; checks: Record<string, unknown>; triager: string; created_at: string | null } | null;
};
/** Whether anyone would receive a request for changes. The writer of a painted world's page has finished: its task is accepted and closed. */
export const changesPossible = (type: string) => type !== 'world-page';
export const INTENT_TYPES = new Set(['idea', 'content-suggestion', 'feature-suggestion']);
export function submissionTitle(s: Pick<DeskSubmission, 'id'|'payload'|'target_voyage'|'type'|'editorial_title'>): string {
  const candidates = [s.editorial_title, s.payload?.title, s.payload?.meta?.title, s.payload?.meta?.voyage_title, s.payload?.voyage?.title, s.target_voyage];
  return candidates.find(v => typeof v === 'string' && v.trim()) ?? `Untitled ${s.type} #${s.id}`;
}
export function publicationRecord(s: DeskSubmission) {
  return [...s.audit].reverse().find(a => ['publish', 'publish-forced'].includes(a.action));
}
/** The first voyages (submissions of 26-28 July 2026) went online before the Publisher recorded receipts. A later
 *  new-voyage draft that shares a published slug is a collision the Publisher refuses: it must stay in view. */
const RECEIPTS_SINCE = Date.parse('2026-07-29T00:00:00Z');
export function publishedBeforeReceipts(s: { type: string; target_voyage: string | null; created_at: string }, atlas: ReadonlySet<string>): boolean {
  return s.type === 'new-voyage' && s.target_voyage != null && atlas.has(s.target_voyage) && Date.parse(s.created_at) < RECEIPTS_SINCE;
}
export function humanAuthorization(s: DeskSubmission) {
  const latest = [...s.audit].reverse().find(a => a.action === 'verdict');
  return latest?.actor === 'editor-in-chief' && latest.verdict === 'approve' ? latest : undefined;
}
export function isStageEnrichment(s: Pick<DeskSubmission, 'type'|'payload'>): boolean {
  const e = s.payload?.meta?.enrichment;
  return s.type === 'waypoint-enrichment' && e != null && typeof e === 'object';
}
/** The page of a figure of a painted world, once the crew has read it whole (lib/voyageReview.ts). */
export function isReadPage(s: Pick<DeskSubmission, 'type'|'reviews'>): boolean {
  return s.type === 'world-page' && s.reviews.some(r => r.source === 'newsroom' && r.verdict === 'confirm') && !s.reviews.some(r => r.verdict === 'refute');
}
export function submissionNextStep(s: DeskSubmission): string {
  if (publicationRecord(s)) return publicationRecord(s)?.action === 'publish-forced' ? 'Forced publication recorded — deployment not verified here' : 'Publication recorded — deployment not verified here';
  if (s.status === 'approved') {
    if (INTENT_TYPES.has(s.type)) return 'Idea recorded as approved — nothing was created or published';
    if (s.in_atlas) return 'The voyage is in the atlas — no publication was recorded for this submission';
    return humanAuthorization(s) ? 'Authorized by you — awaiting the Publisher' : 'Approved by an agent — human authorization not recorded';
  }
  if (s.status === 'changes-requested') return 'Author must address the requested changes';
  if (['rejected','curator-rejected'].includes(s.status)) return 'Rejected — inspect the recorded reasons';
  if (s.status === 'appealed') return 'Your decision on the appeal is required';
  if (INTENT_TYPES.has(s.type)) return 'Your decision on the proposal is required';
  // A stage enrichment was already accepted by the crew reviewer; lib/deskVerdict.ts asks no second review of it.
  if (isStageEnrichment(s)) return 'Crew-reviewed change to one empty field — your approval is the only step left';
  if (isReadPage(s)) return 'Read by the crew against its sources — your approval is the only step left';
  const refutes = s.reviews.filter(r => r.verdict === 'refute').length;
  if (s.reviews.length < 2 || refutes) return `Agent review: ${s.reviews.length} recorded, ${refutes} refuting — dossier needs attention`;
  return 'Agent reviews recorded — awaiting your authorization';
}
export function mayRule(s: DeskSubmission): boolean {
  return ['submitted','peer-review','human-review','changes-requested','appealed'].includes(s.status)
    || (s.status === 'approved' && !INTENT_TYPES.has(s.type) && !humanAuthorization(s) && !publicationRecord(s));
}

export function decisionQueues(groups: { needs_verdict: DeskSubmission[]; peer_review: DeskSubmission[]; history: DeskSubmission[] }) {
  const awaiting = groups.history.filter(s => s.status === 'approved' && !INTENT_TYPES.has(s.type) && mayRule(s));
  return { ...groups, needs_verdict: [...groups.needs_verdict, ...awaiting], history: groups.history.filter(s => !awaiting.includes(s)) };
}
export function appealReason(s: DeskSubmission): string {
  const row = [...s.audit].reverse().find(a => a.action === 'appeal');
  const first = Array.isArray(row?.findings) ? row.findings[0] : null;
  return Array.isArray(first) ? String(first[2] ?? 'Grounds not recorded') : 'Grounds not found in the record. Inspect the audit trail.';
}

export type EditorialLane = 'drafts' | 'ready' | 'published';
export function editorialLane(s: DeskSubmission): EditorialLane {
  // The first voyages went online before the Publisher kept receipts: the atlas itself is the evidence.
  if (publicationRecord(s) || (s.in_atlas && s.status === 'approved')) return 'published';
  if (!INTENT_TYPES.has(s.type) && (s.status === 'approved' || (s.status === 'human-review' && isReadPage(s)) || (s.status === 'human-review' && s.reviews.length >= 2 && !s.reviews.some(r => r.verdict === 'refute')))) return 'ready';
  return 'drafts';
}
