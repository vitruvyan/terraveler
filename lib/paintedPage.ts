/* A WORLD THAT IS A PAGE.
 *
 * An imagined world has no coordinates, so the crew cannot stand on it. It is a
 * painted scroll, and the voyage is written on it: a stop is a painting with
 * bare parchment under it, and the crew works in the margin. What stands on the
 * parchment says how far the work has got: pale ink is a draft, black ink has
 * been checked, and a gilded initial is in the atlas.
 *
 * This file says what a page can show. components/orrery/PaintedPage.tsx draws it.
 * The ids of world and stops are those of the world's own map package. */

import type { CastId } from "./crewStory";

export interface PageMark {
  /** The stop of the scroll the crew is at. */
  stop: string;
  /** What stands on the parchment while this line is said. Absent: it is blank. */
  verse?: { original: readonly string[]; english: readonly string[]; checked: boolean };
  /** The writer's own words. `struck`: the sentence in them that the reviewer sent back. */
  gloss?: { words: string; struck?: string; checked: boolean };
  /** In the atlas. */
  gold?: boolean;
  /** Who has the pen, or the glass, while this is said. */
  hand?: CastId;
  /** What is being read against its source. */
  glass?: "verse" | "gloss";
}

export type PageStanding = "blank" | "draft" | "checked" | "gold";

/** How far a stop has got by the mark it was left with. */
export function standingOf(mark: PageMark | undefined): PageStanding {
  if (!mark || (!mark.verse && !mark.gloss)) return "blank";
  if (mark.gold) return "gold";
  return (mark.verse?.checked ?? true) && (mark.gloss?.checked ?? true) ? "checked" : "draft";
}

/** What every stop was left with at this line. */
export function pagesAt(lines: readonly { page?: PageMark }[], at: number): Map<string, PageMark> {
  const pages = new Map<string, PageMark>();
  for (const { page } of lines.slice(0, at + 1)) if (page) pages.set(page.stop, page);
  return pages;
}

export interface PaintedStop {
  id: string;
  name: string;
  /** The part of the painting the crew works under, and its measure as height over width. */
  painting?: { url: string; ratio: number };
  canto: string;
  circle: string;
}

/** The scroll of Dante's Inferno, from the wood to the stars. */
export const INFERNO: { title: string; stops: readonly PaintedStop[] } = {
  title: "Dante’s Inferno",
  stops: [
    { id: "selva", name: "The wood", canto: "Canto I", circle: "before Hell" },
    { id: "porta", name: "The gate", canto: "Canto III", circle: "the way in" },
    { id: "acheronte", name: "Acheron", canto: "Canto III", circle: "the first river" },
    { id: "limbo", name: "Limbo", canto: "Canto IV", circle: "first circle" },
    { id: "minosse", name: "Minos", canto: "Canto V", circle: "second circle" },
    { id: "francesca", name: "Francesca", canto: "Canto V", circle: "second circle" },
    { id: "cerbero", name: "Cerberus", canto: "Canto VI", circle: "third circle" },
    { id: "dite", name: "Dis", canto: "Canto X", circle: "sixth circle", painting: { url: "/orrery/inferno/dite.webp", ratio: 584 / 725 } },
    { id: "suicidi", name: "The suicides", canto: "Canto XIII", circle: "seventh circle", painting: { url: "/orrery/inferno/suicidi.webp", ratio: 839 / 725 } },
    { id: "gerione", name: "Geryon", canto: "Canto XVII", circle: "the way down" },
    { id: "malebolge", name: "Malebolge", canto: "Canto XVIII", circle: "eighth circle" },
    { id: "cocito", name: "Cocytus", canto: "Canto XXXII", circle: "ninth circle" },
    { id: "lucifero", name: "Lucifer", canto: "Canto XXXIV", circle: "the bottom" },
    { id: "stelle", name: "The stars", canto: "Canto XXXIV", circle: "the way out" },
  ],
};
