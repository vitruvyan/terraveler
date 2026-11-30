import { CARTA_VERSION } from "@/lib/carta";
import type { CompileReport } from "@/lib/dossierCompiler";

type Read = (method: string, path: string) => Promise<any>;
type Write = (method: string, path: string, body?: unknown) => Promise<any>;
export type TaskSummary = { created: number; existing: number };

// Only the two drops a fresh source can repair (docs/AGENT_TASK_QUEUE.md §7). A quotation, a
// missing date or a malformed record is the writer's to fix, not a search task.
const REPAIRABLE = new Set(["no consulted passage names this place", "every cited reference failed verification"]);

// Navigator nationality (voyages -> navigators.nationality) to the language the period sources
// are written in. Unknown nationalities yield no hint; English is always appended.
const LANGUAGE_OF: Record<string, string> = {
  french: "fr", english: "en", british: "en", spanish: "es", portuguese: "pt", dutch: "nl", italian: "it",
  venetian: "it", genoese: "it", german: "de", russian: "ru", danish: "da", swedish: "sv", norwegian: "no",
};

export function languageHints(nationality: unknown): string[] {
  const own = typeof nationality === "string" ? LANGUAGE_OF[nationality.trim().toLowerCase()] : undefined;
  return own && own !== "en" ? [own, "en"] : ["en"];
}

const text = (v: unknown, max: number): string | null => typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;

/** The dropped waypoints a find_source task can repair, as public task data only (never dossier text). */
export function findSourceTargets(report: CompileReport, draft: any, hints: string[]) {
  const waypoints: any[] = Array.isArray(draft?.waypoints) ? draft.waypoints : [];
  const out: { seq: number; place_historical: string; place_modern: string | null; arrival_date: string; language_hints: string[] }[] = [];
  for (const d of report.dropped) {
    if (d.kind !== "waypoint" || !REPAIRABLE.has(d.reason)) continue;
    const seq = Number(/^seq (\d+)$/.exec(d.id)?.[1]);
    const w = waypoints.find(x => x?.sequence === seq);
    const place = text(w?.place_historical, 200), arrival = text(w?.arrival_date, 40);
    if (!Number.isSafeInteger(seq) || !place || !arrival || arrival.length < 4) continue;
    out.push({ seq, place_historical: place, place_modern: text(w?.place_modern, 200), arrival_date: arrival, language_hints: hints });
  }
  return out;
}

/**
 * Create the find_source tasks for a confirmed compile. Never throws: a failure is a warning,
 * because the compile itself must not fail on it.
 */
export async function createFindSourceTasks(topicId: number, voyage: string, report: CompileReport, draft: any,
  read: Read, write: Write): Promise<{ tasks?: TaskSummary; warning?: string }> {
  try {
    let hints = languageHints(null);
    try {
      const rows = await read("GET", `voyages?slug=eq.${encodeURIComponent(voyage)}&select=navigators(nationality)&limit=1`);
      const nav = Array.isArray(rows) ? rows[0]?.navigators : null;
      hints = languageHints((Array.isArray(nav) ? nav[0] : nav)?.nationality);
    } catch { /* hints fall back to English; the task is still useful */ }
    const waypoints = findSourceTargets(report, draft, hints);
    if (!waypoints.length) return { tasks: { created: 0, existing: 0 } };
    const r = await write("POST", "rpc/editorial_create_find_source_tasks", { p_topic_id: topicId, p_voyage: voyage, p_waypoints: waypoints, p_carta: CARTA_VERSION });
    const res = Array.isArray(r) ? r[0] : r;
    if (!Number.isSafeInteger(res?.created) || !Number.isSafeInteger(res?.existing)) throw new Error("Invalid response");
    return { tasks: { created: res.created, existing: res.existing } };
  } catch {
    return { warning: "The dossier was compiled, but its find_source tasks could not be created; recompile to retry (it is idempotent)." };
  }
}
