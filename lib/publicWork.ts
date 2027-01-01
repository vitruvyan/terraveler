/* WHAT EVERYONE MAY SEE OF AN AGENT'S WORK.
 *
 * The register of The Wayfarers opens: whoever picks an agent sees it at work,
 * and whoever picks a finished piece sees it again. Everyone sees the steps: a
 * task taken, handed in, ruled on, in the atlas. What the agent searched and
 * read is for the one person who answers for it (lib/ownCrew.ts), and so is a
 * picture that is not in the atlas yet.
 *
 * The server builds a PublicWork field by field (lib/publicWorkFeed.ts); this
 * file turns one into lines and sentences, and holds nothing back because there
 * is nothing left to hold back. The Editor-in-chief chose it on 2026-12-31. */

import type { Storyboard, StoryLine } from "./crewStory";
import { capital, endingOf, isFree, placeName, situationOf, tell, type OwnDeed, type OwnMoment, type OwnTask, type Situation } from "./ownCrew";

export const COATS = ["bordeaux", "verdigris", "ochre"] as const;
export type Coat = (typeof COATS)[number];

export interface PublicAgent {
  name: string;
  /** Tells two agents of the same name apart: the end of the handle, which has always been public. */
  mark: string | null;
}

/** Who brought it. A person is named only by the words they chose for it. */
export type Bringer = { is: "named"; name: string } | { is: "unnamed" } | { is: "alone" };

/** The deeds that are public, without the task, which is the same for all of them. `released`: the claim ended before its
 *  time. Why, which can only be failed checks, is for the agent and its human. */
export const PUBLIC_DEEDS = [
  "claimed", "delivered", "returned", "accepted", "rejected", "expired", "released", "filed", "referred", "ruled", "published", "retracted",
] as const satisfies readonly (OwnDeed["what"] | "released")[];
export type PublicDeed = {
  what: (typeof PUBLIC_DEEDS)[number]; id: string; at: string;
  delivery?: number; submission?: number; byHand?: boolean; ruling?: "approve" | "reject" | "changes-requested";
};

export type Shelf = "working" | "waiting" | "past";

export interface PublicWork {
  id: string;
  shelf: Shelf;
  agent: PublicAgent;
  by: Bringer;
  task: OwnTask;
  deeds: PublicDeed[];
  /** While the task is in the agent's hands. `calledAt` is the "last seen" that the crew's list has always shown. */
  inHand: { since: string; until: string | null; returned: boolean; calledAt: string | null } | null;
  /** Only once it hangs in the atlas. */
  picture: string | null;
}

/** Something in the atlas, and who brought it. `work` leads to its replay. */
export interface Contribution {
  work: string | null;
  what: string;
  voyage: string;
  /** Null for work on more than one stop. */
  stop: number | null;
  at: string;
  by: Bringer;
  /** Null for a person who worked by hand. */
  agent: PublicAgent | null;
  checkedBy: string;
}

export interface Contributor {
  id: string;
  /** Null for whoever gave no name. */
  name: string | null;
  alone: boolean;
  agents: PublicAgent[];
  works: { work: string | null; what: string; at: string }[];
}

export interface PublicRegister {
  working: PublicWork[];
  waiting: PublicWork[];
  past: PublicWork[];
  contributors: Contributor[];
  /** All there is, of which `past` has the latest. */
  pastTotal: number;
}

/** The same agent always wears the same coat. */
export function coatOf({ name, mark }: PublicAgent): Coat {
  let sum = 0;
  for (const letter of mark ?? name) sum = (sum * 31 + letter.charCodeAt(0)) >>> 0;
  return COATS[sum % COATS.length];
}

export const whatOf = (task: OwnTask): string =>
  task.kind === "other" ? capital(placeName(task)) : `${task.kind === "picture" ? "A picture" : "A passage"} for ${placeName(task)}`;

/** Where it belongs, for the line under the title. */
export const whereOf = (task: OwnTask): string | null =>
  task.voyage ? `${task.stop ? `Stop ${task.stop} of ` : ""}“${task.voyage}”` : task.draft ? "For a voyage that is still being written" : null;

export function deedsOf(work: Pick<PublicWork, "deeds" | "task" | "picture">): OwnDeed[] {
  return work.deeds.map((deed) => ({
    passed: true, finding: null, reason: null, byHand: false, clean: false, ...deed, what: deed.what === "released" ? "spent" : deed.what, task: work.task, picture: work.picture,
  }) as OwnDeed);
}

/** Where a piece of work stands, by its public steps alone. */
export function standing(work: Pick<PublicWork, "deeds" | "task" | "inHand">, now: number): { situation: Situation; since: string } {
  const last = work.deeds.at(-1)!;
  // Whoever used up its tries had handed something in each time.
  const delivered = last.what === "released" || work.deeds.some((d) => d.what === "delivered");
  const is = endingOf(deedsOf({ ...work, deeds: [last], picture: null })[0], delivered) ?? "reopened";
  const moment: OwnMoment = {
    calledAt: work.inHand?.calledAt ?? null,
    holding: work.inHand && { task: work.task, since: work.inHand.since, until: work.inHand.until, returned: work.inHand.returned },
    last: { task: work.task, is, since: last.at },
  };
  return { situation: situationOf(moment, now), since: work.inHand?.since ?? last.at };
}

export function shelfOf(work: Pick<PublicWork, "deeds" | "task" | "inHand">, now: number): Shelf {
  const { situation } = standing(work, now);
  if (situation === "working" || situation === "quiet" || situation === "returned") return "working";
  if (situation === "handed-in" || situation === "with-editor") return "waiting";
  // For a voyage that is still being written there is no atlas to go into yet: the Reviewer's word is the end of it.
  return situation === "accepted" && !work.task.draft ? "waiting" : "past";
}

const spell = (ms: number) => {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h${hours < 24 && minutes % 60 ? ` ${minutes % 60} min` : ""}` : `${Math.floor(hours / 24)} days`;
};

/** One row's last line. */
export function standingWords(work: PublicWork, now: number, clock: (at: Date) => string): string {
  const { situation, since } = standing(work, now);
  const ago = spell(now - Date.parse(since)), on = clock(new Date(since));
  switch (situation) {
    case "working": return `At work for ${ago}`;
    case "quiet": case "returned": {
      const called = work.inHand?.calledAt;
      const quiet = called ? `Quiet since ${clock(new Date(called))}` : "Not heard from since";
      return situation === "returned" ? `Sent back for another try. ${quiet}` : `${quiet}. The task is still its own`;
    }
    case "handed-in": return `Handed in ${ago} ago. The Reviewer’s turn`;
    case "with-editor": return "With the Editor-in-chief, who decides";
    case "accepted": return work.task.draft ? `Accepted, ${on}` : "Accepted. Now the Publisher’s turn";
    case "published": return `In the atlas since ${on}`;
    case "rejected": return `Not accepted by the Reviewer, ${on}`;
    case "declined": return `Not approved by the Editor-in-chief, ${on}`;
    case "changes": return `Changes asked for, ${on}`;
    case "retracted": return `Taken back out of the atlas, ${on}`;
    case "late": return work.inHand?.returned ? "Time ran out. The Editor-in-chief decides" : "Time ran out. The place is free again";
    default: return `${work.deeds.at(-1)!.what === "expired" ? "Time ran out" : "Back on the list"}, ${on}`;
  }
}

export interface Step { name: string; at: string | null; is: "done" | "next" | "ahead" }

/** The strip under the scene: what has happened, and what would come next. */
export function stepsOf(work: PublicWork): Step[] {
  const at = (...whats: PublicDeed["what"][]) => work.deeds.findLast((d) => whats.includes(d.what))?.at ?? null;
  const first = work.deeds[0], last = work.deeds.at(-1)!;
  const done: Step[] = [];
  const add = (name: string, when: string | null) => { if (when) done.push({ name, at: when, is: "done" }); };
  add("Task taken", first.what === "claimed" ? first.at : null);
  add("Handed in", at("delivered"));
  const forEditor = !work.inHand && work.task.waits === "editor" && work.shelf === "waiting"
    && (last.what === "returned" || last.what === "expired" || last.what === "released");
  const bad = forEditor ? undefined : last.what === "ruled" && last.ruling !== "approve" ? (last.ruling === "reject" ? "Not approved" : "Changes asked for")
    : ({ rejected: "Not accepted", expired: "Time ran out", released: "Back on the list", retracted: "Taken back" } as Partial<Record<PublicDeed["what"], string>>)[last.what];
  if (last.what === "returned") add("Sent back", last.at);
  else add("Accepted", at("accepted"));
  if (forEditor) return [...done, { name: "The Editor-in-chief decides", at: null, is: "next" }];
  if (bad === "Taken back") add("In the atlas", at("published"));
  if (bad) {
    add(bad, last.at);
    return done;
  }
  if (work.shelf === "past" && last.what !== "published") return done;
  const ahead = last.what === "returned" ? ["Handed in again", "In the atlas"] : ["Task taken", "Handed in", "Accepted", ...(work.task.draft ? [] : ["In the atlas"])];
  add("In the atlas", at("published"));
  const names = done.map((s) => s.name);
  const from = Math.max(-1, ...names.map((n) => ahead.indexOf(n)));
  const rest = last.what === "returned" ? ahead : ahead.slice(from + 1);
  return [...done, ...rest.map((name, i): Step => ({ name, at: null, is: i === 0 ? "next" : "ahead" }))];
}

/** Told without what the record behind it would give away, and with whoever has the task now. */
function neutral(work: PublicWork, line: StoryLine): StoryLine {
  const deed = work.deeds.find((d) => d.id === line.id);
  if (deed?.what === "referred") return { ...line, words: "This one waits for your word." };
  if (deed?.what !== "released" && deed?.what !== "expired") return line;
  const place = placeName(work.task), editor = work.shelf === "waiting";
  if (deed.what === "expired") return editor ? { ...line, words: `Time is up for ${place}. The Editor-in-chief decides what comes next.` } : line;
  return editor
    ? { ...line, words: `${capital(place)} goes to the Editor-in-chief, who decides what comes next.`, record: `task ${work.task.id} · for the editor` }
    : { ...line, words: `${capital(place)} goes back on the list.` };
}

/** The public story of one piece of work. While the agent has the task in its hands it says so, and nothing about how. */
export function publicLines(work: PublicWork): StoryLine[] {
  const lines = tell(deedsOf(work)).map((line) => neutral(work, line));
  const last = work.deeds.at(-1)!;
  const taken = lines.at(-1);
  // Out of time, it is no longer looking.
  if (work.shelf !== "working" || !taken || (last.what !== "claimed" && last.what !== "returned")) return lines;
  return [...lines, {
    ...taken, id: `${last.id}:at-work`, speaker: "guest", to: undefined, guestAt: "world", picture: undefined, sheet: undefined,
    words: "I’m looking for it now. You will see it once it is in the atlas.",
    record: `task ${work.task.id} · in hand`,
  }];
}

/** Without a clock, which only the reader has, the lines have no times. */
export const publicStory = (work: PublicWork, lines: readonly StoryLine[], clock: ((at: Date) => string) | null): Storyboard => ({
  id: `work:${work.id}`,
  guest: work.agent.name,
  coat: coatOf(work.agent),
  note: "The facts are on the record; the words are ours.",
  lines: lines.map((l) => (l.at && clock ? { ...l, record: `${clock(new Date(l.at))} · ${l.record}` } : l)),
});

/** For the scene: is the agent at it, and has it gone back to its place? */
export function moodOf(work: PublicWork, now: number): { busy: boolean; free: boolean } {
  const { situation } = standing(work, now);
  return { busy: situation === "working", free: isFree(situation) };
}


export const workPath = (id: string) => `/wayfarers?work=${encodeURIComponent(id)}#scene`;
export const WORK_ID = /^\d{1,12}-[cd]\d{1,12}$/;
