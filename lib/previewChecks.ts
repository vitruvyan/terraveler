import type { EditorialPreview, EditorialPreviewPlate, EditorialPreviewWaypoint } from "@/lib/editorialPreview";

/* What the machine can say about a saved draft before the editor reads it.
   Deterministic and read from the draft's own records: no model, no network,
   no source opened. The rules marked `out` mirror the dossier compiler, which
   leaves such an item out of the contribution; `look` marks something a person
   should read. Verifying a source against its consultation is the compiler's
   work and happens when the contribution is prepared — these checks never say
   a stop is verified, only that they found nothing to flag. */

export type Finding = {
  /** `out`: the compiler leaves the item out. `look`: worth reading. */
  level: "out" | "look";
  text: string;
};
export type Checked<T> = { item: T; findings: Finding[] };

const fold = (value: string) => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/* The compiler's own quotation rule, restated: lib/dossierCompiler.ts reads
   node:crypto and cannot be bundled for a page. test/preview-checks.test.ts
   holds the two to the same answers. */
const QUOTED = /["“”„«»][^"“”„«»]{1,2000}["“”„«»]/g;
export function hasQuotation(text: unknown): boolean {
  if (typeof text !== "string") return false;
  return (text.match(QUOTED) ?? []).some(q => q.slice(1, -1).trim().split(/\s+/).length >= 3);
}

/** Geography words that name no particular place: a reviewer writing "the coast" has not named "Florida coast". */
const GENERIC = new Set(["coast", "island", "islands", "river", "cape", "port", "area", "region", "near", "north", "south", "east", "west", "northern", "southern", "eastern", "western", "mouth", "point", "strait", "gulf", "lake", "mount", "fort", "town", "city", "village", "harbour", "harbor", "saint", "santa", "from", "with", "between", "modern", "present"]);
function placeTokens(value: string | null): string[] {
  if (!value) return [];
  const words = fold(value).split(/[^a-z]+/).filter(w => w.length >= 4);
  const specific = words.filter(w => !GENERIC.has(w));
  return [...new Set(specific.length ? specific : words)];
}

/** Reviewer issues that name this stop: by its number, or by every specific word of its place name. */
export function issuesNaming(w: Pick<EditorialPreviewWaypoint, "sequence" | "place_historical" | "place_modern">, issues: string[]): string[] {
  const names = [placeTokens(w.place_historical), placeTokens(w.place_modern)].filter(tokens => tokens.length > 0);
  const number = new RegExp(`\\b(?:waypoint|stop|stage)\\s*#?${w.sequence}\\b`, "i");
  return issues.filter(issue => {
    const words = new Set(fold(issue).split(/[^a-z]+/));
    return number.test(issue) || names.some(tokens => tokens.every(token => words.has(token)));
  });
}

export function waypointFindings(w: EditorialPreviewWaypoint, known: Set<string>, issues: string[]): Finding[] {
  const out: Finding[] = [];
  if (!w.arrival_date) out.push({ level: "out", text: "No arrival date. The compiler leaves a stop without one out of the contribution." });
  if (hasQuotation(w.event)) out.push({ level: "out", text: "The event text contains a quotation. Only a verified span may be printed as quoted, so the compiler leaves the stop out." });
  if (w.source_ids.length === 0) out.push({ level: "out", text: "No source is cited for this stop." });
  else if (w.source_ids.every(id => !known.has(id))) out.push({ level: "out", text: "None of the cited sources is in this draft's source list." });
  else if (w.source_ids.some(id => !known.has(id))) out.push({ level: "look", text: "One cited source is not in this draft's source list." });
  if (w.arrival_date && w.departure_date && w.departure_date < w.arrival_date) out.push({ level: "look", text: `The departure (${w.departure_date}) is recorded before the arrival (${w.arrival_date}).` });
  if (w.confidence === "reconstructed") out.push({ level: "look", text: "The coordinates are reconstructed, not recorded." });
  if (w.uncertainty) out.push({ level: "look", text: "The writer recorded an uncertainty for this stop." });
  for (const issue of issuesNaming(w, issues)) out.push({ level: "look", text: `The reviewer names this stop: ${issue}` });
  return out;
}

export function paragraphFindings(p: EditorialPreview["paragraphs"][number], known: Set<string>): Finding[] {
  const out: Finding[] = [];
  if (!p.source_ids.some(id => known.has(id))) out.push({ level: "out", text: p.source_ids.length ? "None of the cited sources is in this draft's source list." : "No source is cited for this paragraph." });
  if (hasQuotation(p.text)) out.push({ level: "out", text: "Contains a quotation. Nothing verifies a quotation in the narrative, so the compiler leaves the paragraph out." });
  return out;
}

export function plateFindings(p: EditorialPreviewPlate): Finding[] {
  const out: Finding[] = [];
  if (!p.date_original?.trim()) out.push({ level: "out", text: "No date recorded for when the image was made. The compiler leaves the plate out." });
  if (!p.credit?.trim() && !p.artist?.trim()) out.push({ level: "out", text: "No credit or maker recorded. The compiler leaves the plate out." });
  if (p.depiction === "unknown") out.push({ level: "look", text: "The Photo editor could not determine what kind of image this is." });
  return out;
}

/** Stops whose dates run backwards against the stop before them. Sequence is the writer's order; a date that goes back is worth a look. */
function outOfOrder(waypoints: EditorialPreviewWaypoint[]): Map<string, string> {
  const flagged = new Map<string, string>();
  let last: EditorialPreviewWaypoint | null = null;
  for (const w of [...waypoints].sort((a, b) => a.sequence - b.sequence)) {
    if (!w.arrival_date) continue;
    if (last && w.arrival_date < last.arrival_date!) flagged.set(w.id, `Arrives ${w.arrival_date}, before stop ${last.sequence} (${last.arrival_date}).`);
    last = w;
  }
  return flagged;
}

export type PreviewChecks = {
  stops: Checked<EditorialPreviewWaypoint>[];
  paragraphs: Checked<{ index: number }>[];
  plates: Checked<EditorialPreviewPlate>[];
  /** Reviewer issues that name no stop: they concern the draft as a whole, or could not be placed. */
  unplaced_issues: string[];
};

export function checkPreview(preview: EditorialPreview): PreviewChecks {
  const known = new Set(preview.sources.map(s => s.id));
  const issues = preview.review?.issues ?? [];
  const order = outOfOrder(preview.waypoints);
  const stops = preview.waypoints.map(w => {
    const findings = waypointFindings(w, known, issues);
    const late = order.get(w.id);
    if (late) findings.push({ level: "look", text: late });
    return { item: w, findings };
  });
  const placed = new Set(preview.waypoints.flatMap(w => issuesNaming(w, issues)));
  return { stops,
    paragraphs: preview.paragraphs.map((p, index) => ({ item: { index }, findings: paragraphFindings(p, known) })),
    plates: (preview.images?.plates ?? []).map(p => ({ item: p, findings: plateFindings(p) })),
    unplaced_issues: issues.filter(issue => !placed.has(issue)) };
}

export const flagged = <T,>(list: Checked<T>[]) => list.filter(entry => entry.findings.length > 0).length;
/** The worst finding decides how an item is marked. */
export const mark = (findings: Finding[]): "out" | "look" | "clear" =>
  findings.some(f => f.level === "out") ? "out" : findings.length ? "look" : "clear";
