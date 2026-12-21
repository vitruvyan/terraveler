import { ATLAS, isVoyageSlug, type VoyageSlug } from "./voyages";

/* THE HOME PAGE SHOWS A DECLARED VOYAGE, NOT A DIE ROLL.
 *
 * "/" used to pick a voyage at random on every request. A random page cannot
 * be shared ("look at this" opened something else for the person you sent it
 * to), cannot be bookmarked, loses itself on reload, and told search engines
 * it was Bougainville while showing anyone else. Its metadata said one voyage
 * and its JSON-LD another.
 *
 * The featured voyage is an editorial decision, written here: one voyage per
 * week, in the order of FEATURED_ROTATION. The week turns on Monday, 00:00 UTC,
 * so everyone sees the same voyage during the same week and its metadata
 * agrees with it. The editor curates the list by editing it; until then it is
 * the whole atlas, in the atlas's own order.
 *
 * The page then writes the voyage's own address into the bar
 * (history.replaceState), so what a reader copies is /voyage/<slug> — a link
 * that will still show the same voyage next week. */
export const FEATURED_ROTATION: readonly VoyageSlug[] = ATLAS.map((v) => v.slug).filter(isVoyageSlug);

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/* 1970-01-05 was a Monday: weeks counted from it turn on Mondays. */
const FIRST_MONDAY_MS = Date.UTC(1970, 0, 5);

export function featuredVoyage(now: Date = new Date(), rotation: readonly string[] = FEATURED_ROTATION): string {
  if (rotation.length === 0) return ATLAS[0].slug;
  const week = Math.floor((now.getTime() - FIRST_MONDAY_MS) / WEEK_MS);
  const i = ((week % rotation.length) + rotation.length) % rotation.length;
  return rotation[i];
}
