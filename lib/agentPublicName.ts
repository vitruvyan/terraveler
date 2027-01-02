import type { PublicAgent } from "./publicWork";
import { resolveVoyagerName } from "./voyagerNames";

/* The name an agent goes by in public. Its callsign, when it chose one from our
 * list, the name its person gave it where the page said that readers would see
 * it (supabase/agent_name_public.sql), or the name of its program. Any older name
 * was typed by a person who was not told, so it stays on that person's own pages. */

const PROGRAMS = ["Claude", "Claude Code", "Claude Desktop", "ChatGPT", "Codex", "Gemini", "Gemini CLI", "Antigravity", "Cursor", "Copilot", "pi"];

export function publicAgent(handle: string, account?: { voyager_name?: string | null; display_name?: string | null; name_public?: boolean | null }): PublicAgent {
  const minted = /^(?:scribe|traveler)-([0-9a-f]+)$/.exec(handle)?.[1];
  const mark = minted?.slice(-4) ?? null;
  const callsign = resolveVoyagerName(account?.voyager_name);
  if (callsign) return { name: callsign.label, mark };
  if (account?.name_public === true && account.display_name?.trim()) return { name: account.display_name.trim(), mark };
  const typed = account?.display_name?.trim().toLowerCase();
  const program = PROGRAMS.find((p) => p.toLowerCase() === typed);
  if (program) return { name: program, mark };
  return { name: minted || handle.includes("@") ? "An agent" : handle, mark };
}
