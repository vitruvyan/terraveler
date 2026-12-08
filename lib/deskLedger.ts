/** What the two Ledger pages open with, derived from the records already loaded for them. */
export type LedgerSummary = { figure: string; line: string; detail: string | null; quiet: boolean };

/** Activity: the searches the atlas could not answer are the one thing here that asks for a decision. */
export function activitySummary(unanswered: number): LedgerSummary {
  return {
    figure: String(unanswered), quiet: unanswered === 0, detail: unanswered ? "Add one to the Chartroom and it becomes open work; dismiss it and it leaves this list." : null,
    line: unanswered ? `${unanswered === 1 ? "search" : "searches"} the atlas could not answer` : "No unanswered search is on record.",
  };
}

export type AnalyticsFacts = { counts: { today: number; last7: number; last30: number }; truncated: boolean; daily: { day: string; n: number }[]; topPaths: { path: string; n: number }[] };

/** Analytics is history: the figure never claims the editor. A truncated month is marked, not rounded. */
export function analyticsSummary(a: AnalyticsFacts): LedgerSummary {
  const { today, last7, last30 } = a.counts;
  return {
    figure: String(today), quiet: true,
    line: today ? `${today === 1 ? "pageview" : "pageviews"} today` : "No pageview today.",
    detail: `${last7} in the last 7 days, ${last30}${a.truncated ? " or more" : ""} in the last 30.`,
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-12-08" as "8 Dec", read from the string so no time zone moves the day. */
export function dayLabel(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  return m && MONTHS[Number(m[2]) - 1] ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}` : day;
}

/** Each value as a share of the largest, for a bar; a series of zeros draws no bar at all. */
export function shares<T extends { n: number }>(rows: T[]): (T & { share: number })[] {
  const max = Math.max(0, ...rows.map(r => r.n));
  return rows.map(r => ({ ...r, share: max > 0 ? r.n / max : 0 }));
}
