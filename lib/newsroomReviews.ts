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
 * verdicts. Each named task is read from the database and kept only if it is a reviewer task of the
 * same topic as provenance.dossier.topic_id with a recorded review result.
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

type SubLike = { id: number; payload?: any };

/** The reviewer task ids and topic a submission's provenance names, or null. Pure. */
export function namedReviews(payload: any): { topic_id: number; task_ids: number[] } | null {
  const prov = payload?.provenance;
  const topic = Number(prov?.dossier?.topic_id);
  if (!Number.isSafeInteger(topic) || topic <= 0 || !Array.isArray(prov?.reviews)) return null;
  const ids = [...new Set(prov.reviews.map((r: any) => Number(r?.task_id)).filter((n: number) => Number.isSafeInteger(n) && n > 0))] as number[];
  return ids.length ? { topic_id: topic, task_ids: ids } : null;
}

/** Newsroom reviews for each submission, verified against the database. Unreadable means none. */
export async function newsroomReviewsFor(read: Read, subs: SubLike[]): Promise<Map<number, NewsroomReview[]>> {
  const out = new Map<number, NewsroomReview[]>();
  const named = subs.map((s) => ({ s, n: namedReviews(s.payload) })).filter((x) => x.n);
  const ids = [...new Set(named.flatMap((x) => x.n!.task_ids))];
  if (!ids.length) return out;
  let tasks: any[] = [], results: any[] = [];
  try {
    const list = ids.join(",");
    [tasks, results] = await Promise.all([
      read("GET", `editorial_tasks?id=in.(${list})&select=id,topic_id,role`),
      read("GET", `editorial_results?task_id=in.(${list})&order=id.desc&select=task_id,result,created_at`),
    ]);
  } catch { return out; }
  const taskBy = new Map((Array.isArray(tasks) ? tasks : []).map((t: any) => [Number(t.id), t]));
  const resultBy = new Map<number, any>();
  for (const r of Array.isArray(results) ? results : []) if (!resultBy.has(Number(r.task_id))) resultBy.set(Number(r.task_id), r);

  for (const { s, n } of named) {
    const list: NewsroomReview[] = [];
    for (const id of n!.task_ids) {
      const t = taskBy.get(id), r = resultBy.get(id);
      if (!t || t.role !== "reviewer" || Number(t.topic_id) !== n!.topic_id) continue;
      const res = r?.result;
      if (!res || res.kind !== "review" || typeof res.verdict !== "string") continue;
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
