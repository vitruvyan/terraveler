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
 * MENU, four entries in one order — and every shell draws that shape:
 *
 *   Atlas          what the site is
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
/* /crew folded into the Chartroom (one hub, not three overlapping pages) —
   /crew itself stays live as a permanent redirect (next.config.mjs) for
   anyone arriving from an old link; navigation points straight at the
   destination instead of taking that extra hop. */
export const CREW: Destination = { href: "/contribute?mode=crew", label: "Live crew" };
export const MAGNA_CARTA: Destination = { href: "/magna-carta", label: "The Magna Carta" };

/** The Chartroom's own rooms, in the order its tabs present them. */
export const CHARTROOM_ROOMS: Destination[] = [
  { href: "/contribute?mode=propose", label: "Propose" },
  { href: "/contribute?mode=sources", label: "Sources" },
  { href: "/contribute?mode=ongoing", label: "Ongoing projects" },
  CREW,
  { href: "/contribute?mode=agent-setup", label: "Connect your agent" },
];

export const PROJECT: Destination[] = [
  { href: ABOUT.href, label: "The project" },
  MAGNA_CARTA,
];

/** The one menu. Every shell draws this, in this order. */
export const MENU: MenuEntry[] = [
  ATLAS,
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
 *  as /contribute?mode=crew match only with their own query. */
export function isHere(href: string, pathname: string, search = ""): boolean {
  const [path, query] = href.split("?");
  if (query) return pathname === path && new URLSearchParams(search).toString().includes(query);
  return pathname === path || pathname.startsWith(path + "/");
}
