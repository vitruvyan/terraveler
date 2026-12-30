import { isOver, type TaskSceneAnswer } from "@/lib/ownCrew";
import type { Chat, ToolResult } from "./chat";

/* Following one task from inside a chat: what the card knows, and when it asks again. */

/** lib/mcp/chatScene.ts, which is the server's and stays out of the card. */
const SCENE_TOOL = "read_task_scene";

export type Seen =
  /** The agent is asking for the task. */
  | { is: "taking" }
  /** It did not get one, so there is nothing to show. */
  | { is: "refused" }
  /** `answer` is null until the ship has answered once; `stale`: the last questions went unanswered. */
  | { is: "taken"; task: number; watch: string | null; answer: TaskSceneAnswer | null; stale: boolean };

const MINUTE = 60_000;

/** How long to wait before asking again, by how long nothing has changed; null when it is time to stop. */
export function nextAsk(unchanged: number): number | null {
  if (unchanged < 10 * MINUTE) return 5_000;
  if (unchanged < 60 * MINUTE) return 20_000;
  return unchanged < 180 * MINUTE ? MINUTE : null;
}

const number = (value: unknown) => (Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null);

/** The task that a claim took, or null when it took none. */
export function taken(args: Record<string, unknown>, result: ToolResult): { task: number; watch: string | null } | null {
  const claimed = result.structuredContent?.claimed as { id?: unknown } | undefined;
  const task = result.isError || !claimed ? null : number(claimed.id ?? args.task_id);
  const watch = result.structuredContent?.watch_url;
  return task === null ? null : { task, watch: typeof watch === "string" ? watch : null };
}

/** Asks about the task until it is over, or until nothing has happened for hours. Gives back the way to stop. */
export function follow(chat: Chat, task: number, tell: (answer: TaskSceneAnswer | null, stale: boolean) => void): () => void {
  let gone = false, over = false, asking = false, missed = 0, moved = Date.now(), before = "";
  let known: TaskSceneAnswer | null = null;
  let again: ReturnType<typeof setTimeout> | undefined;
  const ask = async () => {
    if (gone || over || asking || document.hidden) return; // a hidden card asks nothing, and asks at once when it is seen again
    asking = true;
    clearTimeout(again);
    const answer = await chat.callTool(SCENE_TOOL, { task_id: task })
      .then((r) => (!r.isError && r.structuredContent && "agent" in r.structuredContent ? r.structuredContent as unknown as TaskSceneAnswer : null))
      .catch(() => null);
    asking = false;
    if (gone) return;
    const now = JSON.stringify(answer);
    if (!answer) missed++;
    else {
      missed = 0;
      if (now !== before) moved = Date.now();
      before = now;
      known = answer;
      over = !answer.agent || isOver(answer.moment, Date.now());
    }
    tell(known, missed > 2);
    const wait = over ? null : nextAsk(Date.now() - moved);
    if (wait !== null) again = setTimeout(ask, Math.min(wait * 2 ** missed, MINUTE));
  };
  const seen = () => void ask();
  document.addEventListener("visibilitychange", seen);
  void ask();
  return () => {
    gone = true;
    clearTimeout(again);
    document.removeEventListener("visibilitychange", seen);
  };
}
