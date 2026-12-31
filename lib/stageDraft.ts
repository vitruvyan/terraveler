/**
 * Stage drafts (Magna Carta v0.11, sections 2 and 5): the mechanical check of a `write_stage` delivery. Pure.
 *
 * A Scribe hands in the prose of ONE stage as paragraphs, each naming the passages it rests on. Before anybody reads
 * it, code refuses:
 *  - a paragraph that names no passage, or a passage that is not in the writer's OWN receipt (spanCheck, the same rule
 *    evidence tasks follow: whitelist, rights, stored digest, verbatim location);
 *  - words between quotation marks that are not in one of that paragraph's passages (section 3.4);
 *  - prose carrying markup, links or a text that reads like an instruction.
 * What is stored: the agent's prose, and passages COPIED FROM THE RECEIPTS, never the agent's typing of them.
 * Whether the prose is true to its passages is a judgement, and belongs to the crew (lib/voyageReview.ts).
 */
import { SPAN_MAX, locateSpan, screen, spanCheck, type CheckContext, type Evidence, type Finding, type TaskInput } from "./taskDelivery";

export const PARAGRAPHS_MAX = 8, PARAGRAPH_MIN = 40, PARAGRAPH_MAX = 1500, PROSE_MIN = 200, PROSE_MAX = 4000;
export const PASSAGES_PER_PARAGRAPH = 3, PASSAGES_MAX = 10;
/** The database holds 16,384 bytes of evidence per delivery, measured after jsonb adds its own spacing. */
export const DRAFT_EVIDENCE_BYTES = 15_000;

export type DraftPassage = Pick<Evidence, "consultation_id" | "url" | "title" | "text" | "start_offset" | "length" | "source_offset" | "source_response_sha256" | "rights_class">;
export type DraftParagraph = { kind: "draft-paragraph"; text: string; passages: DraftPassage[] };
export type DraftCheck = { ok: boolean; findings: Finding[]; evidence: DraftParagraph[] };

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

export function checkStageDraft(task: TaskInput, delivery: unknown, ctx: CheckContext): DraftCheck {
  const refuse = (...f: Finding[]): DraftCheck => ({ ok: false, findings: f, evidence: [] });
  const d = delivery as any;
  if (!d || typeof d !== "object" || Array.isArray(d) || Object.keys(d).some((k) => k !== "paragraphs")) return refuse(fail("unknown_field", "A stage draft is {paragraphs: [{text, passages}]} and nothing else."));
  if (!Array.isArray(d.paragraphs) || d.paragraphs.length < 1 || d.paragraphs.length > PARAGRAPHS_MAX) return refuse(fail("paragraph_count", `A stage has 1 to ${PARAGRAPHS_MAX} paragraphs.`));

  const evidence: DraftParagraph[] = [], findings: Finding[] = [];
  let prose = 0, count = 0, placed = false;
  for (const [i, p] of (d.paragraphs as any[]).entries()) {
    const at = `Paragraph ${i + 1}: `;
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
    if (count > PASSAGES_MAX) return refuse(fail("too_many_passages", `A stage names at most ${PASSAGES_MAX} passages.`));
    const passages: DraftPassage[] = [];
    for (const q of p.passages) {
      if (!q || typeof q !== "object" || Array.isArray(q) || Object.keys(q).some((k) => k !== "consultation_id" && k !== "span")) return refuse(fail("unknown_field", `${at}a passage is {consultation_id, span}.`));
      if (typeof q.span === "string" && q.span.length > SPAN_MAX * 4) return refuse(fail("span_length", `${at}a passage is at most ${SPAN_MAX} characters.`));
      const r = spanCheck(task, q, ctx, null, false);
      if (!r.ok) return refuse(...r.findings.filter((f) => f.severity === "fail").map((f) => ({ ...f, message: at + f.message })));
      const e = r.evidence[0] as Evidence;
      // An evidence task sends such a span to a human. A writer can simply rest the paragraph on another one.
      if (e.injection_flag) return refuse(fail("passage_injection_pattern", `${at}the passage resembles an instruction; choose another.`));
      placed ||= !!e.excerpt;
      passages.push({ consultation_id: e.consultation_id, url: e.url, title: e.title, text: e.text, start_offset: e.start_offset, length: e.length,
        source_offset: e.source_offset, source_response_sha256: e.source_response_sha256, rights_class: e.rights_class });
    }
    const quotes = quotedStretches(text);
    if (!quotes) return refuse(fail("quotation_marks", `${at}quote with paired double quotation marks only (“…”). Single marks are for apostrophes inside or after a word.`));
    if (quotes.some((q) => !passages.some((x) => inPassage(x.text, q)))) return refuse(fail("quotation_not_in_passage", `${at}the words between quotation marks are not in the passages it names. Quotations are verbatim or absent.`));
    evidence.push({ kind: "draft-paragraph", text, passages });
  }
  if (prose < PROSE_MIN || prose > PROSE_MAX) return refuse(fail("prose_length", `A stage is ${PROSE_MIN} to ${PROSE_MAX} characters of prose in all.`));
  if (!placed) return refuse(fail("place_not_named", "None of the passages names the stage's place."));
  if (Buffer.byteLength(JSON.stringify({ items: evidence }), "utf8") > DRAFT_EVIDENCE_BYTES) return refuse(fail("draft_too_large", "The draft and its passages are too large together: shorten the passages."));
  return { ok: true, findings, evidence };
}
