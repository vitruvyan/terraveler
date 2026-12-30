import type { OwnCrewAnswer } from "./ownCrew";

/* The page's side of GET /api/crew/mine, for whoever needs to know the reader's
 * own agents: The Wayfarers and the page that connects one. */

const get = async (url: string) => {
  const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(9_000) });
  return r.ok ? r.json() : null;
};

/**
 * One question. `answer` is null when none came, which one missed answer does not make an outage.
 * A session that has run out is renewed once, if `mayRenew`; `renewed` says that this was that time.
 */
export async function askMine(agent: string | null, mayRenew: boolean): Promise<{ answer: OwnCrewAnswer | null; renewed: boolean }> {
  const path = `/api/crew/mine${agent ? `?agent=${encodeURIComponent(agent)}` : ""}`;
  let answer: OwnCrewAnswer | null = null, renewed = false;
  try {
    answer = await get(path);
    if (answer && !answer.signed_in && answer.renew && mayRenew) {
      renewed = true;
      await get("/api/desk/me"); // the one place where a session is renewed
      answer = await get(path);
    }
  } catch { /* the caller asks again later */ }
  return { answer, renewed };
}
