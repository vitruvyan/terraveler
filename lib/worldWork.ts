/**
 * The work an imagined world stands on, as the server knows it: which pages ARE the work, and where a passage taken
 * from one of them sits in it. Pure.
 *
 * A stage of a voyage is held to its place and its date. The page of a figure has neither: what holds it is the work,
 * by canto and line. A writer never states those numbers. They are counted here, on the text the writer's own receipt
 * kept, from the numbers the edition prints beside every third verse.
 */
import { WINDOW_SEPARATOR } from "./sourceTextWindows";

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

/** The author, as Wikisource prints it at the head of a page. Another site's words: a plain name, or nothing. */
const CREATOR = /<dc:creator[^>]*>\s*([\p{L}\p{M}][\p{L}\p{M} .’'-]{1,79}?)\s*<\/dc:creator>/u;

/**
 * A source as a reader would name it: who wrote it, the work, then the page. The link under a paragraph prints only what
 * stands before the first comma (components/world/mountScroll.ts), so the name a reader knows comes first.
 * `read`: what the receipts of that page hold. Only the top of a page says who wrote it.
 */
export function workTitle(url: string, read: readonly string[] = []): string {
  let u: URL, path: string[];
  try { u = new URL(url); path = u.pathname.split("/").filter(Boolean).map((s) => decodeURIComponent(s).replace(/_/g, " ").trim()); } catch { return url; }
  const site = SITES.find(([h]) => h.test(u.hostname))?.[1], page = path.at(-1);
  if (site !== "Wikisource" || path[0] !== "wiki" || path.length < 2) return [site ?? u.hostname.replace(/^www\./, ""), page].filter(Boolean).join(", ").slice(0, 300);
  const [work, ...within] = path.slice(1), author = read.map((t) => CREATOR.exec(t.slice(0, 2000))?.[1]).find(Boolean);
  // "1911 Encyclopædia Britannica": an encyclopedia is filed there under its year.
  return [author, work.replace(/^(\d{4}) (.+)$/, "$2, $1"), ...within].filter(Boolean).join(", ").slice(0, 300);
}

/** What a reader is told a passage is from: the edition of the work, or the source by its name. */
export function sourceTitle(world: unknown, url: string, title: string | null): string {
  const canto = cantoOf(world, url);
  return canto ? `${WORLD_WORKS[String(world)].edition}, Canto ${canto}` : title ?? workTitle(url);
}

/** "[p. 22 modifica]", where the transcription turns a page of the book. */
const PAGE_TURN = /\[p\.\s*[\divxlc]+\s+modifica\]/giu;
const NUMBER = /^\s*(\d{1,3})(?=[^\d\s])/u;

/** Whether the window a passage was read in begins where the source begins, and ends where it ends. */
export type WindowEdges = { opens: boolean; closes: boolean };

/** The edges of the window [start, end) lies in, from what the receipt recorded. An edge it does not vouch for is a cut. */
export function windowEdges(receipt: { response_text: string; mode?: string; truncated?: boolean; total_length?: number | null }, start: number, sourceOffset: number | null): WindowEdges {
  const { from, to } = windowOf(receipt.response_text, start);
  if (sourceOffset === null) return { opens: false, closes: false };
  return {
    opens: sourceOffset - (start - from) === 0,
    closes: receipt.total_length == null ? receipt.mode === undefined && receipt.truncated !== true : sourceOffset + (to - start) >= receipt.total_length,
  };
}

/** The window of a find receipt that holds this position; the whole text of any other receipt. */
function windowOf(text: string, at: number): { from: number; to: number } {
  const gap = text.lastIndexOf(WINDOW_SEPARATOR, at), next = text.indexOf(WINDOW_SEPARATOR, at);
  return { from: gap < 0 ? 0 : gap + WINDOW_SEPARATOR.length, to: next < 0 ? text.length : next };
}

/**
 * Which verses [start, end) of a receipt's text covers, and those verses without the printed numbers. Null when they
 * cannot be counted with certainty.
 *
 * The edition numbers every third verse and no other, and a canto ends one verse after a numbered one. So from the
 * nearest number on one side of the passage to the nearest on the other, each third line must carry the number the
 * count expects and the rest none: a missing verse, a note or a second count breaks it. A passage is whole verses: a
 * part of one would be printed, and later compared with the canto, as if it were the verse. A line the window may have
 * cut is not a whole verse, and a number there may have lost a digit.
 */
export function countVerses(text: string, start: number, end: number, edges: WindowEdges): Omit<Verses, "canto"> | null {
  const { from, to } = windowOf(text, start);
  if (start < from || end > to || end <= start) return null;
  // Blanked, not removed, so that offsets keep their meaning.
  const body = text.slice(from, to).replace(PAGE_TURN, (m) => " ".repeat(m.length));

  const lines: { opens: number; content: number; end: number; number: number | null }[] = [];
  for (const m of body.matchAll(/[^\n]+/gu)) {
    if (!m[0].trim()) continue;
    const n = NUMBER.exec(m[0]), at = from + m.index, opens = at + m[0].search(/\S/u);
    lines.push({ opens, content: n ? at + n[0].length : opens, end: at + m[0].trimEnd().length, number: n ? Number(n[1]) : null });
  }
  let last = end;
  while (last > start && /\s/u.test(body[last - 1 - from])) last--;
  const first = lines.findIndex((l) => start < l.end), final = lines.findLastIndex((l) => l.opens < last);
  if (first < 0 || final < first || lines[final].end !== last || (start > lines[first].opens && start !== lines[first].content)) return null;
  if ((first === 0 && !edges.opens) || (final === lines.length - 1 && !edges.closes)) return null;

  const counts = (i: number) => lines[i].number !== null && (i > 0 || edges.opens);
  let low = first, high = final;
  while (low > 0 && !counts(low)) low--;
  while (high < lines.length - 1 && !counts(high)) high++;
  if (!counts(low)) low = first;
  if (!counts(high)) high = final;
  const anchor = Array.from({ length: high - low + 1 }, (_, k) => low + k).findLast(counts);
  if (anchor === undefined || final > anchor + 1) return null;
  const count = lines[anchor].number! - anchor;
  if (first + count < 1) return null;
  for (let i = low; i <= high; i++) if (lines[i].number !== ((i + count) % 3 === 0 ? i + count : null)) return null;

  return { lines: [first + count, final + count],
    original: lines.slice(first, final + 1).map((l) => body.slice(l.content - from, l.end - from).replace(/\s+/gu, " ").trim()) };
}

/** "Canto XXXIII, 13–18". */
export const locusOf = (v: Pick<Verses, "canto" | "lines">): string =>
  `Canto ${v.canto}, ${v.lines[0] === v.lines[1] ? v.lines[0] : `${v.lines[0]}–${v.lines[1]}`}`;
