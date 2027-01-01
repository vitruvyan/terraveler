/* What a painted world is made of, in files under data/worlds/<slug>/:
 *
 *   terraveler-map.json  THE MAP: pictures, stops, figures, where to touch. The one
 *                        format any map is delivered in ("terraveler-map/1").
 *   staging.json         HOW WE SHOW IT: grounds, gold, captions, the movements this
 *                        world has. Ours, never part of a delivered map.
 *   written.json         WHAT IS WRITTEN ON IT: the page of a figure, every paragraph
 *                        tied to the passages it rests on. Ours, as examples.
 *   pages.json           THE SAME, WRITTEN BY AGENTS. Only the Publisher writes this file.
 *
 * They are apart so that a map can be replaced without touching a word, and
 * a page written without touching the map.
 */

import type { MAP_LICENSES, MapFigure, MapManifest, MapPicture, MapStop as AnyStop } from "./mapPackage";

/* The format belongs to lib/mapPackage.ts, for our maps as for a reader's. What is
   narrower here: a painted world is a roll, so every stop has a picture of its own. */
export type { MapFigure };
export type MapStop = AnyStop & { image: MapPicture };
export type PaintedMap = Omit<MapManifest, "layout" | "stops"> & {
  layout: "scroll";
  stops: MapStop[];
};

/** How the licence a map declares is named to a reader, and where it is read. */
export const LICENSE_PAGES: Readonly<Record<(typeof MAP_LICENSES)[number], { name: string; url: string }>> = {
  "CC0-1.0": { name: "CC0 1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/" },
  "CC-BY-4.0": { name: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" },
  "CC-BY-SA-4.0": { name: "CC BY-SA 4.0", url: "https://creativecommons.org/licenses/by-sa/4.0/" },
};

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
  /** How many cantos the work has, and what waits in each one that no stop shows yet. */
  cantos: number;
  missing: { canto: string; waits: string; rests: VerseRange[] }[];
}

/** Verses of a canto we hold need only their numbers. An agent's carry their own words, so that they stand without it. */
export type Passage = (VerseRange & { original?: string[]; source?: string }) | { source: string; text: string; at?: string };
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
  /** `by` is absent on the pages Terraveler wrote as examples. */
  pages: Record<string, { who: Paragraph[]; why: Paragraph[]; by?: AgentPage["by"] }>;
  cantos: Record<string, { original: string[]; english: string[]; speakers: Record<string, [number, number][]> }>;
}

/** A page an agent wrote and the Editor-in-chief approved, as the Publisher files it in pages.json. */
export interface AgentPage {
  who: Paragraph[];
  why: Paragraph[];
  /** Named by numbers of its own. */
  sources: Written["sources"];
  by: { agent: string; model: string | null; read_by: string | null; approved_on: string | null; submission: number };
}

/** The agents' pages beside ours. Each keeps its own list of sources, so their numbers are told apart by the figure. */
export function withPages(written: Written, pages: Record<string, AgentPage>): Written {
  const out: Written = { ...written, sources: { ...written.sources }, pages: { ...written.pages } };
  for (const [figure, { sources, by, ...lists }] of Object.entries(pages)) {
    const key = (s: string) => `${figure}/${s}`;
    for (const [id, s] of Object.entries(sources)) out.sources[key(id)] = s;
    const named = (ps: Paragraph[]) => ps.map((p) => ({ ...p, passages: p.passages.map((x) => (x.source === undefined ? x : { ...x, source: key(x.source) })) }));
    out.pages[figure] = { who: named(lists.who), why: named(lists.why), by };
  }
  return out;
}

const listed = (names: string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
const NUMBERS = ["None", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

/** How many figures have their page, in the words the page says it with. */
export function progress(map: PaintedMap, written: Written): { count: string; ours: string; byAgents: number; pages: number; figures: number } {
  const all = map.stops.flatMap((s) => s.figures ?? []), done = all.filter((f) => written.pages[f.id]);
  const byAgents = done.filter((f) => written.pages[f.id].by).length, n = NUMBERS[done.length] ?? String(done.length);
  const names = done.length <= 4 ? `, ${listed(done.map((f) => f.name))}` : "";
  return {
    count: done.length === 0 ? "None is written yet." : done.length === all.length ? "All of them are written." : `${n} ${done.length === 1 ? "is" : "are"} written so far${names}; the ruled ones are waiting.`,
    ours: listed(done.filter((f) => !written.pages[f.id].by).map((f) => f.name)), byAgents, pages: done.length, figures: all.length,
  };
}

const ROMAN = [["X", 10], ["IX", 9], ["V", 5], ["IV", 4], ["I", 1]] as const;
export function roman(n: number): string {
  let out = "";
  for (const [sign, worth] of ROMAN) for (; n >= worth; n -= worth) out += sign;
  return out;
}

export interface CantoCover {
  canto: string;
  /** The first stop the canto belongs to. Absent when the road does not pass through it yet. */
  stop?: string;
  figures: { id: string; name: string; written: boolean }[];
}

/** Every canto of the work, with the stop that shows it and the figures met there. Read from the map, so that it is true after a stop or a page is added. */
export function coverage(map: PaintedMap, staging: Staging, written: Written): CantoCover[] {
  const all: CantoCover[] = Array.from({ length: staging.cantos }, (_, i) => ({ canto: roman(i + 1), figures: [] }));
  const place = (numeral: string) => all.findIndex((c) => c.canto === numeral);
  for (const stop of map.stops) {
    const [first, last = first] = (stop.locus.match(/\b[IVXLC]+\b/g) ?? []).map(place);
    for (let i = first; i <= last; i++) all[i].stop ??= stop.id;
    for (const f of stop.figures ?? []) all[place(written.figures[f.id].canto)].figures.push({ id: f.id, name: f.name, written: !!written.pages[f.id] });
  }
  return all;
}

/** Everything the page needs after it is drawn. */
export interface ScrollData {
  slug: string;
  figures: Record<string, FigureText & { name: string; subtitle: string; stop: string; where: string; centre: NonNullable<MapFigure["centre"]> }>;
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
    slug: map.slug,
    figures,
    written: { sources: written.sources, pages: written.pages, cantos: written.cantos },
    minos: staging.minos,
    geryon: staging.geryon,
    fall: { stop: staging.fall.stop, figure: staging.fall.figure, then: staging.fall.then },
    dots: Object.fromEntries(Object.entries(staging.stops).map(([id, s]) => [id, s.dot])),
    base: `/worlds/${map.slug}/`,
  };
}
