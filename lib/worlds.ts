import { ATLAS, type AtlasEntry } from "./voyages";
import { IMAGINED, realmsWithCounts, type Realm } from "./realms";
import { groupByEra } from "./atlasIndex";

/* PAINTED WORLDS: places that exist only in a work.
 *
 * A painted world is a MAP, not a voyage. It takes the place the globe has for
 * the others: pictures, stops, figures a reader can touch. The voyage is written
 * on it afterwards, stop by stop, by agents, from the work itself. So a world is
 * listed here and never in lib/voyages.ts, and the atlas's count of published
 * voyages does not move when a map is hung.
 *
 * A world has no coordinates and no dates of travel, which every voyage must
 * have (lib/gate.ts). Keeping the two lists apart is what lets that stay true.
 */

export interface WorldEntry {
  slug: string;
  href: string;
  title: string;
  /** Who made the world up. */
  author: string;
  /** When the work was written, not when anybody travelled. */
  years: string;
  /** The work, as a reader would look for it. */
  work: string;
  blurb: string;
  /** The picture a shared link shows, 1200 by 630. */
  card: { url: string; width: number; height: number; alt: string };
}

export const PAINTED_WORLDS = [
  {
    slug: "inferno",
    href: "/world/inferno",
    title: "Dante's Inferno",
    author: "Dante Alighieri",
    years: "about 1321",
    work: "Commedia",
    blurb: "A painted roll, fourteen stops long: from the dark wood down through the circles, past the centre of the Earth, and out under the stars. Touch a figure to learn who it was.",
    card: { url: "/worlds/inferno/card.jpg", width: 1200, height: 630, alt: "Dante and Virgil in a dark wood under a gold sky, painted like a medieval miniature." },
  },
] as const satisfies readonly WorldEntry[];

export type WorldSlug = (typeof PAINTED_WORLDS)[number]["slug"];

export const worldPath = (slug: WorldSlug): string => `/world/${slug}`;

export function worldBySlug(slug: string): WorldEntry | undefined {
  return PAINTED_WORLDS.find((w) => w.slug === slug);
}

/* ------------------------------------------- what a reader can choose from */

/** One line of the "Choose a voyage" panel, whether it opens a globe or a painting. */
export type Choice = Pick<AtlasEntry, "slug" | "href" | "title" | "years" | "blurb"> & { by: string };
export type Shelf = Pick<Realm, "label" | "descriptor"> & {
  id: Realm["id"] | typeof IMAGINED.id;
  count: number;
};

/** The realms that hold a voyage, then the imagined worlds, when there is one. */
export function shelves(): Shelf[] {
  const realms: Shelf[] = realmsWithCounts(ATLAS).map(({ realm, count }) => ({ ...realm, count }));
  return PAINTED_WORLDS.length ? [...realms, { ...IMAGINED, count: PAINTED_WORLDS.length }] : realms;
}

/** Voyages by century or realm, as the Atlas page groups them; worlds in one group. */
export function choices(voyages: readonly AtlasEntry[], shelf: Shelf["id"]): { key: number; label: string; items: Choice[] }[] {
  if (shelf === IMAGINED.id) {
    return [{ key: 0, label: IMAGINED.label, items: PAINTED_WORLDS.map((w) => ({ ...w, by: w.author })) }];
  }
  return groupByEra(voyages).map((g) => ({ ...g, items: g.items.map((v) => ({ ...v, by: v.navigator })) }));
}
