/* THE ROUTE OF A PROPOSED VOYAGE, AS DATA.
 *
 * An agent that proposes a voyage may say, next to its own words, what kind of
 * voyage it is, which sources it read and where it stops. Everything here is a
 * claim: it is checked for its shape and kept as it was given. Whether a source
 * may be used and whether a stop is true are questions for the newsroom, so
 * nothing is refused for the source it names. No quotation and no coordinate is
 * taken: a quotation enters the atlas only from a receipt, and the ship places
 * a stop on the map by itself. */

import { badText } from "./gate";
import type { TravelMode } from "./realms";
import type { VoyageKind } from "./types";

export interface ProposedSource {
  url: string;
  title: string;
  /** What of the voyage it tells, in the agent's words. */
  covers?: string;
}

export interface ProposedStop {
  /** As the source names it. */
  place: string;
  modern_name?: string;
  /** A year, a month or a day: "1521", "1521-04", "1521-04-27". A year before the common era has a minus. */
  date?: string;
  /** Which of the voyage's sources tell of it, counted from 1. */
  sources?: number[];
  /** The page of an openly licensed picture. */
  image?: string;
}

export interface VoyageItinerary {
  kind: VoyageKind;
  /** On Earth: how they travelled. */
  travel?: TravelMode;
  /** Off Earth and on the ground: which world. */
  body?: string;
  sources: ProposedSource[];
  stops: ProposedStop[];
}

export const MAX_STOPS = 40;
const MAX_SOURCES = 20;
const KINDS: readonly VoyageKind[] = ["earth", "surface", "space"];
const TRAVEL: readonly TravelMode[] = ["sea", "land", "mixed"];

const short = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);
const text = (description: string) => ({ type: "string", description });

/** What propose_idea says about it to an agent (lib/mcp/catalogue.ts). */
export const ITINERARY_SCHEMA = {
  type: "object",
  description:
    "New voyage only, and worth giving: the route as data. Your human watches it being drawn, stop by stop, and the crew starts from it. " +
    "Everything in it is recorded as your claim, not as verified. No quotations and no coordinates.",
  required: ["kind", "stops"],
  additionalProperties: false,
  properties: {
    kind: { type: "string", enum: KINDS, description: "earth = on this planet; surface = on the ground of another world (a rover, a moonwalk); space = between worlds (a probe)" },
    travel: { type: "string", enum: TRAVEL, description: "earth only: how they travelled" },
    body: text("surface only: the world, for example Moon or Mars"),
    sources: {
      type: "array", maxItems: MAX_SOURCES, description: "the sources you read, for the voyage as a whole; include its Wikipedia article, which orients the writers",
      items: {
        type: "object", required: ["url", "title"], additionalProperties: false,
        properties: { url: text("https address of the text or the record"), title: text("author, title, year"), covers: text("what of the voyage it tells") },
      },
    },
    stops: {
      type: "array", minItems: 1, maxItems: MAX_STOPS, description: "in the order of the voyage",
      items: {
        type: "object", required: ["place"], additionalProperties: false,
        properties: {
          place: text("as the source names it; in space, the body or the region"),
          modern_name: text("today's name, if it is another"),
          date: text("YYYY, YYYY-MM or YYYY-MM-DD, only as precise as the source; leave it out when the source does not say"),
          sources: { type: "array", items: { type: "integer", minimum: 1 }, description: "which entries of sources tell of this stop, counted from 1" },
          image: text("https page of a public-domain or openly licensed picture, if you found one"),
        },
      },
    },
  },
} as const;

const DATE = /^(-?\d{1,4})(?:-(\d{2})(?:-(\d{2}))?)?$/;
const isDate = (value: string): boolean => {
  const [, year, month, day] = DATE.exec(value) ?? [];
  if (!year) return false;
  const m = month ? Number(month) : 1, d = day ? Number(day) : 1;
  // 2000 has a 29 February: whether that year had one is for the newsroom.
  return m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(2000, m, 0)).getUTCDate();
};

const isAddress = (value: string): boolean => {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password;
  } catch { return false; }
};

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** The itinerary, or a sentence that says what to put right. */
export function readItinerary(given: unknown): VoyageItinerary | string {
  if (!isRecord(given)) return "itinerary must be an object with kind and stops.";
  let wrong: string | null = null;
  const refuse = (why: string) => { wrong ??= why; };
  const field = (of: Record<string, unknown>, key: string, where: string, most: number, required = false): string | undefined => {
    const value = of[key];
    if (value == null || (typeof value === "string" && !value.trim())) {
      if (required) refuse(`${where}.${key} is required.`);
      return undefined;
    }
    const bad = badText({ [key]: value }, [key]);
    if (bad) refuse(`${where}: ${bad}`);
    else if ((value as string).trim().length > most) refuse(`${where}.${key} is longer than ${most} characters.`);
    return String(value).replace(/\s+/g, " ").trim() || undefined;
  };
  const list = (key: "sources" | "stops", most: number): Record<string, unknown>[] => {
    const value = given[key] ?? [];
    if (!Array.isArray(value) || !value.every(isRecord)) refuse(`itinerary.${key} must be a list of objects.`);
    else if (value.length > most) refuse(`itinerary.${key} holds at most ${most} entries.`);
    else return value;
    return [];
  };

  const kind = given.kind as VoyageKind, travel = given.travel as TravelMode | undefined;
  if (!KINDS.includes(kind)) refuse(`itinerary.kind must be one of ${KINDS.join(", ")}.`);
  if (travel != null && !TRAVEL.includes(travel)) refuse(`itinerary.travel must be one of ${TRAVEL.join(", ")}.`);
  const body = field(given, "body", "itinerary", 60);

  const sources = list("sources", MAX_SOURCES).map((source, i): ProposedSource => {
    const where = `itinerary.sources[${i + 1}]`;
    const url = field(source, "url", where, 1000, true) ?? "", title = field(source, "title", where, 300, true) ?? "";
    if (url && !isAddress(url)) refuse(`${where}.url is not a web address.`);
    const covers = field(source, "covers", where, 300);
    return { url, title, ...(covers && { covers }) };
  });
  const stops = list("stops", MAX_STOPS).map((stop, i): ProposedStop => {
    const where = `itinerary.stops[${i + 1}]`;
    const place = field(stop, "place", where, 160, true) ?? "", modern_name = field(stop, "modern_name", where, 160);
    const date = field(stop, "date", where, 40), image = field(stop, "image", where, 1000);
    if (date && !isDate(date)) refuse(`${where}.date must be YYYY, YYYY-MM or YYYY-MM-DD.`);
    if (image && !isAddress(image)) refuse(`${where}.image is not a web address.`);
    const from = stop.sources ?? [];
    if (!Array.isArray(from) || !from.every((n) => Number.isInteger(n) && n >= 1 && n <= sources.length)) {
      refuse(`${where}.sources must be numbers of entries in itinerary.sources, counted from 1.`);
      return { place };
    }
    return { place, ...(modern_name && { modern_name }), ...(date && { date }), ...(from.length && { sources: [...new Set(from as number[])] }), ...(image && { image }) };
  });
  if (!stops.length) refuse("itinerary.stops needs at least one stop.");
  if (wrong) return wrong;
  return { kind, ...(kind === "earth" && travel && { travel }), ...(kind === "surface" && body && { body }), sources, stops };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2 March 1972", "March 1972", "1972", "300 BC". */
export function dateInWords(date: string): string {
  const [, year, month, day] = DATE.exec(date) ?? [];
  if (!year) return date;
  const n = Number(year), named = n < 0 ? `${-n} BC` : String(n);
  return [day && Number(day), month && MONTHS[Number(month) - 1], named].filter(Boolean).join(" ");
}

const WORDS_MOST = 900;

/** For a model that reads plain text, such as the dispatcher's. The sources come first: without them a voyage may be
 *  turned down, and it is the stops that a limit can cut. What is stored may be older than these rules. */
export function itineraryInWords(stored: unknown): string {
  const itinerary = readItinerary(stored);
  if (typeof itinerary === "string") return "";
  const { kind, travel, body, stops, sources } = itinerary;
  return [
    `voyage: ${[kind, travel, body].filter(Boolean).join(", ")}`,
    sources.length && `sources as proposed: ${sources.map((s) => `${short(s.title, 60)}, ${s.url}`).join("; ").slice(0, WORDS_MOST / 2)}`,
    `${stops.length} stops as proposed: ${stops.map((s) => (s.date ? `${s.place} (${s.date})` : s.place)).join("; ")}`,
  ].filter(Boolean).join(" — ").slice(0, WORDS_MOST);
}

/** A description with the route behind it, for the same readers. Where a reader cuts at `most` characters, it is the
 *  description that gives way: the sources stand in the route. A rule that counts words must not be given this: it
 *  would take our own word "voyage" for the agent's. */
export function withRoute(description: unknown, stored: unknown, most = Infinity): string {
  const route = itineraryInWords(stored), own = String(description ?? "");
  return [route ? own.slice(0, most - route.length - 3) : own, route].filter(Boolean).join(" — ");
}
