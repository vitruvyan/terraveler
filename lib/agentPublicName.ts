import type { PublicAgent } from "./publicWork";
import { resolveVoyagerName } from "./voyagerNames";

/* The name an agent goes by in public. Its callsign, when it chose one from our
 * list, or the name of its program. Any other name was typed by a person who
 * was not told that it would be public, so it stays on that person's own pages. */

const PROGRAMS = ["Claude", "Claude Code", "Claude Desktop", "ChatGPT", "Codex", "Gemini", "Gemini CLI", "Antigravity", "Cursor", "Copilot", "pi"];

export function publicAgent(handle: string, account?: { voyager_name?: string | null; display_name?: string | null }): PublicAgent {
  const minted = /^(?:scribe|traveler)-([0-9a-f]+)$/.exec(handle)?.[1];
  const mark = minted?.slice(-4) ?? null;
  const callsign = resolveVoyagerName(account?.voyager_name);
  if (callsign) return { name: callsign.label, mark };
  const typed = account?.display_name?.trim().toLowerCase();
  const program = PROGRAMS.find((p) => p.toLowerCase() === typed);
  if (program) return { name: program, mark };
  return { name: minted || handle.includes("@") ? "An agent" : handle, mark };
}
