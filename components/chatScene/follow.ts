import { isOver, type TaskSceneAnswer } from "@/lib/ownCrew";
import type { Chat, ToolResult } from "./chat";

/* Following one task from inside a chat: what the card knows, and when it asks again. */

/** lib/mcp/chatScene.ts, which is the server's and stays out of the card. */
const SCENE_TOOL = "read_task_scene";

/** What the ship last said about the task, and when. */
export interface News {
  answer: TaskSceneAnswer | null;
  at: number;
  /** `stale`: the latest questions went unanswered. `resting`: nothing changed for so long that nobody asks any more. */
  is: "fresh" | "stale" | "resting";
}

export type Seen =
  /** The agent is asking for the task. */
  | { is: "taking" }
  /** It did not get one, so there is nothing to show. */
  | { is: "refused" }
  /** `news` is null until the ship has answered or failed to. */
  | { is: "taken"; task: number; watch: string | null; news: News | null };

const MINUTE = 60_000;

/** How long to wait before asking again, by how long nothing has changed; null when it is time to stop. Once the task is
 *  out of the agent's hands it moves only with the crew's rounds, which are minutes apart. */
export function nextAsk(unchanged: number, inHand: boolean): number | null {
  if (inHand && unchanged < 10 * MINUTE) return 5_000;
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

/** Whether somebody can see the card, and word of when that changes. */
export interface Eyes {
  on(): boolean;
  /** Gives back the way to stop listening. */
  whenChanged(tell: () => void): () => void;
}

/** A card is out of sight when its tab is, and when the conversation has moved past it: an old conversation holds many. */
export function eyesOn(card: Element): Eyes {
  let inView = true;
  return {
    on: () => inView && !document.hidden,
    whenChanged(tell) {
      const view = new IntersectionObserver((entries) => { inView = entries.at(-1)!.isIntersecting; tell(); });
      view.observe(card);
      document.addEventListener("visibilitychange", tell);
      return () => {
        view.disconnect();
        document.removeEventListener("visibilitychange", tell);
      };
    },
  };
}

/** Asks about the task until it is over, or until nothing has happened for hours. Gives back the way to stop. */
export function follow(chat: Chat, task: number, eyes: Eyes, tell: (news: News) => void): () => void {
  let gone = false, over = false, asking = false, missed = 0, before = "";
  let moved = Date.now(), read = moved, seen = eyes.on();
  let known: TaskSceneAnswer | null = null;
  let again: ReturnType<typeof setTimeout> | undefined;
  const ask = async () => {
    if (gone || over || asking || !eyes.on()) return;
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
      read = Date.now();
      if (now !== before) moved = read;
      before = now;
      known = answer;
      over = !answer.agent || isOver(answer.moment, read);
    }
    const wait = over ? null : nextAsk(Date.now() - moved, !!known?.agent && !!known.moment.holding);
    tell({ answer: known, at: read, is: missed > 2 ? "stale" : !over && wait === null ? "resting" : "fresh" });
    if (wait !== null) again = setTimeout(ask, Math.min(wait * 2 ** missed, MINUTE));
  };
  const deaf = eyes.whenChanged(() => {
    if (eyes.on() === seen) return;
    seen = !seen;
    if (!seen) return clearTimeout(again);
    // Whoever comes back wants to know how it stands now, and what happens next.
    moved = Date.now();
    void ask();
  });
  void ask();
  return () => {
    gone = true;
    clearTimeout(again);
    deaf();
  };
}
