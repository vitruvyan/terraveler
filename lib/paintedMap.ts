/* What a painted world is made of, in three files under data/worlds/<slug>/:
 *
 *   terraveler-map.json  THE MAP: pictures, stops, figures, where to touch. The one
 *                        format any map is delivered in ("terraveler-map/1").
 *   staging.json         HOW WE SHOW IT: grounds, gold, captions, the movements this
 *                        world has. Ours, never part of a delivered map.
 *   written.json         WHAT IS WRITTEN ON IT: the page of a figure, every paragraph
 *                        tied to the passages it rests on. This is what agents write.
 *
 * The three are apart so that a map can be replaced without touching a word, and
 * a page written without touching the map.
 */

export interface Point { x: number; y: number }
export interface Area extends Point { w: number; h: number }

export interface MapFigure {
  id: string;
  name: string;
  subtitle?: string;
  locus?: string;
  areas: Area[];
  pointer: Point;
  centre?: Point & { r: number };
}

export interface MapStop {
  seq: number;
  id: string;
  name: string;
  where?: string;
  locus: string;
  image: { file: string; width: number; height: number; phone_crop?: { x: number; w: number }; alt: string };
  quotation?: { locus: string; original: string[]; original_from: string; english?: string[]; english_from?: string };
  figures?: MapFigure[];
}

export interface PaintedMap {
  format: "terraveler-map/1";
  slug: string;
  title: string;
  work: { title: string; author: string; year?: string; nature: "imagined" };
  texts: { id: string; title: string; language: string; license: string; source_url: string }[];
  stops: MapStop[];
}

/** Lines of the work, in its own tongue and in a published translation. */
export interface Lines { locus: string; original: string[]; english: string[] }

/** Verses of the work, by number. */
export interface VerseRange { canto: string; lines: [number, number] }

export interface StopStaging {
  /** The parchment under this stop's verses, and the ink it takes. */
  ground: string;
  ink: "dark" | "pale";
  /** How much of the frame is still gilded, 0 to 1. */
  gold: number;
  cold?: boolean;
  caption: string;
  /** The verses the caption rests on. Our own words are held to the rule agents follow. */
  rests: VerseRange[];
  /** Where the stop lies on the little Earth in the corner. */
  dot: [number, number];
}

export interface Circle extends Lines {
  numeral: string;
  name: string;
  note: string;
  rests: VerseRange[];
  /** Whether the poem itself says why the punishment is this one. */
  says?: boolean;
  stop?: string;
}

export interface Staging {
  title: string;
  opening: string;
  initial: string;
  stops: Record<string, StopStaging>;
  minos: { stop: string; tail: string; ledges: { circle: number; y: number; at: number; w: number }[]; circles: Circle[] };
  geryon: { stop: string; figure: string; pit: string; sprite: string };
  fall: { stop: string; figure: string; then: string; globe: string; sides: [string, string]; plates: (Lines & { id: string; caption: string; rests: VerseRange[] })[]; end: Lines };
}

export type Passage = VerseRange | { source: string; text: string; at?: string };
export interface Paragraph { text: string; passages: Passage[] }

export interface FigureText {
  /** "Who he was", "What it is". */
  question: string;
  canto: string;
  n: number;
  where?: string;
  verse: Lines;
}

export interface Written {
  figures: Record<string, FigureText>;
  sources: Record<string, { title: string; url: string }>;
  pages: Record<string, { who: Paragraph[]; why: Paragraph[] }>;
  cantos: Record<string, { original: string[]; english: string[]; speakers: Record<string, [number, number][]> }>;
}

/** Everything the page needs after it is drawn. */
export interface ScrollData {
  figures: Record<string, FigureText & { name: string; subtitle: string; stop: string; where: string; centre: Point & { r: number } }>;
  written: Pick<Written, "sources" | "pages" | "cantos">;
  minos: Staging["minos"];
  geryon: Staging["geryon"];
  fall: Pick<Staging["fall"], "stop" | "figure" | "then">;
  dots: Record<string, [number, number]>;
  /** Where the pictures are served from. */
  base: string;
}

export const cite = (locus: string): string => `Canto ${locus.replace(" ", ", ")}`;

/** "Canto III, 1–9, 34–42 · Canto IV, 1–9": what a short text rests on, in one line. */
export function citeAll(rests: readonly VerseRange[]): string {
  const cantos = new Map<string, string[]>();
  for (const { canto, lines: [a, b] } of rests) {
    cantos.set(canto, [...(cantos.get(canto) ?? []), a === b ? `${a}` : `${a}–${b}`]);
  }
  return [...cantos].map(([canto, lines]) => `Canto ${canto}, ${lines.join(", ")}`).join(" · ");
}

export function scrollData(map: PaintedMap, staging: Staging, written: Written): ScrollData {
  const figures: ScrollData["figures"] = {};
  for (const stop of map.stops) {
    for (const f of stop.figures ?? []) {
      const text = written.figures[f.id];
      figures[f.id] = {
        ...text,
        name: f.name,
        subtitle: f.subtitle ?? "",
        stop: stop.id,
        where: text.where ?? stop.where ?? stop.name,
        centre: f.centre ?? { x: f.pointer.x, y: f.pointer.y, r: 0 },
      };
    }
  }
  return {
    figures,
    written: { sources: written.sources, pages: written.pages, cantos: written.cantos },
    minos: staging.minos,
    geryon: staging.geryon,
    fall: { stop: staging.fall.stop, figure: staging.fall.figure, then: staging.fall.then },
    dots: Object.fromEntries(Object.entries(staging.stops).map(([id, s]) => [id, s.dot])),
    base: `/worlds/${map.slug}/`,
  };
}
