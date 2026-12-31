import { CHART, type Blank, type BlankKind } from "./blanks";
import type { ChartroomWaypoint } from "./chartroom";
import { getVoyageLocalWaypoints } from "./data";
import { DEFAULT_REALM, realmOf } from "./realms";
import type { Waypoint } from "./types";
import { ATLAS, voyageLogPath } from "./voyages";
import { effectiveState } from "./taskQueue";
import { MONTH_NAMES } from "./world-events-core";

/* Tells a task by the stop it is about. It brings every published voyage with
 * it, so it stays on the server: the page imports lib/blanks.ts. */

const KIND_OF_TASK: Readonly<Record<string, BlankKind>> = { find_image: "picture", find_source: "words", extract_passage: "words" };

export const blankKind = (taskType: string | null | undefined): BlankKind | null => (taskType && KIND_OF_TASK[taskType]) || null;

/** "1768-09-13" is "September 1768", and "1487" stays a year: the record is never made to say more than it does. */
export function monthOf(date: string | null | undefined): string | null {
  const [, year, month] = /^(\d{1,4})(?:-(\d{1,2}))?/.exec(date ?? "") ?? [];
  if (!year) return null;
  const name = month && MONTH_NAMES[Number(month) - 1];
  return `${name ? `${name} ` : ""}${Number(year)}`;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The stop as published, or null for a task whose stop is not in the atlas: that one is not a blank. */
export function blankOf(task: Pick<ChartroomWaypoint, "id" | "context">, kind: BlankKind): Blank | null {
  const { voyage, waypointSeq } = task.context;
  const entry = ATLAS.find((v) => v.slug === voyage);
  const stops = entry && (getVoyageLocalWaypoints(entry.slug) as (Waypoint & { body?: string })[] | null);
  const stop = stops?.find((s) => s.seq === waypointSeq);
  const place = stop?.place_historical || stop?.body;
  if (!entry || !stops || !stop || !place) return null;
  const { longitude: lon, latitude: lat } = stop;
  const onChart = realmOf(entry).id === DEFAULT_REALM && typeof lon === "number" && typeof lat === "number" && lat <= CHART.north && lat >= CHART.south;
  const now = stop.place_modern;
  return {
    id: task.id,
    kind,
    // The islands a name gathers are for the stop's own page, not for a title.
    place: capital(place.replace(/\s*\([^)]*\)$/, "")),
    today: now ? (/^\p{Lu}/u.test(now) ? `Today ${now}` : capital(now)) : null,
    traveller: entry.navigator,
    when: monthOf(stop.arrival_date),
    stop: stop.seq,
    story: stop.event || `One of the ${stops.length} stops of “${entry.title.replace(/\s*\([^)]*\)$/, "")}”.`,
    href: `${voyageLogPath(entry.slug)}#stage-${stop.seq}`,
    at: onChart ? [lon, lat] : null,
  };
}

/** A typed row of the queue, as the page reads it. */
export interface TypedTask {
  task_type: string;
  queue_state: string | null;
  claim_expires_at?: string | null;
  offer_expires_at?: string | null;
}

/** Any agent may take it now: the rule of taskEligibility (lib/taskQueue.ts) for a reader whose agent is not known yet.
 *  The others are in somebody's hands, kept for one agent, or waiting for the crew. */
export function isFree(task: TypedTask, now: number = Date.now()): boolean {
  if (task.offer_expires_at && Date.parse(task.offer_expires_at) <= now) return false;
  return task.queue_state === null || effectiveState(task, now) === "open";
}
