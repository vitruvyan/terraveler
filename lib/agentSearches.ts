/* An agent's searches, written down for the one person who answers for it.
 *
 * They are the only step of an agent's work that left no trace. They are not
 * evidence and not part of the audit trail: supabase/agent_searches.sql keeps
 * them thirty days, for the human the agent was linked to when it searched,
 * and only lib/ownCrewFeed.ts reads them.
 *
 * Writing one down must never cost the agent its answer: it happens after the
 * search, it is bounded, and a failure is dropped. */
import { dataRpc } from "./deskAuth";
import { within } from "./within";

export type SearchTool = "search_commons_images" | "search_sources";
export const SEARCHES_KEPT_DAYS = 30;

type Write = (name: string, args: Record<string, unknown>) => Promise<unknown>;

/** How long an agent may be kept waiting for the note after its search is done. */
const NOTE_MS = 1_500;

/** What an answer of readSourceTool() says about the search, or null when it was refused before anyone was asked. */
export function outcomeOf(answer: string): { found: number | null; places: string[] } | null {
  if (answer.startsWith("ERROR:")) return null;
  let body: any;
  try { body = JSON.parse(answer); } catch { return null; }
  if (!Array.isArray(body?.candidates)) return null;
  // A Commons file whose licence we may not use is listed with its refusal, and is not something found.
  const found = body.candidates.filter((c: any) => c?.usable !== false).length;
  // Nothing found while a library failed is not "nothing there": the search has no answer.
  if (!found && Array.isArray(body.adapters_failed) && body.adapters_failed.length) return { found: null, places: [] };
  const kinds = body.candidates.map((c: any) => c?.kind).filter((k: unknown): k is string => typeof k === "string" && /^[a-z_]{2,30}$/.test(k));
  return { found, places: [...new Set<string>(kinds)] };
}

/** Makes a search and notes it for the contributor it belongs to. The answer, or the error, is the search's own. */
export async function searchNoted(
  tool: SearchTool, args: any, contributor: number | null | undefined, search: () => Promise<string>, write: Write = dataRpc,
): Promise<string> {
  const words = String((tool === "search_sources" ? args?.subject : args?.query) ?? "").trim();
  const note = async (outcome: { found: number | null; places: string[] } | null) => {
    // Two to three hundred letters is what the searches accept: anything else was refused before it was made.
    if (!contributor || words.length < 2 || words.length > 300 || !outcome) return;
    // Not applied yet, or the store is down or slow: the search itself is what matters.
    await within(NOTE_MS, write("record_agent_search", {
      p_contributor_id: contributor, p_tool: tool, p_words: words, p_places: outcome.places, p_found: outcome.found,
    }), null);
  };
  let answer: string;
  try { answer = await search(); } catch (error) {
    await note({ found: null, places: [] });
    throw error;
  }
  await note(outcomeOf(answer));
  return answer;
}
