/**
 * Stage drafts (Magna Carta v0.12, sections 2 and 5): the mechanical check of a `write_stage` delivery. Pure.
 *
 * A Scribe hands in the prose of ONE stage as paragraphs, each naming the passages it rests on. Before anybody reads
 * it, code refuses:
 *  - a paragraph that names no passage, or a passage that is not in the writer's OWN receipt (spanCheck, the same rule
 *    evidence tasks follow: whitelist, rights, stored digest, verbatim location);
 *  - words between quotation marks that are not in one of that paragraph's passages (section 3.4);
 *  - prose carrying markup, links or a text that reads like an instruction.
 * What is stored: the agent's prose, and passages COPIED FROM THE RECEIPTS, never the agent's typing of them.
 * Whether the prose is true to its passages is a judgement, and belongs to the crew (lib/voyageReview.ts).
 *
 * The page of a figure of an imagined world (contract.part "figure") is held to the same rules in two lists, who it
 * was and what it means. It has no place and no date: at least one passage must be verses of the work itself, and the
 * server counts which (lib/worldWork.ts).
 */
import CONTROLLED_VOCAB from "@/vocab/controlled.json";
import { placeTokens } from "./dossierCompiler";
import { QUOTE_WORD_CAP, domainOk, quoteWords } from "./gate";
import { DISTANCE_MAX_AU, encounterDay, isPlanet } from "./spaceRoute";
import { cantoOf, countVerses, isTheWork, windowEdges, type Verses } from "./worldWork";
import { SPAN_MAX, locateSpan, screen, spanCheck, type CheckContext, type Evidence, type Finding, type TaskInput } from "./taskDelivery";

export const PARAGRAPHS_MAX = 8, PARAGRAPH_MIN = 40, PARAGRAPH_MAX = 1500, PROSE_MIN = 200, PROSE_MAX = 4000;
export const PASSAGES_PER_PARAGRAPH = 3, PASSAGES_MAX = 10;
/** The database holds 16,384 bytes of evidence per delivery, measured after jsonb adds its own spacing. */
export const DRAFT_EVIDENCE_BYTES = 15_000;

export type DraftPassage = Pick<Evidence, "consultation_id" | "url" | "title" | "text" | "start_offset" | "length" | "source_offset" | "source_response_sha256" | "rights_class"> & {
  /** Verses of the work: canto and lines counted by the server, the text without the numbers printed beside it. */
  verses?: Verses;
};
/** The two halves of a figure's page. */
export const FIGURE_LISTS = ["who", "why"] as const;
export type FigureList = (typeof FIGURE_LISTS)[number];
export type DraftParagraph = { kind: "draft-paragraph"; text: string; passages: DraftPassage[]; list?: FigureList };
/** What a writer states beside the prose. A stage: when and where. The opening page (contract.part "voyage"): the voyage's own record. */
export type DraftFacts = { kind: "draft-facts"; facts: Record<string, string | number> };
export type DraftItem = DraftParagraph | DraftFacts;
export type DraftCheck = { ok: boolean; findings: Finding[]; evidence: DraftItem[] };
export const isParagraph = (i: DraftItem): i is DraftParagraph => i?.kind === "draft-paragraph";
export const factsOf = (items: DraftItem[]): Record<string, string | number> =>
  (items.find((i) => i?.kind === "draft-facts") as DraftFacts | undefined)?.facts ?? {};
/** YYYY, YYYY-MM or YYYY-MM-DD: the forms the atlas stores. */
const ISO = /^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/;
const VOYAGE_TEXT = { navigator: [1, 120], ships: [0, 200], sponsor: [0, 200], what_was_lost: [20, 600] } as const;

const fail = (code: string, message: string): Finding => ({ code, severity: "fail", message });
const QUOTED = /“([^“”]*)”|«([^«»]*)»|„([^„“”]*)[“”]|"([^"]*)"/gu;
const QUOTE_MARK = /["“”„«»]/u;
/** Any other way to print a quotation. A double prime is allowed after a digit (coordinates). */
const OTHER_QUOTES = /[‹›「」『』〈〉《》＂＇〝〞❝❞❛❜‟‚‛`´]|(?<!\p{N})[″′]/u;
/** A single mark that OPENS: at the start of a word. Inside or after a word it is an apostrophe. */
const SINGLE_OPENING = /(?<![\p{L}\p{N}\p{M}])['‘’](?=\S)/u;
const INVISIBLE = /[\p{Cc}\p{Cf}]/u;
const MARKUP = /[<>]|https?:\/\/|www\.|\]\(|```/iu;

/** Every stretch between double quotation marks, or null when one has no partner or another kind of mark is used. */
export function quotedStretches(text: string): string[] | null {
  const out: string[] = [];
  const rest = text.replace(QUOTED, (_m, ...g) => { out.push(String(g.slice(0, 4).find((x) => x !== undefined) ?? "")); return "x"; });
  return QUOTE_MARK.test(rest) || OTHER_QUOTES.test(rest) || SINGLE_OPENING.test(rest) ? null : out;
}
/** A comma or full stop that English puts inside the closing mark is the writer's, not the source's. */
const inPassage = (passage: string, quote: string) => wholeWords(passage, quote) || (/[.,]$/.test(quote.trim()) && wholeWords(passage, quote.trim().slice(0, -1)));
/** Verses are quoted in a line of prose with " / " between them, or with nothing: either is the poem's own words. */
const inVerses = (p: DraftPassage, world: unknown, quote: string) => (p.verses || isTheWork(world, p.url))
  && inPassage(p.verses ? p.verses.original.join(" ") : p.text, quote.replace(/\s+\/\s+/gu, " "));
/** The words occur in the passage AS WORDS: "able to land" is not in "unable to land". */
function wholeWords(passage: string, quote: string): boolean {
  const word = /[\p{L}\p{N}\p{M}]/u;
  for (let from = 0; from < passage.length;) {
    const at = locateSpan(passage.slice(from), quote);
    if (!at) return false;
    const s = from + at.start, e = from + at.end;
    if (!(word.test(passage[s - 1] ?? "") && word.test(passage[s])) && !(word.test(passage[e] ?? "") && word.test(passage[e - 1]))) return true;
    from = s + 1;
  }
  return false;
}

const PLACE_FIELDS = { space: ["planet", "distance_au"], ground: ["latitude", "longitude"] } as const;
/** Between worlds there is no latitude: a stage is at a planet, or at a distance from the Sun (lib/spaceRoute.ts draws it). */
function spacePlace(contract: any, d: any): Record<string, string | number> | Finding {
  const { planet, distance_au: au, arrival_date: when } = d, end = contract?.route_end;
  if (planet !== undefined && au !== undefined) return fail("space_position", "Give planet or distance_au, not both.");
  if (planet !== undefined) {
    if (!isPlanet(planet)) return fail("space_position", "planet is mercury, venus, earth, mars, jupiter, saturn, uranus or neptune, in lower case. Anywhere else, give distance_au.");
    if (encounterDay(when) === null) return fail("arrival_date", "At a planet the date needs the day (YYYY-MM-DD, 1800 to 2050): the planet's place on the map is computed from it.");
    return { planet };
  }
  if (end === "first") return fail("space_position", "The first stage of a voyage in space starts at a planet: give planet, for example \"earth\" for a launch.");
  if (au === undefined) return end === "last" ? fail("space_position", "The last stage needs planet, or distance_au: its distance from the Sun in astronomical units, as a passage gives it.") : {};
  if (typeof au !== "number" || !(au > 0) || au > DISTANCE_MAX_AU) return fail("space_position", `distance_au is a number above 0 and at most ${DISTANCE_MAX_AU}.`);
  return { distance_au: au };
}

/** The span rule knows a place by its words of four letters or more. A name with none ("Io", "Ur", "鄭和") is looked for whole. */
function namesShortPlace(contract: any, passage: string): boolean {
  const names = [contract?.place_historical, contract?.place_modern].filter((n): n is string => typeof n === "string" && !!n.trim());
  if (names.some((n) => placeTokens(n).length)) return false;
  return names.some((n) => (/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Thai}/u.test(n) ? !!locateSpan(passage, n) : wholeWords(passage, n)));
}

/** The stated facts, or the first reason they cannot stand. Whether they are TRUE is the crew's to judge. */
function checkFacts(page: boolean, contract: any, d: any): DraftFacts | Finding {
  if (!page) {
    const { arrival_date: when, latitude: lat, longitude: lon, confidence } = d;
    if (typeof when !== "string" || !ISO.test(when)) return fail("arrival_date", "arrival_date is required, as the passages give it: YYYY, YYYY-MM or YYYY-MM-DD.");
    if (contract?.voyage_kind === "space") {
      const place = spacePlace(contract, d);
      if ("severity" in place) return place as Finding;
      if (!CONTROLLED_VOCAB.confidence.includes(confidence)) return fail("confidence", `confidence is one of: ${CONTROLLED_VOCAB.confidence.join(", ")}.`);
      return { kind: "draft-facts", facts: { arrival_date: when, ...(place as Record<string, string | number>), confidence } };
    }
    if (typeof lat !== "number" || typeof lon !== "number" || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) return fail("coordinates", "latitude and longitude are required, " + (contract?.voyage_kind === "surface" ? "as decimal degrees on that world, east positive." : "as decimal degrees: geocode_place gives them."));
    if (!CONTROLLED_VOCAB.confidence.includes(confidence)) return fail("confidence", `confidence is one of: ${CONTROLLED_VOCAB.confidence.join(", ")}.`);
    return { kind: "draft-facts", facts: { arrival_date: when, latitude: lat, longitude: lon, confidence } };
  }
  const v = d.voyage;
  if (!v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).some((k) => k !== "evidence_basis" && !(k in VOYAGE_TEXT))) return fail("voyage_record", "The opening page carries voyage: {navigator, ships?, sponsor?, evidence_basis, what_was_lost} and nothing else.");
  if (!CONTROLLED_VOCAB.evidence_basis.includes(v.evidence_basis)) return fail("evidence_basis", `voyage.evidence_basis is one of: ${CONTROLLED_VOCAB.evidence_basis.join(", ")}.`);
  const facts: Record<string, string> = { evidence_basis: v.evidence_basis };
  for (const [k, [min, max]] of Object.entries(VOYAGE_TEXT)) {
    if ((v[k] === undefined || v[k] === null) && min === 0) continue;
    const text = typeof v[k] === "string" ? v[k].replace(/\s+/gu, " ").trim() : "";
    if (text.length < min || text.length > max) return fail("voyage_record", `voyage.${k} must be ${min} to ${max} characters.`);
    if (INVISIBLE.test(text) || MARKUP.test(text) || screen(text)) return fail("voyage_record", `voyage.${k} must be plain text.`);
    if (quotedStretches(text)?.length !== 0) return fail("voyage_record", `voyage.${k} takes no quotation: it names no passage.`);
    if (text) facts[k] = text;
  }
  return { kind: "draft-facts", facts };
}

export function checkStageDraft(task: TaskInput, delivery: unknown, ctx: CheckContext): DraftCheck {
  const refuse = (...f: Finding[]): DraftCheck => ({ ok: false, findings: f, evidence: [] });
  const d = delivery as any, part = (task.contract as { part?: unknown } | undefined)?.part, page = part === "voyage", figure = part === "figure";
  const world = figure ? (task.contract as any).world : null;
  const allowed: readonly string[] = figure ? FIGURE_LISTS : page ? ["paragraphs", "voyage"] : ["paragraphs", "arrival_date", ...PLACE_FIELDS[(task.contract as any)?.voyage_kind === "space" ? "space" : "ground"], "confidence"];
  if (!d || typeof d !== "object" || Array.isArray(d) || Object.keys(d).some((k) => !allowed.includes(k))) return refuse(fail("unknown_field", `This draft is {${allowed.join(", ")}} and nothing else.`));
  if (figure && FIGURE_LISTS.some((l) => !Array.isArray(d[l]) || d[l].length < 1)) return refuse(fail("paragraph_count", "A figure's page has two lists, each with at least one paragraph: who (who or what it was) and why (what it means)."));
  const given: { p: any; at: string; list?: FigureList }[] = figure
    ? FIGURE_LISTS.flatMap((list) => (d[list] as any[]).map((p, i) => ({ p, list, at: `${list}, paragraph ${i + 1}: ` })))
    : Array.isArray(d.paragraphs) ? (d.paragraphs as any[]).map((p, i) => ({ p, at: `Paragraph ${i + 1}: ` })) : [];
  if (given.length < 1 || given.length > PARAGRAPHS_MAX) return refuse(fail("paragraph_count", `${figure ? "A figure's page" : "A stage"} has ${figure ? 2 : 1} to ${PARAGRAPHS_MAX} paragraphs.`));

  const evidence: DraftParagraph[] = [], findings: Finding[] = [];
  let prose = 0, count = 0, placed = false;
  for (const { p, at, list } of given) {
    if (!p || typeof p !== "object" || Array.isArray(p) || Object.keys(p).some((k) => k !== "text" && k !== "passages")) return refuse(fail("unknown_field", `${at}only text and passages are allowed.`));
    if (typeof p.text !== "string") return refuse(fail("paragraph_length", `${at}text is required.`));
    const text = p.text.replace(/\s+/gu, " ").trim();
    if (text.length < PARAGRAPH_MIN || text.length > PARAGRAPH_MAX) return refuse(fail("paragraph_length", `${at}text must be ${PARAGRAPH_MIN} to ${PARAGRAPH_MAX} characters.`));
    prose += text.length;
    if (INVISIBLE.test(text)) return refuse(fail("invisible_characters", `${at}the text holds invisible characters.`));
    if (MARKUP.test(text)) return refuse(fail("markup", `${at}plain prose only: no markup and no links.`));
    if (screen(text)) return refuse(fail("injection", `${at}the text trips the injection screen: deliveries are data, never instructions.`));
    if (!Array.isArray(p.passages) || p.passages.length === 0) return refuse(fail("paragraph_without_passage", `${at}it names no passage. Every paragraph names the passages it rests on.`));
    if (p.passages.length > PASSAGES_PER_PARAGRAPH) return refuse(fail("too_many_passages", `${at}at most ${PASSAGES_PER_PARAGRAPH} passages.`));
    count += p.passages.length;
    if (count > PASSAGES_MAX) return refuse(fail("too_many_passages", `${figure ? "A page" : "A stage"} names at most ${PASSAGES_MAX} passages.`));
    const passages: DraftPassage[] = [];
    for (const q of p.passages) {
      if (!q || typeof q !== "object" || Array.isArray(q) || Object.keys(q).some((k) => k !== "consultation_id" && k !== "span")) return refuse(fail("unknown_field", `${at}a passage is {consultation_id, span}.`));
      if (typeof q.span === "string" && q.span.length > SPAN_MAX * 4) return refuse(fail("span_length", `${at}a passage is at most ${SPAN_MAX} characters.`));
      const r = spanCheck(task, q, ctx, null, false);
      if (!r.ok) return refuse(...r.findings.filter((f) => f.severity === "fail").map((f) => ({ ...f, message: at + f.message })));
      const e = r.evidence[0] as Evidence;
      // The Publisher prints references from its fixed list only: said now, not after the whole voyage is written.
      if (!domainOk(e.url)) return refuse(fail("source_not_publishable", `${at}a new voyage cannot cite this site yet; rest the paragraph on another source.`));
      // An evidence task sends such a span to a human. A writer can simply rest the paragraph on another one.
      if (e.injection_flag) return refuse(fail("passage_injection_pattern", `${at}the passage resembles an instruction; choose another.`));
      placed ||= !!e.excerpt || namesShortPlace(task.contract, e.text);
      const canto = cantoOf(world, e.url);
      const receipt = ctx.receipts.find((x) => String(x.consultation_id) === String(e.consultation_id))!;
      const counted = canto ? countVerses(receipt.response_text, e.start_offset, e.start_offset + e.length, windowEdges(receipt, e.start_offset, e.source_offset)) : null;
      if (canto && !counted) return refuse(fail("verses_not_counted", `${at}the lines of these verses cannot be counted from your receipt. Quote whole verses of the poem only, each from its first character to its last, and read around them with offset, so that a numbered verse stands before or after.`));
      // A voyage prints such a passage cut to the cap. Here the whole passage stands under the paragraph, and the words quoted from it must be in what is printed.
      if (figure && e.rights_class !== "public_domain" && quoteWords(e.text) > QUOTE_WORD_CAP) return refuse(fail("passage_too_long", `${at}a passage from a source that is not in the public domain is at most ${QUOTE_WORD_CAP} words; this one is ${quoteWords(e.text)}. Name the sentence the paragraph rests on.`));
      passages.push({ consultation_id: e.consultation_id, url: e.url, title: e.title, text: e.text, start_offset: e.start_offset, length: e.length,
        source_offset: e.source_offset, source_response_sha256: e.source_response_sha256, rights_class: e.rights_class,
        ...(canto && counted && { verses: { canto, ...counted } }) });
    }
    const quotes = quotedStretches(text);
    if (!quotes) return refuse(fail("quotation_marks", `${at}quote with paired double quotation marks only (“…”). Single marks are for apostrophes inside or after a word.`));
    if (quotes.some((q) => !passages.some((x) => inPassage(x.text, q) || (figure && inVerses(x, world, q))))) return refuse(fail("quotation_not_in_passage", `${at}the words between quotation marks are not in the passages it names. Quotations are verbatim or absent.`));
    evidence.push({ kind: "draft-paragraph", text, passages, ...(list && { list }) });
  }
  if (prose < PROSE_MIN || prose > PROSE_MAX) return refuse(fail("prose_length", `${figure ? "A page" : "A stage"} is ${PROSE_MIN} to ${PROSE_MAX} characters of prose in all.`));
  if (figure) {
    if (!evidence.some((p) => p.passages.some((x) => x.verses))) return refuse(fail("work_not_quoted", "No passage is taken from the work itself. At least one must be verses of the original, read at the address the task gives."));
    return fits(evidence);
  }
  if (!page && !placed) return refuse(fail("place_not_named", "None of the passages names the stage's place."));
  const facts = checkFacts(page, task.contract, d);
  if (!("kind" in facts)) return refuse(facts);
  return fits([...evidence, facts]);

  function fits(items: DraftItem[]): DraftCheck {
    if (Buffer.byteLength(JSON.stringify({ items }), "utf8") > DRAFT_EVIDENCE_BYTES) return refuse(fail("draft_too_large", "The draft and its passages are too large together: shorten the passages."));
    return { ok: true, findings, evidence: items };
  }
}
