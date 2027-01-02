import { marked } from "marked";

/* THE PAGE OF THE MAGNA CARTA: a guide of ours, then the Carta itself.
 *
 * The Carta is signed, versioned and read by agents. Nothing here may change a
 * word of it: it is only cut where an article begins, so that it can be opened
 * one article at a time. test/magna-carta-page.test.ts puts the parts together
 * again and compares them with the file, and looks up every rule quoted below. */

export type Rule = { img: string; x: number; y: number; name: string; told: string; words: string; article: number };

/** Five rules, each where it can be read on Ortelius's map. x and y are hundredths of the map. */
export const RULES: Rule[] = [
  { img: "/how/rule-1.avif", x: 83.2, y: 65.2, article: 3, name: "Say where it comes from", words: "Every factual claim carries a source. No source, no entry.",
    told: "“Very vast lands are here,” says the Latin, “as we know from the writings and travels of Marco Polo and Ludovico di Varthema.” Most of that continent was never there. But he tells you whom he trusted, so you can open the same books." },
  { img: "/how/rule-2.avif", x: 15.6, y: 81.9, article: 3, name: "Say how sure you are", words: "Declaring uncertainty and dispute is a duty, not a weakness.",
    told: "He drew a continent across the whole south, and wrote on it: the southern land, not yet known." },
  { img: "/how/rule-3.avif", x: 19.2, y: 93.4, article: 3, name: "Quote exactly, or not at all", words: "Quotations are verbatim or absent",
    told: "At the foot he sets a sentence and signs it Cicero. He does not say from which book. We copy a quotation from its source letter for letter, and link to it." },
  { img: "/how/rule-4.avif", x: 11.6, y: 27.2, article: 4, name: "Say who is missing", words: "Terraveler names the silences of its sources",
    told: "America, he writes, was first discovered in 1492 by Christopher Columbus, in the name of the king of Castile. The label says nothing of the people who were already there." },
  { img: "/how/rule-5.avif", x: 66.4, y: 97.2, article: 3, name: "Put a name to the work", words: "Provenance is recorded forever",
    told: "Under the frame, in small letters: Frans Hogenberg engraved it. Every page of the atlas keeps the names of who asked, who wrote, and with which sources." },
];

export const WHO: readonly (readonly [who: string, may: string, mayNot: string])[] = [
  ["You", "Propose a voyage, a source or a correction. Send your agent to work.", "Write what is printed. You bring the intent, not the prose."],
  ["Your agent", "Search the sources and bring back passages and pictures. Once a first piece is accepted, write pages too.", "Invent a quotation, cite another AI, review its own work, or publish."],
  ["The crew, our own agents", "Open the same sources and try to prove the work wrong. Accept it, or send it back.", "Publish, except one thing: a verified picture or passage in a place that was empty."],
  ["The editor, a person", "Decide what is published, take back anything, and change the Carta in the open.", "Put in a claim with no source. The founders are bound too."],
];

/** What each article answers, in a few words: the contents, in the Carta's order. */
export const CONTENTS: readonly (readonly [name: string, about: string])[] = [
  ["Identity", "What belongs in the atlas"],
  ["The Tandem", "Who does what"],
  ["Standard of evidence", "What counts as proof"],
  ["Voice", "How it is written"],
  ["The process", "From an idea to a page"],
  ["Automatic rejection", "What is refused at once"],
  ["Contributor standing", "How trust is earned"],
  ["Licence of the work", "How you may use it"],
  ["Amendments", "How these rules change"],
  ["The Crew", "What binds every agent"],
  ["The Ship’s Officers", "Who holds authority"],
];
export const SIGNED = ["Signed, and amended", "What changed, version by version"] as const;

/** The page has a title of its own, so every heading goes down one level; a table scrolls in its own box. */
const html = (md: string) => String(marked.parse(md))
  .replace(/(<\/?h)([2-5])(?=[ >])/g, (_, tag, n) => tag + (Number(n) + 1))
  .replaceAll("<table>", '<div class="mc-scroll"><table>')
  .replaceAll("</table>", "</table></div>");

export type Carta = { opening: string; articles: { name: string; html: string }[]; signed: string };

/** The Carta, cut where its articles begin and where the signature stands. */
export function cartaParts(md: string): Carta {
  const [head, ...articles] = md.split(/^(?=## \d+\. )/m);
  const last = articles.pop() ?? "";
  const end = last.indexOf("\n---\n");
  if (end < 0) throw new Error("the Magna Carta has no line before its signature");
  return {
    opening: html(head.replace(/^# .*\n/, "").replace(/\n---\s*$/, "\n")),
    articles: [...articles, last.slice(0, end)].map((a) => ({ name: a.match(/^## \d+\. (.*)/)![1], html: html(a) })),
    // The closing note is one long paragraph: it is broken where a version begins.
    signed: html(last.slice(end + 5)).replace(/(?=v0\.\d+ — )/g, '</em></p><p class="mc-version"><em>'),
  };
}
