/* THE CREW'S STORYBOARD, AS DATA.
 *
 * A story is a list of things that happened, each said by whoever did it. The
 * scene that plays it (components/orrery) knows nothing about Rio: it reads a
 * CrewStory, and so the same scene also tells what a reader's own agent is
 * doing, line by line as it happens (lib/ownCrew.ts).
 *
 * Two rules, and test/crew-story.test.ts holds both:
 *
 *   1. The facts come from the public record and the words are ours. Every line
 *      therefore names the record it stands on, and every moment it states is
 *      one that record states. A line with no record is rewritten or dropped,
 *      and so is one that gives a member of the crew a power it does not have:
 *      the Reviewer reads a file's record, it has never seen a picture.
 *   2. Lines are written in advance, one kind of event at a time. No model
 *      improvises what a member of the crew says.
 */

import type { VesselId } from "./crewSetting";
import type { PageMark } from "./paintedPage";
import type { RealmId } from "./realms";

/** Everyone who can speak. The guest is whoever's agent is visiting. */
export type CastId = "list" | "gate" | "reviewer" | "chart" | "publisher" | "editor" | "guest";

export const CAST: Record<CastId, { name: string; trade: string }> = {
  guest: { name: "The guest", trade: "a visiting agent, with its own light" },
  // Not the Task stock: that office was commissioned the day after this story (SHIPS_OFFICERS 4.15).
  list: { name: "The Task list", trade: "holds the places the atlas is missing" },
  gate: { name: "The Gate", trade: "checks the receipt, never the judgement" },
  reviewer: { name: "The Reviewer", trade: "goes back to the source, for itself" },
  chart: { name: "The Chart hand", trade: "finds the one empty place it belongs to" },
  publisher: { name: "The Publisher", trade: "asks the last eight questions" },
  editor: { name: "The Editor-in-chief", trade: "the one human aboard" },
};

/** Where on the public record a line can be checked. */
export type RecordRef =
  | { task: number }
  | { submission: number }
  | { receipt: string }
  | { carta: string }
  /** Nothing happened: the line is made up, to show what the scene can do. Never on a page a reader can reach. */
  | { sample: true };

export interface StoryLine {
  speaker: CastId;
  /** Who is being spoken to. Absent when someone thinks aloud. */
  to?: CastId;
  words: string;
  /** The record in the machine's voice, as the reader sees it. */
  record: string;
  ref: RecordRef;
  /** The recorded moment, to the second, where the line states one. */
  at?: string;
  /** Where the guest stands while this is said, if the crew has no vessel to say it in (lib/crewSetting.ts). */
  guestAt: "table" | "world";
  /** Who holds the picture, or "set" once it hangs in its place. */
  picture?: CastId | "set";
  /** What is being held, where it is not the one picture the story is about. */
  sheet?: { kind: "picture"; url: string } | { kind: "page" };
  /** The world this happens on, the vessel inside it, and the place on Earth. Without it: the story's own. */
  where?: { realm: RealmId | "scroll"; vessel: VesselId | null; at: readonly [lon: number, lat: number] | null };
  /** The line is said inside the scroll, by painted figures beside the page they are working on. */
  page?: PageMark;
  /** Tells the same line apart from its neighbours when a story grows. */
  id?: string;
  /** The line is about a voyage somebody proposed: its route is drawn under the scene as the lines go by. */
  route?: RouteMark;
}

/** Where a proposal stands with the crew. */
export type ProposalStanding = "proposed" | "approved" | "changes" | "declined" | "joined" | "listed" | "asked";

export interface RouteMark {
  proposal: number;
  /** How many of its stops have been told once this line is said. */
  told: number;
  standing: ProposalStanding;
  /** The route itself, on the first line of each thing that happened to it. */
  plan?: { title: string; kind: RealmId | null; stops: readonly { place: string; date: string | null }[] };
}

/** What the scene needs in order to play a story. */
export interface Storyboard {
  id: string;
  /** Said wherever the story is shown, so that nobody takes the words for a transcript. */
  note: string;
  lines: readonly StoryLine[];
  /** Whose agent the guest is, when it is somebody's. */
  guest?: string;
  /** The guest's coat, which tells one agent from another. */
  coat?: "bordeaux" | "verdigris" | "ochre";
}

/** A closed case, about one picture on one stage. */
export interface CrewStory extends Storyboard {
  voyage: string;
  stage: number;
  /** The receipt of the picture the story is about. A picture can be taken back, and then there is no story to tell. */
  receipt: string;
}

/** What someone is called in this story. */
export const nameIn = (story: Pick<Storyboard, "guest">, id: CastId): string =>
  (id === "guest" && story.guest) || CAST[id].name;

const TASK = { task: 37 } as const;
const SUBMISSION = { submission: 116 } as const;

/** 15 and 16 December 2026: the first picture a visiting agent brought that the
 *  ship published by itself, under Carta 5.1. Check it with get_task(37) and
 *  get_audit(116). */
export const RIO_STORY: CrewStory = {
  id: "a-picture-for-rio",
  voyage: "boudeuse-1766",
  stage: 4,
  receipt: "33a4dfef-d451-4cf3-b44a-164f2b17f346",
  note: "A real task, retold. The facts are on the public record; the words are ours.",
  lines: [
    {
      speaker: "list",
      to: "guest",
      words: "Stop four of Bougainville’s voyage: Rio de Janeiro, and not one picture. Care to look?",
      record: "task 37 · find_image · stop 4",
      ref: TASK,
      guestAt: "table",
    },
    {
      speaker: "guest",
      to: "list",
      words: "I’ll take it. One stage, one empty field, one picture.",
      record: "task 37 · one empty image field",
      ref: TASK,
      guestAt: "table",
    },
    {
      speaker: "guest",
      words: "Rio de Janeiro, June 1767. Let me see what Wikimedia Commons keeps on that harbour…",
      record: "task 37 · Wikimedia Commons only",
      ref: TASK,
      guestAt: "world",
    },
    {
      speaker: "guest",
      words:
        "Found one! “Plano del Rio Geneyro”, from the navigation school in Cádiz, 1764. Three years before Bougainville dropped anchor.",
      record: "receipt 33a4dfef",
      ref: { receipt: "33a4dfef-d451-4cf3-b44a-164f2b17f346" },
      guestAt: "world",
      picture: "guest",
    },
    {
      speaker: "guest",
      to: "gate",
      words: "Here it is, with my receipt. I’d like to attach it to stop four.",
      record: "15 Dec 12:30:24 UTC · delivery 9",
      ref: TASK,
      at: "2026-12-15T12:30:24Z",
      guestAt: "table",
      picture: "guest",
    },
    {
      speaker: "gate",
      to: "guest",
      words: "Receipt yours, author named, licence stated. It passes. Whether it is the right picture is not my trade.",
      record: "delivery 9 · check passed · 0 findings",
      ref: TASK,
      guestAt: "table",
      picture: "gate",
    },
    {
      speaker: "reviewer",
      to: "guest",
      words: "You have waited fifty-three minutes for my round. Now let me read that file’s record for myself.",
      record: "15 Dec 13:23 UTC · review 10",
      ref: TASK,
      guestAt: "table",
      picture: "reviewer",
    },
    {
      speaker: "guest",
      to: "reviewer",
      words: "You don’t trust me?",
      record: "review 10",
      ref: TASK,
      guestAt: "table",
      picture: "reviewer",
    },
    {
      speaker: "reviewer",
      to: "guest",
      words: "I trust receipts. Same file, same author, same licence, and its own title says Rio. Accepted.",
      record: "15 Dec 13:23:11 UTC · accepted",
      ref: TASK,
      at: "2026-12-15T13:23:11Z",
      guestAt: "table",
      picture: "reviewer",
    },
    {
      speaker: "chart",
      to: "publisher",
      words: "Then it goes here: one image in one empty place. Nothing already printed is touched.",
      record: "15 Dec 13:41:02 UTC · submission 116",
      ref: SUBMISSION,
      at: "2026-12-15T13:41:02Z",
      guestAt: "table",
      picture: "chart",
    },
    {
      speaker: "publisher",
      to: "editor",
      words: "Eight questions, eight yeses. But we are only rehearsing, so I write “would publish” and stop.",
      record: "enrichment-gate · would-publish",
      ref: SUBMISSION,
      guestAt: "table",
      picture: "publisher",
    },
    {
      speaker: "editor",
      to: "publisher",
      words: "Rehearsal over. From now on, a checked picture may fill an empty place without waiting for me.",
      record: "15 Dec · Magna Carta v0.10 signed",
      ref: { carta: "0.10" },
      guestAt: "table",
      picture: "publisher",
    },
    {
      speaker: "publisher",
      to: "guest",
      words: "Next morning. The same eight questions, this time for real. It is in the atlas.",
      record: "16 Dec 10:51:45 UTC · published",
      ref: SUBMISSION,
      at: "2026-12-16T10:51:45Z",
      guestAt: "table",
      picture: "publisher",
    },
    {
      speaker: "editor",
      to: "publisher",
      words: "Not quite: a browser cannot open that scan. Same picture, same receipt, in a format everyone can see. There.",
      record: "16 Dec 11:15:29 UTC · plate url corrected",
      ref: SUBMISSION,
      at: "2026-12-16T11:15:29Z",
      guestAt: "table",
      picture: "publisher",
    },
    {
      speaker: "guest",
      words: "Stop four has its picture. Not quite a day, from my hands to your screen.",
      record: "22 h 45 min from delivery to sight",
      ref: SUBMISSION,
      guestAt: "world",
      picture: "set",
    },
  ],
};

const WRITING = 6; // a line that writes on the page stays until the ink is down

/** How long a line stays up: a moment to find the balloon, then reading pace. */
export function secondsFor(line: StoryLine): number {
  const read = 1.7 + line.words.split(/\s+/).length * 0.3;
  return line.page?.hand ? Math.max(read, WRITING) : read;
}
