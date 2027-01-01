/**
 * What an editor is asked about a map, and the letter its author gets back. One text for the Desk, the guide
 * (docs/DRAW_A_MAP.md) and the agent's answer, so an author is judged by the words they read beforehand.
 *
 * Pure, and safe in the browser.
 */
export const MAP_QUESTIONS = [
  { id: "clear", short: "Clear", text: "Can you recognise every stop on a phone?" },
  { id: "style", short: "One style", text: "Are all the pictures in the same style?" },
  { id: "faithful", short: "Faithful", text: "Is it faithful to the book, and does it say what it invents?" },
  { id: "path", short: "Path", text: "Is the path from one stop to the next clear?" },
  { id: "beautiful", short: "Beautiful", text: "Is it beautiful even without the text?" },
] as const;
export interface MapQuestion { id: (typeof MAP_QUESTIONS)[number]["id"]; short: string; text: string }
export type MapKind = "sample" | "whole";
export interface MapCase { kind: MapKind; /** A world several people draw. */ shared?: boolean; /** One picture for every stop. */ sheet?: boolean }

/** On a shared world many hands are welcome, so what must match is the frame around them. */
export const COMMON_FRAME: MapQuestion = { id: "style", short: "Common frame", text: "Does it keep the common frame of this world?" };

/** Only the questions this delivery can answer: one stop has no path, and one sheet has nothing to match. */
export const questionsFor = (c: MapCase): MapQuestion[] => MAP_QUESTIONS.flatMap((q): MapQuestion[] =>
  q.id === "path" ? (c.kind === "whole" ? [q] : [])
  : q.id === "style" ? (c.shared ? [COMMON_FRAME] : c.kind === "whole" && !c.sheet ? [q] : [])
  : [q]);

export interface MapAnswer { question: MapQuestion["id"]; yes: boolean; /** Ids of the stops to change. */ stops: string[]; note: string }
export type MapVerdict = "accepted" | "changes" | "rejected";
export type MapDecision = { verdict: MapVerdict; answers: MapAnswer[]; reason: string };

export const NOTE_MAX = 2000;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/**
 * Reads what the Desk sent. A map is accepted when every answer is yes, sent back when a "no" says where and what, and rejected with
 * a reason. Returns the sentence to show when something is missing.
 */
export function readDecision(raw: unknown, c: MapCase, stopIds: readonly string[]): MapDecision | string {
  const r = (raw ?? {}) as Record<string, unknown>;
  const verdict = r.verdict;
  if (verdict !== "accepted" && verdict !== "changes" && verdict !== "rejected") return "Choose what to do with this map.";
  const given = Array.isArray(r.answers) ? (r.answers as Record<string, unknown>[]) : [];
  const answers: MapAnswer[] = [];
  for (const q of questionsFor(c)) {
    const a = given.find((x) => x?.question === q.id);
    if (!a || typeof a.yes !== "boolean") { if (verdict === "rejected") continue; return `Answer this first: ${q.text}`; }
    const stops = Array.isArray(a.stops) ? stopIds.filter((id) => (a.stops as unknown[]).includes(id)) : [];
    const note = str(a.note);
    if (note.length > NOTE_MAX) return `Keep each note under ${NOTE_MAX} characters.`;
    if (!a.yes && verdict !== "rejected" && (!stops.length || !note)) return `Say at which stops, and what would make it better: ${q.text}`;
    answers.push(a.yes ? { question: q.id, yes: true, stops: [], note: "" } : { question: q.id, yes: false, stops, note });
  }
  const reason = str(r.reason);
  if (reason.length > NOTE_MAX) return `Keep the reason under ${NOTE_MAX} characters.`;
  if (verdict === "rejected" && !reason) return "Say why. The author reads it.";
  const no = answers.some((a) => !a.yes);
  if (verdict === "accepted" && no) return "A map is accepted when every answer is yes.";
  if (verdict === "changes" && !no) return "There is nothing to change: every answer is yes.";
  return { verdict, answers, reason: verdict === "rejected" ? reason : "" };
}

export interface MapLetter { opening: string; notes: { question: string; stops: string[]; note: string }[] }

/** What the author reads. `names` turns a stop's id into its name. */
export function mapLetter(d: MapDecision, c: MapCase, names: (id: string) => string): MapLetter {
  if (d.verdict === "rejected") return { opening: d.reason, notes: [] };
  if (d.verdict === "accepted") return { notes: [], opening: c.kind === "sample"
    ? "Your first stop is accepted. Paint the others in the same style, then send the whole map."
    : "Your map is accepted. Terraveler keeps a copy of it, with your name. You remain its owner." };
  return { opening: "Thank you for your map. This is what would make it better. Change it, then send it again.",
    notes: d.answers.filter((a) => !a.yes).map((a) => ({ question: questionsFor(c).find((q) => q.id === a.question)?.text ?? a.question, stops: a.stops.map(names), note: a.note })) };
}
