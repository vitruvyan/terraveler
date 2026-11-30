/**
 * The `find` and `offset` modes of fetch_source_text: reading a long source without paying for all of it.
 * Pure, no I/O. lib/sourceTextRead.ts applies it to the fully fetched text; lib/taskDelivery.ts and
 * lib/taskDeliveryTool.ts read the shapes back out of a stored receipt.
 *
 * Receipt semantics (docs/AGENT_TASK_QUEUE.md, "fetch_source_text modes"). The recorded snapshot holds exactly
 * the text that was returned, never more, so a receipt can never claim a passage the agent did not see:
 *  - default: the first MAX_FETCHED_TEXT_CHARS characters (unchanged);
 *  - offset: one contiguous chunk, with its absolute `source_offset` in the full text;
 *  - find: up to MAX_WINDOWS windows around matches, JOINED by WINDOW_SEPARATOR into `text`, and described by
 *    `windows` ({source_offset, text_start, length}) so each window can be located again in the full text.
 *
 * `start_offset` on delivered evidence stays RECEIPT-relative (an index into the stored `text`, as it always
 * was). The absolute position in the full source text is the new `source_offset`.
 */

export const FIND_MIN = 2, FIND_MAX = 80;
/** About this many characters around each match. */
export const WINDOW_CHARS = 600;
export const MAX_WINDOWS = 8;
/** Neighbouring matches merge into one window, but a window never grows past this. */
export const MAX_WINDOW_CHARS = 1800;
export const CHUNK_CHARS = 20_000;
/** The most text find/offset will search. Beyond it the read is refused rather than silently cut. */
export const MAX_FULL_TEXT_CHARS = 5_000_000;

/**
 * What joins two windows inside a find receipt's `text`. It is not whitespace, so a span can never match
 * across it by whitespace collapse; a span that names it is refused outright (lib/taskDelivery.ts).
 */
export const WINDOW_GAP_MARKER = "⟦gap in source⟧";
export const WINDOW_SEPARATOR = `\n\n${WINDOW_GAP_MARKER}\n\n`;

export type TextWindow = { source_offset: number; text_start: number; length: number };
export type FoundWindows = {
  windows: Array<TextWindow & { text: string }>;
  total_matches: number;
  /** The forms that actually matched, commonest first (so "Caftries" is visible when "Castries" was asked). */
  matched_forms: Array<{ form: string; count: number }>;
  /** True when there are matches whose windows were not returned (the cap). */
  windows_omitted: boolean;
};

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;
const MARK = /^\p{M}$/u;
/** True when a cut BEFORE index i would split a surrogate pair or a combining mark from its base. */
function glued(t: string, i: number): boolean {
  if (i <= 0 || i >= t.length) return false;
  const c = t.charCodeAt(i);
  return isLow(c) || MARK.test(String.fromCodePoint(t.codePointAt(i)!));
}
/**
 * Edges never split a surrogate pair (a lone surrogate is not valid in the stored JSON) or a combining mark from
 * its base. OUT moves an edge outward (chunks, which tile the text); IN moves it inward (find windows), which can
 * never create an overlap or grow a window past its cap. Bounded: a pathological run of marks stops the walk.
 */
const OUT_MAX = 32;
const alignStartOut = (t: string, i: number) => { for (let n = 0; n < OUT_MAX && glued(t, i); n++) i--; return i; };
const alignEndOut = (t: string, i: number) => { for (let n = 0; n < OUT_MAX && glued(t, i); n++) i++; return i; };
const alignStartIn = (t: string, i: number) => { for (let n = 0; n < OUT_MAX && glued(t, i); n++) i++; return i; };
const alignEndIn = (t: string, i: number) => { for (let n = 0; n < OUT_MAX && glued(t, i); n++) i--; return i; };

/**
 * The query as a case-insensitive pattern in which every `s` also matches `f` and the long s (U+017F), the way
 * 18th-century OCR prints it ("Caftries" for Castries), and whitespace matches any whitespace run (a line break
 * inside a name). Everything else is literal.
 */
export function longSPattern(query: string): RegExp {
  let src = "";
  for (const ch of query.trim()) {
    if (/\s/u.test(ch)) { if (!src.endsWith("\\s+")) src += "\\s+"; }
    else if (/^[sSſ]$/u.test(ch)) src += "[sſf]";
    else src += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(src, "giu");
}

export function findWindows(full: string, query: string): FoundWindows {
  const re = longSPattern(query);
  const spans: Array<{ start: number; end: number }> = [];
  const forms = new Map<string, number>();
  let total = 0, omitted = false, m: RegExpExecArray | null;
  while ((m = re.exec(full)) !== null) {
    if (m[0].length === 0) { re.lastIndex++; continue; }
    total++;
    const form = m[0].replace(/\s+/g, " ");
    if (forms.has(form) || forms.size < 20) forms.set(form, (forms.get(form) ?? 0) + 1);
    const pad = Math.max(0, Math.floor((WINDOW_CHARS - m[0].length) / 2));
    let start = Math.max(0, m.index - pad);
    const end = Math.min(full.length, m.index + m[0].length + pad);
    const last = spans[spans.length - 1];
    if (last && end <= last.end) continue;                        // already inside the previous window
    if (last && start <= last.end && end - last.start <= MAX_WINDOW_CHARS) { last.end = end; continue; }
    if (last && start < last.end) start = last.end;               // a full window never overlaps the next
    if (spans.length >= MAX_WINDOWS) { omitted = true; continue; }
    spans.push({ start, end });
  }
  // Edges move inward off any split pair or mark: neighbours stay disjoint and no window outgrows its cap.
  const aligned = spans
    .map((s) => ({ start: alignStartIn(full, s.start), end: alignEndIn(full, s.end) }))
    .filter((a) => a.end > a.start);
  const windows: FoundWindows["windows"] = [];
  let textStart = 0;
  for (const a of aligned) {
    const text = full.slice(a.start, a.end);
    windows.push({ source_offset: a.start, text_start: textStart, length: text.length, text });
    textStart += text.length + WINDOW_SEPARATOR.length;
  }
  return {
    windows, total_matches: total, windows_omitted: omitted,
    matched_forms: [...forms].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([form, count]) => ({ form, count })),
  };
}

/** The windows as one stored text, and their layout in it. */
export function joinWindows(windows: FoundWindows["windows"]): { text: string; windows: TextWindow[] } {
  return {
    text: windows.map((w) => w.text).join(WINDOW_SEPARATOR),
    windows: windows.map(({ source_offset, text_start, length }) => ({ source_offset, text_start, length })),
  };
}

/** One chunk of the full text from `offset`, or null when `offset` is at or past its end. */
export function pageChunk(full: string, offset: number): { text: string; source_offset: number; next_offset: number | null } | null {
  if (!Number.isInteger(offset) || offset < 0 || offset >= full.length) return null;
  const start = alignStartOut(full, offset);
  const end = alignEndOut(full, Math.min(full.length, start + CHUNK_CHARS));
  return { text: full.slice(start, end), source_offset: start, next_offset: end < full.length ? end : null };
}

/**
 * The `windows` of a stored find snapshot, validated against the stored text: contiguous in `text`, joined by
 * exactly WINDOW_SEPARATOR, in source order. Null when anything is off, so a receipt that does not hold
 * together is never trusted to place a span.
 */
export function parseWindows(raw: unknown, text: string): TextWindow[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 64) return null;
  const out: TextWindow[] = [];
  let at = 0, prevEnd = -1;
  for (const w of raw) {
    if (!w || typeof w !== "object") return null;
    const { source_offset, text_start, length } = w as Record<string, unknown>;
    if (![source_offset, text_start, length].every((n) => Number.isSafeInteger(n) && (n as number) >= 0)) return null;
    const so = source_offset as number, ts = text_start as number, len = length as number;
    if (ts !== at || len < 1 || ts + len > text.length || so < prevEnd) return null;
    if (out.length && text.slice(ts - WINDOW_SEPARATOR.length, ts) !== WINDOW_SEPARATOR) return null;
    out.push({ source_offset: so, text_start: ts, length: len });
    at = ts + len + WINDOW_SEPARATOR.length; prevEnd = so + len;
  }
  return at - WINDOW_SEPARATOR.length === text.length ? out : null;
}
