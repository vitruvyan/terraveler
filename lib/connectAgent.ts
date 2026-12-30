/* HOW FAR A READER IS IN CONNECTING AN AGENT.
 *
 * The page cannot see what happens in the other program. It sees two things:
 * that the reader copied the address, and, once they have signed in, which
 * agents the ship knows as theirs (GET /api/crew/mine). From those two it says
 * how far they are, and no further: nothing here is guessed from the clock. */

import { MCP_URL } from "./agentHosts";
import { sentenceFor, situationOf, type OwnCrewAnswer, type OwnMoment } from "./ownCrew";

/** The reader has copied the address, to connect an agent. */
export interface Copied {
  at: number;
  /** The agents they already had, or null when the page did not know them: signed out, or no answer yet. */
  known: readonly string[] | null;
  /** The one among them that was already calling: its next call says nothing of a new arrival. */
  active: string | null;
}

export interface AboardAgent {
  id: string;
  name: string;
  /** Where things stand for it, when the ship's answer was about this one. */
  moment: OwnMoment | null;
}

/** The two clocks may differ, and a sign of life this much before the copy still counts as after it. */
const SLACK_MS = 60_000;

/** An agent that has called within this time is taken to be at work somewhere. */
const ACTIVE_MS = 10 * 60_000;

/** What the page knows at the moment the reader copies the address. */
export function copiedAt(at: number, answer: OwnCrewAnswer | null): Copied {
  if (!answer?.signed_in) return { at, known: null, active: null };
  const { agent, agents } = answer;
  const called = answer.agent && answer.moment.calledAt ? Date.parse(answer.moment.calledAt) : null;
  return { at, known: agents.map((a) => a.id), active: called !== null && at - called < ACTIVE_MS ? agent : null };
}

/** The agent this page is about: the one the reader is connecting, once it has arrived, or else the one they already have. */
export function aboardOf(answer: OwnCrewAnswer | null, copied: Copied | null): AboardAgent | null {
  if (!answer?.signed_in || !answer.agent) return null;
  const { agent, agents, moment } = answer;
  const the = (id: string): AboardAgent => ({ id, name: agents.find((a) => a.id === id)?.name ?? "Your agent", moment: id === agent ? moment : null });
  if (!copied) return the(agent);
  const { at, known, active } = copied;
  const added = known && agents.find((a) => !known.includes(a.id));
  if (added) return the(added.id);
  // A program connected again as an agent they already had: it calls the ship as soon as it is let in.
  if (agent === active) return null;
  // Without a list to compare with, an agent that has never called is the one that has just come.
  const called = moment.calledAt ? Date.parse(moment.calledAt) : null;
  return (called === null ? !known : called >= at - SLACK_MS) ? the(agent) : null;
}

const ASK_SOON_MS = 5_000; // after the address is copied, while the reader is in the other program
const ASK_LATER_MS = 20_000; // for a reader whose agent is aboard, where things stand moves on; and after a question nobody answered
const SOON_FOR_MS = 10 * 60_000;

/**
 * What to ask the ship next, and in how long: null is not at all, until the reader comes back to the page.
 * `asked` is the agent the last question was about. The ship answers about the last one to call when
 * asked about none, or about one that is no longer the reader's: that one is let go here, never asked for again.
 */
export function nextAsk(heard: OwnCrewAnswer | null, copied: Copied | null, asked: string | null, now: number): { about: string | null; wait: number | null } {
  const soon = copied !== null && now - copied.at < SOON_FOR_MS;
  if (!heard) return { about: asked, wait: soon ? ASK_SOON_MS : ASK_LATER_MS };
  if (!heard.signed_in) return { about: asked, wait: soon ? ASK_SOON_MS : null };
  const pinned = (copied && aboardOf(heard, copied)?.id) ?? asked;
  const about = heard.agents.some((a) => a.id === pinned) ? pinned : null;
  // Someone new: at once, but once. An answer about another agent is never a reason to put the same question again.
  if (about && about !== asked && about !== heard.agent) return { about, wait: 0 };
  return { about, wait: soon ? ASK_SOON_MS : heard.agent ? ASK_LATER_MS : null };
}

/** 0 ashore, 1 the address is copied, 2 aboard and waiting for its first task, 3 it has had one. */
export type Stage = 0 | 1 | 2 | 3;

export function stageOf(aboard: AboardAgent | null, copied: Copied | null, now: number): Stage {
  if (!aboard) return copied ? 1 : 0;
  const situation = aboard.moment ? situationOf(aboard.moment, now) : "silent";
  return situation === "silent" || situation === "idle" ? 2 : 3;
}

/** Where things stand, in a sentence. `code` is what the reader copied. */
export function progressOf(aboard: AboardAgent | null, copied: Copied | null, code: string, now: number, clock: (at: Date) => string): string {
  switch (stageOf(aboard, copied, now)) {
    case 0: return "Your agent is still ashore. This page will notice when it comes aboard.";
    case 1: return code === MCP_URL
      ? "Address copied. Paste it, and a Terraveler page will open."
      : "Command copied. Run it and sign in: a Terraveler page will open.";
    case 2: return `${aboard!.name} is aboard, waiting for its first task.`;
    case 3: return sentenceFor(aboard!.moment!, now, clock);
  }
}
