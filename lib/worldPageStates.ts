/**
 * Where the pages not yet written stand, for the readers of a painted world. Only what a reader may know: that a page is
 * open, being written, being read, or on the editor's desk; never by whom, never a word of a draft.
 */
import type { Sb } from "./taskDeliveryTool";
import { effectiveState } from "./taskQueue";

/** A figure that is not in the answer has nobody on its page. `task` is there only while an agent may take it. */
export type PageState = { state: "open"; task: number } | { state: "writing" | "reading" | "desk" };
export type PageStates = Record<string, PageState>;

type Draft = { id: number; figure: string; state: string; submission_id: number | null };
type Task = { id: number; draft_id: number; queue_state: string | null; claim_expires_at?: string | null; offer_expires_at?: string | null };

/** Pure. A page the editor refused is blank again, and one whose writer let the time run out is open again. Of a page the crew took over nothing is said: nobody writes it or reads it at that moment. */
export function pageStates(drafts: Draft[], tasks: Task[], refused: ReadonlySet<number>, now: number = Date.now()): PageStates {
  const out: PageStates = {};
  for (const d of [...drafts].sort((a, b) => Number(a.id) - Number(b.id))) {
    if (d.state === "accepted") {
      if (d.submission_id === null || !refused.has(Number(d.submission_id))) out[d.figure] = { state: "desk" };
      continue;
    }
    const task = d.state === "drafting" ? tasks.find((t) => Number(t.draft_id) === Number(d.id)) : undefined, stands = task && effectiveState(task, now);
    if (stands === "in_review") out[d.figure] = { state: "reading" };
    else if (stands === "claimed") out[d.figure] = { state: "writing" };
    else if (task && stands === "open") out[d.figure] = { state: "open", task: Number(task.id) };
  }
  return out;
}

export async function readPageStates(sb: Sb, world: string): Promise<PageStates> {
  const rows = async (path: string): Promise<any[]> => { const r = await sb("GET", path); if (!Array.isArray(r)) throw new Error("unreadable answer from the database"); return r; };
  const drafts = await rows(`editorial_voyage_drafts?world=eq.${encodeURIComponent(world)}&state=in.(drafting,accepted)&select=id,figure,state,submission_id&limit=500`);
  const list = (xs: unknown[]) => xs.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0).join(",");
  const live = list(drafts.filter((d) => d.state !== "accepted").map((d) => d.id)), sent = list(drafts.map((d) => d.submission_id));
  const [tasks, refused] = await Promise.all([
    live ? rows(`editorial_gaps?draft_id=in.(${live})&task_type=eq.write_stage&select=id,draft_id,queue_state,claim_expires_at,offer_expires_at&limit=500`) : [],
    sent ? rows(`submissions?id=in.(${sent})&status=in.(rejected,curator-rejected)&select=id&limit=500`) : [],
  ]);
  return pageStates(drafts, tasks, new Set(refused.map((s) => Number(s.id))));
}
