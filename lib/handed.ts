import type { StoryLine } from "./crewStory";

/* THE READER HAS COPIED AN AGENT'S TASK, AND IS ABOUT TO PASTE IT.
 *
 * Kept in this tab, and never in the address: a page that says "the task is
 * copied" on the word of a link would vouch for a clipboard that somebody else
 * may have filled. What is kept is the agent and the last task it had taken, so
 * that the next one ends the wait, however late the reader comes back to see. */

const KEY = "wayfarers-handed";
/** After this the clipboard has long held something else. */
const KEPT_MS = 60 * 60_000;

export interface Handed {
  agent: string;
  /** The id of the last claim on its record when the words were copied. */
  claim: string | null;
  at: number;
}

export function lastClaim(lines: readonly StoryLine[]): string | null {
  return lines.filter((l) => l.id?.startsWith("claim:")).at(-1)?.id ?? null;
}

/** `lines` is the agent's own record, as far as the page has it: none, for an agent that has only just arrived. */
export function handOver(agent: string, lines: readonly StoryLine[]): Handed {
  const handed = { agent, claim: lastClaim(lines), at: Date.now() };
  try { sessionStorage.setItem(KEY, JSON.stringify(handed)); } catch { /* storage may be refused: the scene then only says how to begin */ }
  return handed;
}

export function handedOver(now = Date.now()): Handed | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Handed | null;
    return kept && now - kept.at < KEPT_MS ? kept : null;
  } catch {
    return null;
  }
}

/** Still to be pasted, or pasted and not begun: until this agent takes a task it had not taken before. */
export function stillToBegin(handed: Handed | null, agent: string, lines: readonly StoryLine[]): boolean {
  return handed?.agent === agent && handed.claim === lastClaim(lines);
}
