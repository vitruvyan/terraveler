import { PROMPT_KEYS, PROMPT_LABEL, type PromptKey } from "@/lib/promptRegistry";

export type PromptRecord = { id: number; prompt_key: PromptKey; version: number; body: string; notes: string | null; created_at: string; created_by: string | null };
export type PromptRow = { key: PromptKey; label: string; current: PromptRecord | undefined; earlier: PromptRecord[] };

/** One row per registered prompt, in registry order; the highest version is the one in force. */
export function promptRows(versions: PromptRecord[]): PromptRow[] {
  return PROMPT_KEYS.map(key => {
    const own = versions.filter(v => v.prompt_key === key).sort((a, b) => b.version - a.version);
    return { key, label: PROMPT_LABEL[key], current: own[0], earlier: own.slice(1) };
  });
}

/** "2026-12-08T…" as "8 Dec 2026", read from the string so no time zone moves the day. */
export function recordDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  const month = m && ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1];
  return m && month ? `${Number(m[3])} ${month} ${m[1]}` : iso;
}

/** The registry is a record, not a queue: its figure never claims the editor. A prompt with no version is said. */
export function promptsSummary(versions: PromptRecord[]): { figure: string; line: string; detail: string | null; quiet: true } {
  const rows = promptRows(versions), written = rows.filter(r => r.current), missing = rows.length - written.length;
  const latest = written.map(r => r.current!).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return {
    figure: String(written.length), quiet: true,
    line: written.length ? `${written.length === 1 ? "prompt steers" : "prompts steer"} the agents` : "No prompt is on record.",
    detail: [missing ? `${missing} ${missing === 1 ? "has" : "have"} no version yet.` : "", latest ? `Last change: ${PROMPT_LABEL[latest.prompt_key]}, ${recordDay(latest.created_at)}.` : ""].filter(Boolean).join(" ") || null,
  };
}
