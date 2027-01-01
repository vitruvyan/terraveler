/**
 * The crew's own review of a newsroom submission (Carta v0.9 §10.4: review belongs to the crew).
 *
 * A submission compiled from a newsroom dossier (lib/dossierCompiler.ts) was already reviewed inside
 * the editorial graph: its reviewer tasks wrote verdicts and issues to editorial_results. Those
 * verdicts are the dossier the editor rules with. Before this module the Desk read only the legacy
 * `reviews` table (outside peer review, Carta v0.8) and showed "0 reviews" for a submission both
 * newsroom reviewers had sent back.
 *
 * The payload only names the reviewer task ids (provenance.reviews); it is not trusted for the
 * verdicts. A named task is kept only if, in the database: it is a reviewer task of the topic
 * provenance.dossier.topic_id names; it reviewed the writer task behind provenance.dossier.result_ids
 * (its dependency_id, the binding lib/editorialPreview.ts uses); and its result is a well-formed review
 * (ready-for-editor with no issues, or another verdict). Only submissions by the newsroom's own
 * contributor (the compiler writes as 'terraveler-pipeline') are read at all.
 *
 * Mapping to the dossier vocabulary: 'ready-for-editor' confirms; any other verdict refutes.
 */
type Read = (method: "GET", path: string) => Promise<any>;

export type NewsroomReview = {
  submission_id: number;
  task_id: number;
  reviewer: { handle: string };
  verdict: "confirm" | "refute";
  newsroom_verdict: string;
  findings: string[];
  created_at: string | null;
  source: "newsroom";
};

type SubLike = { id: number; payload?: any; contributor_id?: number | string | null };

/** The compiler's author. A submission by anyone else carries no newsroom dossier. */
export const NEWSROOM_HANDLE = "terraveler-pipeline";

/** The reviewer task ids and topic a submission's provenance names, or null. Pure. */
export function namedReviews(payload: any): { topic_id: number; task_ids: number[]; writer_result_id: number } | null {
  const prov = payload?.provenance;
  const topic = Number(prov?.dossier?.topic_id);
  if (!Number.isSafeInteger(topic) || topic <= 0 || !Array.isArray(prov?.reviews)) return null;
  const ids = [...new Set(prov.reviews.map((r: any) => Number(r?.task_id)).filter((n: number) => Number.isSafeInteger(n) && n > 0))] as number[];
  const writer = Array.isArray(prov.dossier?.result_ids) ? Number(prov.dossier.result_ids[0]) : NaN;
  if (!Number.isSafeInteger(writer) || writer <= 0) return null;
  return ids.length ? { topic_id: topic, task_ids: ids, writer_result_id: writer } : null;
}

/**
 * A voyage drafted by outside Scribes (Carta v0.12 section 5) was read whole by the crew before it was submitted. The review is
 * found from the database's own link, draft.submission_id; nothing the payload says is used. Unreadable means none.
 */
async function voyageDraftReviews(read: Read, subs: SubLike[]): Promise<NewsroomReview[]> {
  const pages = new Set(subs.filter((s) => s.payload?.meta?.type === "world-page").map((s) => Number(s.id)));
  const ids = subs.filter((s) => s.payload?.meta?.type === "new-voyage" || pages.has(Number(s.id))).map((s) => Number(s.id)).filter((n) => Number.isSafeInteger(n) && n > 0);
  if (!ids.length) return [];
  try {
    const drafts = await read("GET", `editorial_voyage_drafts?submission_id=in.(${ids.join(",")})&state=eq.accepted&select=id,submission_id`);
    if (!Array.isArray(drafts) || !drafts.length) return [];
    const reviews = await read("GET", `editorial_voyage_draft_reviews?draft_id=in.(${drafts.map((d: any) => Number(d.id)).join(",")})&outcome=eq.accepted&select=id,draft_id,model,created_at`);
    return (Array.isArray(reviews) ? reviews : []).map((r: any) => {
      const id = Number(drafts.find((d: any) => Number(d.id) === Number(r.draft_id)).submission_id);
      return { submission_id: id, task_id: Number(r.id),
        reviewer: { handle: pages.has(id) ? "crew review of the page" : "crew review of the whole voyage" }, verdict: "confirm" as const, newsroom_verdict: "accepted", findings: [],
        created_at: r.created_at ?? null, source: "newsroom" as const };
    });
  } catch { return []; }
}

/** Newsroom reviews for each submission, verified against the database. Unreadable means none. */
export async function newsroomReviewsFor(read: Read, subs: SubLike[]): Promise<Map<number, NewsroomReview[]>> {
  const out = new Map<number, NewsroomReview[]>();
  for (const r of await voyageDraftReviews(read, subs)) out.set(r.submission_id, [...(out.get(r.submission_id) ?? []), r]);
  const candidates = subs.map((s) => ({ s, n: namedReviews(s.payload) })).filter((x) => x.n);
  if (!candidates.length) return out;
  let tasks: any[] = [], results: any[] = [], writers: any[] = [], named: typeof candidates = [];
  try {
    const author = await read("GET", `contributors?handle=eq.${NEWSROOM_HANDLE}&select=id&limit=1`);
    const authorId = Array.isArray(author) ? Number(author[0]?.id) : NaN;
    named = candidates.filter((x) => Number.isSafeInteger(authorId) && Number(x.s.contributor_id) === authorId);
    const ids = [...new Set(named.flatMap((x) => x.n!.task_ids))];
    if (!ids.length) return out;
    const list = ids.join(","), wlist = [...new Set(named.map((x) => x.n!.writer_result_id))].join(",");
    [tasks, results, writers] = await Promise.all([
      read("GET", `editorial_tasks?id=in.(${list})&select=id,topic_id,role,dependency_id`),
      read("GET", `editorial_results?task_id=in.(${list})&order=id.desc&select=task_id,result,created_at`),
      read("GET", `editorial_results?id=in.(${wlist})&select=id,task_id`),
    ]);
  } catch { return out; }
  const writerTask = new Map((Array.isArray(writers) ? writers : []).map((w: any) => [Number(w.id), Number(w.task_id)]));
  const taskBy = new Map((Array.isArray(tasks) ? tasks : []).map((t: any) => [Number(t.id), t]));
  const resultBy = new Map<number, any>();
  for (const r of Array.isArray(results) ? results : []) if (!resultBy.has(Number(r.task_id))) resultBy.set(Number(r.task_id), r);

  for (const { s, n } of named) {
    const list: NewsroomReview[] = [];
    for (const id of n!.task_ids) {
      const t = taskBy.get(id), r = resultBy.get(id);
      if (!t || t.role !== "reviewer" || Number(t.topic_id) !== n!.topic_id) continue;
      const wt = writerTask.get(n!.writer_result_id);
      if (wt === undefined || Number(t.dependency_id) !== wt) continue;
      const res = r?.result;
      if (!res || res.kind !== "review" || typeof res.verdict !== "string" || !Array.isArray(res.issues)) continue;
      // A confirm with open issues is malformed (lib/editorialPreview.ts validOne): never a clean review.
      if (res.verdict === "ready-for-editor" && res.issues.length) continue;
      const agent = String(res.candidate?.agent_key ?? "").slice(0, 80);
      list.push({
        submission_id: s.id, task_id: id,
        reviewer: { handle: agent ? `newsroom reviewer · ${agent}` : "newsroom reviewer" },
        verdict: res.verdict === "ready-for-editor" ? "confirm" : "refute",
        newsroom_verdict: res.verdict,
        findings: (Array.isArray(res.issues) ? res.issues : []).filter((x: unknown) => typeof x === "string").slice(0, 50),
        created_at: r.created_at ?? null,
        source: "newsroom",
      });
    }
    if (list.length) out.set(s.id, list);
  }
  return out;
}
