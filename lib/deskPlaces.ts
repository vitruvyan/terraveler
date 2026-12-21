/* The Desk's places, written once.
 *
 * The Desk had eighteen pages behind four layers of navigation, and the same
 * list of submissions reachable from three of them. It has five places now,
 * each answering one question, and one row of filters inside each. This file
 * is the only place that knows the addresses: the rail, the filter row, the
 * routes and the redirects from every address the old index used all read it.
 *
 * Pure: no React, no fetch. test/desk-rail.test.ts holds it to the old map.
 */

export type DeskPlace = "today" | "voyages" | "sources" | "crew" | "ledger" | "settings";

/** Decisions waiting, by place. Zero and absent both print nothing: a figure on the rail is a request. */
export type DeskWaiting = Partial<Record<DeskPlace, number>>;

export type DeskFilter = {
  /** The value of ?show=. The first filter of a place is its default and is left out of the address. */
  show: string;
  label: string;
  /** Set beside the filters, not among them: a different list, not a narrower one. */
  aside?: boolean;
};

export type DeskPlaceEntry = {
  id: DeskPlace;
  label: string;
  /** The question the place answers. Said to a screen reader, and the test of whether a page belongs here. */
  question: string;
  icon: "compass" | "scroll" | "antiquity" | "mariner" | "hourglass" | "key";
  filters: DeskFilter[];
};

export const DESK_PLACES: DeskPlaceEntry[] = [
  { id: "today", label: "Today", icon: "compass", question: "What is waiting for me?", filters: [] },
  { id: "voyages", label: "Voyages", icon: "scroll", question: "What is in each voyage, and what is about to enter it?", filters: [
    { show: "everything", label: "Everything" },
    { show: "needs-you", label: "Needs you" },
    { show: "under-way", label: "Under way" },
    { show: "all", label: "All voyages", aside: true },
  ] },
  { id: "sources", label: "Sources", icon: "antiquity", question: "What may the crew quote from, and what needs checking?", filters: [
    { show: "registry", label: "Registry" },
    { show: "proposals", label: "Proposals" },
    { show: "checks", label: "Checks" },
  ] },
  { id: "crew", label: "Crew", icon: "mariner", question: "Who works on the atlas, ours and outside?", filters: [
    { show: "ships-crew", label: "Ship's crew" },
    { show: "outside-agents", label: "Outside agents" },
    { show: "people", label: "People" },
  ] },
  { id: "ledger", label: "Ledger", icon: "hourglass", question: "What happened?", filters: [
    { show: "decisions", label: "Decisions" },
    { show: "activity", label: "Activity" },
    { show: "analytics", label: "Analytics" },
  ] },
  { id: "settings", label: "Settings", icon: "key", question: "How is the Desk set up?", filters: [
    { show: "prompts", label: "System prompts" },
  ] },
];

/** The five places of the rail. Settings is a small link at its foot, not a sixth place. */
export const RAIL_PLACES = DESK_PLACES.filter((p) => p.id !== "settings");

export function deskPlace(id: string | null | undefined): DeskPlaceEntry | undefined {
  return DESK_PLACES.find((p) => p.id === id);
}

/** A valid ?show= for the place, falling back to its default. A place with no filters has none. */
export function deskShow(place: DeskPlace, show: string | null | undefined): string {
  const filters = deskPlace(place)?.filters ?? [];
  return filters.find((f) => f.show === show)?.show ?? filters[0]?.show ?? "";
}

/** The address of a place and filter. Anything in `keep` rides along (a submission, a project). */
export function deskHref(place: DeskPlace, show?: string, keep?: Record<string, string>, hash?: string): string {
  const params = new URLSearchParams();
  const chosen = deskShow(place, show);
  if (chosen && chosen !== deskShow(place, null)) params.set("show", chosen);
  for (const [k, v] of Object.entries(keep ?? {})) if (v !== "") params.set(k, v);
  const query = params.toString();
  return `/desk/${place}${query ? `?${query}` : ""}${hash ? `#${hash}` : ""}`;
}

/** The page of ideas that belong to no voyage yet. It sits where a voyage's page would, so no voyage may take this slug. */
export const NEW_VOYAGES = "new";

/** The page of one voyage, or of the ideas with no voyage. Its filters are the Voyages filters, narrowed to it. */
export function deskVoyageHref(slug: string, show?: string): string {
  const chosen = deskShow("voyages", show);
  const narrowed = slug !== NEW_VOYAGES && (chosen === "needs-you" || chosen === "under-way");
  return `/desk/voyages/${encodeURIComponent(slug)}${narrowed ? `?show=${chosen}` : ""}`;
}

/* Where each address of the old index lives now. ?tab= named a section and
   ?sub= a page of it; both are gone from the Desk's own links, and every one
   still arrives: mail, Telegram buttons, audit rows and bookmarks carry them. */
const OLD_TAB: Record<string, Record<string, [DeskPlace, string, string?]>> = {
  workspace: { "": ["voyages", "everything"] },
  content: { "": ["voyages", "all"] },
  submissions: {
    "": ["voyages", "needs-you"],
    needs_verdict: ["voyages", "needs-you"],
    peer_review: ["voyages", "under-way"],
    history: ["ledger", "decisions"],
  },
  sources: {
    "": ["sources", "proposals"],
    pending: ["sources", "proposals"],
    dossier: ["sources", "registry"],
    reverify: ["sources", "checks"],
  },
  users: {
    "": ["crew", "people"],
    humans: ["crew", "people"],
    agents: ["crew", "outside-agents"],
  },
  waypoints: { "": ["voyages", "under-way", "claimed"] },
  overview: { "": ["ledger", "activity"] },
  analytics: { "": ["ledger", "analytics"] },
  prompts: { "": ["settings", "prompts"] },
};

const OLD_PATH: Record<string, [DeskPlace, string, string?]> = {
  "/desk/home": ["today", ""],
  "/desk/projects": ["voyages", "under-way", "projects"],
  "/desk/team": ["crew", "ships-crew"],
};

type Query = Record<string, string | string[] | undefined> | URLSearchParams;
const read = (q: Query, key: string): string => {
  const v = q instanceof URLSearchParams ? q.get(key) : q[key];
  return (Array.isArray(v) ? v[0] : v) ?? "";
};
const keys = (q: Query): string[] => (q instanceof URLSearchParams ? [...new Set(q.keys())] : Object.keys(q));

/**
 * The new home of an old Desk address, or null when the address was never one
 * (a bare /desk, or a ?tab= the index never had). Everything else in the query
 * is carried over, so a link to one submission still opens that submission.
 */
export function oldDeskAddress(pathname: string, query: Query = {}): string | null {
  const keep: Record<string, string> = {};
  for (const k of keys(query)) if (k !== "tab" && k !== "sub" && k !== "show") keep[k] = read(query, k);
  /* Two spellings of one thing were in use; only `submission` was ever read. */
  if (keep.submission_id && !keep.submission) keep.submission = keep.submission_id;
  delete keep.submission_id;

  const byPath = OLD_PATH[pathname.replace(/\/$/, "")];
  if (byPath) return deskHref(byPath[0], byPath[1], keep, keep.topic_id || keep.submission ? undefined : byPath[2]);
  if (pathname.replace(/\/$/, "") !== "/desk") return null;
  const section = OLD_TAB[read(query, "tab")];
  if (!section) return null;
  const [place, show, hash] = section[read(query, "sub")] ?? section[""];
  /* One submission, named outright, is opened from the queue that can rule on it. */
  if (read(query, "tab") === "submissions" && keep.submission) return deskHref("voyages", "needs-you", keep);
  return deskHref(place, show, keep, hash);
}
