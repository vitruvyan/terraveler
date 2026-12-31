/* Where the atlas can take you, written once.
 *
 * It was written three times: in SiteHeader, and again in each of the two map
 * experiences, which built the same compass menu separately. Two reforms then
 * passed the map by — `20f321a` took Search out of the navigation on the
 * argument that searching is an action rather than a destination, and
 * `c1cb205` added the crew's watch bill — and neither reached the maps,
 * because nobody knew there were two more copies to change. The map menu has
 * been offering a door the site retired and hiding one the site added.
 *
 * A destination list is not layout, so it does not belong to whichever shell
 * happens to draw it. test/layout.test.ts checks the two shells still agree.
 *
 * THE SHAPE, AND WHY IT IS THE SAME EVERYWHERE.
 *
 * The list was single-sourced and still read as two menus: flat on the map,
 * grouped in the header, with the crew filed under "The project" in one and
 * beside the Chartroom in the other. A reader moving from the map to a page
 * met a different menu and had to learn it again. Now there is one shape —
 * MENU, five entries in one order — and every shell draws that shape:
 *
 *   Atlas          what the site is
 *   The Wayfarers  who makes it        — "Agents at work", always said beside it
 *   How it works   how it is made
 *   The Chartroom  how to take part    — "Contribute", always said beside it
 *   About          the project itself  — the project, the Magna Carta
 *
 * A branded name never travels alone: "The Chartroom" means nothing to a
 * first visitor, so its plain descriptor goes wherever it goes. Where there is
 * room (the map menu, the phone menu, the footer) a group shows its pages
 * beneath it; in the header bar the Chartroom is a door and About a
 * disclosure, because the bar is one line.
 */

export type Destination = { href: string; label: string };

/** A top-level entry: a door, optionally with the pages behind it. */
export type MenuEntry = Destination & {
  /** Plain words beside a branded name: "Contribute" beside "The Chartroom". */
  descriptor?: string;
  /** The pages one level down, shown where a shell has room for them. */
  items?: Destination[];
  /** Header bar only: open the items as a disclosure instead of linking. */
  disclosure?: boolean;
};

/* Named because more than the menu needs them. Searching is an action, not a
   destination — but it has to LAND somewhere, and that somewhere is the atlas.
   Written out by hand it would break in silence the day the atlas moved. */
export const ATLAS: Destination = { href: "/voyages", label: "Atlas" };
export const HOW_IT_WORKS: Destination = { href: "/how-it-works", label: "How it works" };
export const CHARTROOM: Destination = { href: "/contribute", label: "The Chartroom" };
/** @deprecated Use CHARTROOM; the href remains stable for existing links. */
export const CONTRIBUTE = CHARTROOM;
export const ABOUT: Destination = { href: "/about", label: "About" };
/* Watching the crew is a reason to come, not a way of taking part, so it left the
   Chartroom for a door of its own (December 2026). It is /wayfarers and must not
   become /crew: that address was a permanent redirect to /contribute?mode=crew,
   browsers remember those, and a remembered one would send its reader in a circle. */
export const CREW: MenuEntry = { href: "/wayfarers", label: "The Wayfarers", descriptor: "Agents at work" };
/** One agent at the crew's table. The address names the agent; the page shows it only to the person who answers for it. */
export const watchPath = (agent: string, approved = false): string =>
  `${CREW.href}?agent=${encodeURIComponent(agent)}${approved ? "&approved=1" : ""}`;
export const CONNECT_AGENT: Destination = { href: "/contribute?mode=agent-setup", label: "Connect your agent" };
/** The same page, for a reader who has already chosen what their agent will do first. */
export const connectFor = (task: number): string => `${CONNECT_AGENT.href}&task=${task}`;
/** The Chartroom, opened at one of its blanks. */
export const blankPath = (task: number): string => `${CHARTROOM.href}?task=${task}`;
export const MAGNA_CARTA: Destination = { href: "/magna-carta", label: "The Magna Carta" };

/** The Chartroom's own rooms, in the order its tabs present them. */
export const CHARTROOM_ROOMS: Destination[] = [
  { href: "/contribute?mode=ongoing", label: "Fill a blank" },
  { href: "/contribute?mode=propose", label: "Propose" },
  { href: "/contribute?mode=sources", label: "Sources" },
  CONNECT_AGENT,
];

export const PROJECT: Destination[] = [
  { href: ABOUT.href, label: "The project" },
  MAGNA_CARTA,
];

/** The one menu. Every shell draws this, in this order. */
export const MENU: MenuEntry[] = [
  ATLAS,
  CREW,
  HOW_IT_WORKS,
  { ...CHARTROOM, descriptor: "Contribute", items: CHARTROOM_ROOMS },
  { ...ABOUT, items: PROJECT, disclosure: true },
];

/** Every door, top level first, each href once. For guards and for shells
 *  that only need to know what exists. */
export const ALL: Destination[] = (() => {
  const seen = new Set<string>();
  const out: Destination[] = [];
  for (const e of MENU) {
    for (const d of [e, ...(e.items ?? [])]) {
      if (seen.has(d.href)) continue;
      seen.add(d.href);
      out.push({ href: d.href, label: d.label });
    }
  }
  return out;
})();

/** Is `href` the page at `pathname` (+ `search`)? Query-addressed rooms such
 *  as /contribute?mode=sources match only with their own query. */
export function isHere(href: string, pathname: string, search = ""): boolean {
  const [path, query] = href.split("?");
  if (query) return pathname === path && new URLSearchParams(search).toString().includes(query);
  return pathname === path || pathname.startsWith(path + "/");
}
