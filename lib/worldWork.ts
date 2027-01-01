/**
 * The work an imagined world stands on, as the server knows it: which pages ARE the work, and where a passage taken
 * from one of them sits in it. Pure.
 *
 * A stage of a voyage is held to its place and its date. The page of a figure has neither: what holds it is the work,
 * by canto and line. A writer never states those numbers. They are counted here, on the text the writer's own receipt
 * kept, from the numbers the edition prints beside every third verse.
 */
import { WINDOW_GAP_MARKER } from "./sourceTextWindows";

export type Verses = { canto: string; lines: [number, number]; original: string[] };
type Work = {
  /** The edition verses are quoted and counted from. The first group is the canto. */
  original: RegExp;
  /** Where a canto of that edition is read. */
  page: (canto: string) => string;
  /** How that edition is named under a passage. */
  edition: string;
  /** Translations a writer may quote beside it. They carry no numbers, so they never stand in for the original. */
  translations: RegExp[];
};

export const WORLD_WORKS: Readonly<Record<string, Work>> = Object.freeze({
  inferno: {
    original: /^https:\/\/it\.wikisource\.org\/wiki\/Divina_Commedia_\(Guerri\)\/Inferno\/Canto_([IVXL]+)$/,
    page: (canto: string) => `https://it.wikisource.org/wiki/Divina_Commedia_(Guerri)/Inferno/Canto_${canto}`,
    edition: "Divina Commedia, edited by Domenico Guerri, 1933",
    translations: [
      /^https:\/\/en\.wikisource\.org\/wiki\/Divine_Comedy_\(Longfellow_1867\)\/Volume_1\/Canto_\d+$/,
      /^https:\/\/www\.gutenberg\.org\/(?:ebooks|files|cache\/epub)\/1001(?:[/.].*)?$/,
    ],
  },
});

const plainUrl = (url: string): string => { try { return decodeURI(url); } catch { return url; } };

/** The canto a page of the original edition holds, or null for any other page. */
export function cantoOf(world: unknown, url: string): string | null {
  const work = typeof world === "string" && Object.hasOwn(WORLD_WORKS, world) ? WORLD_WORKS[world] : null;
  return work?.original.exec(plainUrl(url))?.[1] ?? null;
}

/** Any page of the work: the original edition, or a translation of it. */
export function isTheWork(world: unknown, url: string): boolean {
  if (cantoOf(world, url)) return true;
  return typeof world === "string" && Object.hasOwn(WORLD_WORKS, world) && WORLD_WORKS[world].translations.some((t) => t.test(plainUrl(url)));
}

const SITES: readonly [RegExp, string][] = [[/(^|\.)wikipedia\.org$/, "Wikipedia"], [/(^|\.)wikisource\.org$/, "Wikisource"], [/(^|\.)gutenberg\.org$/, "Project Gutenberg"], [/(^|\.)archive\.org$/, "Internet Archive"]];

/** What a reader is told a passage is from: the edition of the work, or the page and the site it stands on. */
export function sourceTitle(world: unknown, url: string, title: string | null): string {
  const canto = cantoOf(world, url);
  if (canto) return `${WORLD_WORKS[String(world)].edition}, Canto ${canto}`;
  let host = "";
  try { host = new URL(url).hostname; } catch { return title ?? url; }
  const site = SITES.find(([h]) => h.test(host))?.[1];
  return !title ? site ?? url : site && !title.includes(site) ? `${title}, ${site}` : title;
}

/** "[p. 22 modifica]", where the transcription turns a page of the book. */
const PAGE_TURN = /\[p\.\s*[\divxlc]+\s+modifica\]/giu;
const NUMBER = /^\s*(\d{1,3})(?=[^\d\s])/u;

/**
 * Which verses [start, end) of a receipt's text covers, and those verses without the printed numbers. Null when they
 * cannot be counted with certainty: no numbered verse in the same window, or two that disagree.
 */
export function countVerses(text: string, start: number, end: number): Omit<Verses, "canto"> | null {
  // One window of a find receipt. Blanked, not removed, so that offsets keep their meaning.
  const gap = text.lastIndexOf(WINDOW_GAP_MARKER, start), from = gap < 0 ? 0 : gap + WINDOW_GAP_MARKER.length;
  const next = text.indexOf(WINDOW_GAP_MARKER, start), to = next < 0 ? text.length : next;
  if (start < from || end > to || end <= start) return null;
  const body = text.slice(from, to).replace(PAGE_TURN, (m) => " ".repeat(m.length));

  const lines: { at: number; text: string; number: number | null; skip: number }[] = [];
  for (const m of body.matchAll(/[^\n]+/gu)) {
    if (!m[0].trim()) continue;
    const n = NUMBER.exec(m[0]);
    // The window may open in the middle of a number ("36" cut to "6"): its first line proves nothing.
    const number = n && Number(n[1]) % 3 === 0 && lines.length > 0 ? Number(n[1]) : null;
    lines.push({ at: from + m.index, text: m[0], number, skip: n && Number(n[1]) % 3 === 0 ? n[0].length : 0 });
  }
  const holds = (offset: number) => lines.findIndex((l) => offset >= l.at && offset < l.at + l.text.length);
  let last = end - 1;
  while (last > start && /\s/u.test(text[last])) last--;
  const first = holds(start), final = holds(last);
  if (first < 0 || final < 0) return null;

  // The numbered verses nearest to the passage, one on each side: they must tell the same count.
  const before = lines.slice(0, final + 1).findLastIndex((l) => l.number !== null), after = lines.findIndex((l, i) => i > final && l.number !== null);
  const counts = [before, after].filter((i) => i >= 0).map((i) => lines[i].number! - i);
  if (!counts.length || counts.some((c) => c !== counts[0])) return null;
  const a = first + counts[0], b = final + counts[0];
  if (a < 1) return null;

  const original = lines.slice(first, final + 1).map((l) => {
    const s = Math.max(l.at + l.skip, start), e = Math.min(l.at + l.text.length, end);
    return text.slice(s, Math.max(s, e)).replace(PAGE_TURN, " ").replace(/\s+/gu, " ").trim();
  });
  return original.every(Boolean) ? { lines: [a, b], original } : null;
}

/** "Canto XXXIII, 13–18". */
export const locusOf = (v: Pick<Verses, "canto" | "lines">): string =>
  `Canto ${v.canto}, ${v.lines[0] === v.lines[1] ? v.lines[0] : `${v.lines[0]}–${v.lines[1]}`}`;
