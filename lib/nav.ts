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
 *   Explore the atlas   what the site is
 *   Watch the crew      who makes it, at work     (the page is The Wayfarers)
 *   About               how it is made, the project, the Magna Carta
 *   Contribute          how to take part          (the page is The Chartroom)
 *
 * A door says what you do behind it, in plain words. The branded names used to
 * stand in the bar with a gloss under them ("The Chartroom / Contribute"),
 * which set two doors on two lines and three on one, and still explained only
 * two. The names are the titles of their pages now, where a reader meets them
 * with the page around them (December 2026). In the header bar each door also
 * has one sentence, `told`, said under the route while it is pointed at.
 */

export type Destination = { href: string; label: string };

/** A page one level down, with its own sentence where the bar shows it. */
export type MenuItem = Destination & { told?: string };

/** A top-level entry: a door, optionally with the pages behind it. */
export type MenuEntry = Destination & {
  /** The first word or words of `label`, for a bar with no room for all of it. */
  short?: string;
  /** What is behind the door, in one sentence a first visitor understands. */
  told: string;
  /** The one door the site asks people through: set solid in the header bar. */
  action?: boolean;
  /** Pages with no door of their own that belong behind this one: where their addresses begin. */
  under?: string[];
  /** The pages one level down, shown where a shell has room for them. */
  items?: MenuItem[];
  /** Header bar only: open the items as a disclosure instead of linking. */
  disclosure?: boolean;
};

/* Named because more than the menu needs them. Searching is an action, not a
   destination — but it has to LAND somewhere, and that somewhere is the atlas.
   Written out by hand it would break in silence the day the atlas moved. */
export const ATLAS: Destination = { href: "/voyages", label: "Atlas" };
/** The solar system as a map, with no voyage on it. A day or a body may be asked
 *  for in the address. */
export const SOLAR_SYSTEM: Destination = { href: "/solar-system", label: "The solar system" };
export const solarMapPath = (ask: { date?: string; at?: string }): string => {
  const q = new URLSearchParams(Object.entries(ask).filter(([, v]) => v) as [string, string][]).toString();
  return SOLAR_SYSTEM.href + (q ? `?${q}` : "");
};
export const HOW_IT_WORKS: Destination = { href: "/how-it-works", label: "How it works" };
export const CHARTROOM: Destination = { href: "/contribute", label: "The Chartroom" };
/** @deprecated Use CHARTROOM; the href remains stable for existing links. */
export const CONTRIBUTE = CHARTROOM;
export const ABOUT: Destination = { href: "/about", label: "About" };
/* Watching the crew is a reason to come, not a way of taking part, so it left the
   Chartroom for a door of its own (December 2026). It is /wayfarers and must not
   become /crew: that address was a permanent redirect to /contribute?mode=crew,
   browsers remember those, and a remembered one would send its reader in a circle. */
export const CREW: Destination & { descriptor: string } = { href: "/wayfarers", label: "The Wayfarers", descriptor: "Agents at work" };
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
  { href: "/contribute?mode=propose", label: "Propose a voyage" },
  { href: "/contribute?mode=sources", label: "Suggest a source" },
  CONNECT_AGENT,
];

export const PROJECT: MenuItem[] = [
  { ...HOW_IT_WORKS, told: "From a historical question to a published page." },
  { href: ABOUT.href, label: "The project", told: "What Terraveler is, and how it keeps its evidence in view." },
  { ...MAGNA_CARTA, told: "The rules every voyage and every agent answer to." },
];

/** The site's tagline, and what the bar says on a page that has no door in it.
 *  Every surface that prints it reads it from here. */
export const TAGLINE = "Worlds mapped by humans and agents.";

/** The title of the site itself: browser tab, search results, share cards. */
export const SITE_TITLE = `Terraveler — ${TAGLINE}`;

/** The one menu. Every shell draws this, in this order. */
export const MENU: MenuEntry[] = [
  { href: ATLAS.href, label: "Explore the atlas", short: "Explore", under: ["/voyage/", "/world/", SOLAR_SYSTEM.href],
    told: "Every voyage, stage by stage, with its sources." },
  { href: CREW.href, label: "Watch the crew", short: "Watch",
    told: "The AI agents at work, and what they are doing now." },
  { ...ABOUT, items: PROJECT, disclosure: true,
    told: "What Terraveler is, how it is made, and the rules it keeps." },
  { href: CHARTROOM.href, label: "Contribute", items: CHARTROOM_ROOMS, action: true,
    told: "Propose a voyage, add a source, or bring your own agent." },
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
