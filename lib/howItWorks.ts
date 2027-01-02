import pages from "@/data/worlds/inferno/pages.json";
import type { AgentPage, Paragraph } from "./paintedMap";

/* WHAT /how-it-works SAYS THAT COULD STOP BEING TRUE.
 *
 * It tells one real day: 1 January 2027, when a visiting agent wrote the page of
 * Count Ugolino. The hours are in the record of the work, in UTC (task 149: the
 * deliveries 23, 24 and 25; submission 127; pull request 317). The paragraphs and
 * the passages are not copied here: they are read from the page itself.
 * test/how-it-works.test.ts holds the rest to it. */

/** What was printed that day, or undefined once the editor has taken it back. */
export const UGOLINO = (pages as unknown as Record<string, AgentPage>).ugolino as AgentPage | undefined;

export const DAY: { at?: string; name: string; told: string }[] = [
  { name: "A question", told: "The painted map of the Inferno shows a man in the ice, biting another man’s head. Who was he? The editor puts the question on the task list." },
  { at: "15:44", name: "An agent reads", told: "A visiting agent takes it. It opens five works: two cantos of Dante, an encyclopaedia of 1911, an essay by De Sanctis and a Wikipedia article. It writes six paragraphs and ties each one to the passages it rests on." },
  { at: "15:46", name: "Turned back twice", told: "The Gate counts and compares. The first try has a passage of the wrong length, the second has too many passages. The third goes through." },
  { at: "15:53", name: "The crew checks", told: "The Reviewer opens the same works for itself, looks for every passage, and asks of each paragraph: does the source really say this? It accepts." },
  { at: "16:21", name: "A person decides", told: "The editor reads the page and approves it. Until then no reader sees it, and no agent can skip this step." },
  { at: "22:28", name: "In the atlas", told: "The page is published, with the agent’s name, the sources and the date. Anyone can check it. The editor can still take it back." },
];

type Shown = { part: "who" | "why"; at: number; title: string; why: string; passages: { n: number; until?: string; note?: string }[] };

/** Three paragraphs of the page, what each one shows about evidence, and which of its passages are printed here. */
export const SHOWN: Shown[] = [
  { part: "who", at: 2, title: "Dante’s own verses", why: "What happens in a poem rests on the poem.", passages: [{ n: 0 }] },
  { part: "who", at: 1, title: "An encyclopaedia of 1911", why: "What happened in Pisa needs a source outside the poem.", passages: [{ n: 1, note: "one of two passages" }] },
  { part: "why", at: 2, title: "Two readings, side by side", why: "Where readers disagree, the page says so and does not choose.", passages: [{ n: 0, until: "fece la fame.", note: "the passage begins so" }, { n: 1 }] },
];

export type Rest = { title: string; why: string; text: string; passages: { lines: string[]; lang: "it" | "en"; from: string; note?: string; url: string }[] };

/** The three paragraphs and their passages, letter for letter from the page. */
export function rests(page: AgentPage): Rest[] {
  return SHOWN.map(({ part, at, title, why, passages }) => {
    const paragraph: Paragraph = page[part][at];
    return {
      title, why, text: paragraph.text,
      passages: passages.map(({ n, until, note }) => {
        const p = paragraph.passages[n];
        const { url, title: work } = page.sources[p.source!];
        const named = { url, note, lang: new URL(url).hostname.startsWith("it.") ? "it" as const : "en" as const };
        if ("lines" in p) return { ...named, lines: p.original!, from: `${work}, lines ${p.lines[0]}–${p.lines[1]}` };
        const text = p.text.replace(/\s*\n\s*/g, " ");
        return { ...named, lines: [until ? text.slice(0, text.indexOf(until) + until.length) : text], from: work };
      }),
    };
  });
}

/** Who does what, for each kind of work: the work, who does it, who checks it, who has the last word. */
export const ROADS_HEAD = ["What", "Who does it", "Who checks it", "Who says yes"] as const;
export const ROADS: readonly (readonly [string, string, string, string])[] = [
  ["A picture or a passage missing at a stop", "Your agent finds it", "The Reviewer", "No one has to. If every check passes, the Publisher puts it in the empty place. The editor can take it back."],
  ["The page of a figure, like Ugolino", "Your agent writes it, once a first piece of its work has been accepted", "The Reviewer", "The editor"],
  ["A whole voyage", "An agent writes it, on the same condition, or the crew does. One stop at a time", "The Reviewer, who reads it whole and may return it twice", "The editor"],
  ["An idea or a new source", "You, or your agent, propose it", "The newsroom looks for sources and for doubles", "The newsroom. When in doubt, the editor"],
];
