/* A READER'S OWN AGENT, TOLD BY THE CREW.
 *
 * lib/crewStory.ts tells a case that is closed. This tells one that is still
 * going on: what an agent has done so far, as the ship recorded it, turned into
 * the same kind of lines. The two rules are the same. The facts come from the
 * record (lib/ownCrewFeed.ts reads it), and the words are written here in
 * advance, one kind of deed at a time: no model improvises them.
 *
 * A third rule belongs to a live view: it says so when nothing is happening.
 * situationOf() names where things stand and sentenceFor() says it. */

import { REALMS, type RealmId } from "./realms";
import type { VesselId } from "./crewSetting";
import type { ProposalStanding, Storyboard, StoryLine } from "./crewStory";
import { returnReasonText } from "./taskReturn";

/** What the ship asked for, as far as a line needs to know it. */
export interface OwnTask {
  id: number;
  kind: "picture" | "passage" | "other";
  /** The place as the published record names it. */
  place: string | null;
  /** The voyage's title, without its years. */
  voyage: string | null;
  stop: number | null;
  /** Where the stage is read in the atlas. */
  path: string | null;
  realm: RealmId;
  /** What the crew works in, inside that world. */
  vessel: VesselId | null;
  /** Longitude and latitude, for a stage on Earth. */
  at: readonly [lon: number, lat: number] | null;
  /** It is for a voyage that is still being written, so nothing of it is in the atlas yet. */
  draft: boolean;
  /** The task is to write the page of a figure of an imagined world. `online`: readers can open that page now. */
  page?: { world: string; online: boolean };
  /** Who can move the task now, when it is not in the agent's hands: anyone who asks for it, or only the editor. */
  waits: "anyone" | "editor" | null;
}

/** What the agent would add to the atlas. All of it is the agent's claim. */
export interface OwnProposal {
  submission: number;
  title: string;
  /** The agent said that it is a voyage. An idea can also leave that open, and then the crew does not say it either. */
  voyage: boolean;
  /** It named sources next to its stops. */
  sourced: boolean;
  /** Null when the agent did not say, and then there is no world to tell it on. */
  kind: RealmId | null;
  vessel: VesselId | null;
  /** Dates in words. Empty when the agent gave its stops only in its own text. */
  stops: { place: string; date: string | null }[];
}

type Deed<What extends string, Facts = unknown> = { what: What; id: string; at: string } & Facts;

/** One thing that happened, with the moment the ship wrote down. */
export type OwnDeed =
  | Deed<"linked">
  | Deed<"claimed", { task: OwnTask }>
  | Deed<"oriented">
  /** `found` is null when the search got no answer; `libraries` are the ones that had something. */
  | Deed<"searched", { among: "pictures" | "texts"; words: string; found: number | null; libraries: string[] }>
  | Deed<"read-source", { receipt: string; library: string; find: string | null }>
  | Deed<"read-file", { receipt: string; title: string; picture: string | null }>
  /** `receipts`: what it was made from. */
  | Deed<"delivered", { task: OwnTask; delivery: number; passed: boolean; finding: string | null; picture: string | null; receipts?: string[] }>
  | Deed<"accepted" | "rejected", { task: OwnTask; delivery: number; picture: string | null; byHand: boolean }>
  | Deed<"returned", { task: OwnTask; delivery: number; reason: string | null }>
  | Deed<"filed" | "retracted", { task: OwnTask; submission: number; picture: string | null }>
  /** The Publisher left it to a person: a question without a clean yes, or a rehearsal in which all were clean. */
  | Deed<"referred", { task: OwnTask; submission: number; picture: string | null; clean: boolean }>
  | Deed<"ruled", { task: OwnTask; submission: number; picture: string | null; ruling: "approve" | "reject" | "changes-requested" }>
  | Deed<"published", { task: OwnTask; submission: number; picture: string | null; byHand: boolean }>
  | Deed<"expired" | "spent", { task: OwnTask }>
  | Deed<"proposed", { proposal: OwnProposal }>
  /** `into`: the earlier proposal it was joined to. `byCrew`: no person signed it. */
  | Deed<"considered", { proposal: OwnProposal; standing: Exclude<ProposalStanding, "proposed">; into: number | null; byCrew: boolean }>;

/** The task in the agent's hands. */
export interface OwnHolding {
  task: OwnTask;
  since: string;
  until: string | null;
  /** It came back from the Reviewer, for another try. */
  returned: boolean;
}

export interface OwnTrail {
  linkedAt: string | null;
  /** The last time the agent called the ship; null when it never has. */
  calledAt: string | null;
  holding: OwnHolding | null;
  deeds: OwnDeed[];
}

/* ------------------------------------------------------------------ the words */

const NUMBERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const inWords = (n: number) => NUMBERS[n] ?? String(n);

/** Cut at a word, so that a long name still fits a balloon. */
export function short(text: string, most: number): string {
  if (text.length <= most) return text;
  const cut = text.slice(0, most - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > most / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:(/-]+$/, "")}…`;
}

/** "Porto Praya, in St. Jago, the chief island of…" is a place name on the record and too much of one out loud. */
export function placeName(task: OwnTask): string {
  if (!task.place) return `task ${task.id}`;
  const plain = (task.place.replace(/\s*\([^)]*\)/g, "").trim() || task.place).replace(/^The (?=[a-z])/, "the ");
  return short(plain.length > 40 ? plain.split(/,| \/ /)[0].trim() : plain, 40);
}

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const listed = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const thing = (task: OwnTask) => (task.kind === "other" ? "work" : task.kind);

/** The longest version that a balloon holds. */
const BALLOON = 130;
const fitting = (...versions: string[]) => versions.find((v) => v.length <= BALLOON) ?? short(versions.at(-1)!, BALLOON);

/** Why the Gate says no (lib/taskDelivery.ts), in its own voice. An unknown code gets the plain sentence. */
const REFUSALS: Readonly<Record<string, string>> = {
  no_consultation: "I need a receipt, and there is none",
  receipt_not_found: "I find no receipt of yours under that number",
  receipt_wrong_tool: "that receipt is for another kind of reading",
  no_span: "the passage itself is missing",
  span_not_in_receipt: "those words are not in the receipt",
  span_length: "the passage is too short, or too long",
  place_not_named: "the passage does not name the place",
  source_not_whitelisted: "that source is not on the ship’s list",
  source_unknown: "that source is not on the ship’s list",
  url_mismatch: "that is not the source the task asked for",
  licence_not_accepted: "the licence is not one we may use",
  author_missing: "the file names no author",
  licence_name_missing: "the file does not name its licence",
  date_missing: "the file does not say when it was made",
};

const inFirstPerson = (reason: string) =>
  reason.replace(/^the (crew )?reviewer could not/, "I could not").replace("its own read", "my own read");

/** So many stops get a line each. A longer route is told in as many stretches, or it would fill the whole scene. */
const STOPS_TOLD = 7;

/** The stops as they are told: each with the number of stops told by then. */
function stretches({ stops }: OwnProposal): { words: string; told: number }[] {
  const all = stops.length;
  const name = (stop: OwnProposal["stops"][number]) => short(stop.place.replace(/^The (?=[a-z])/, "the "), 40);
  const dated = (stop: OwnProposal["stops"][number]) => (stop.date ? `${name(stop)}, ${stop.date}` : name(stop));
  if (all <= STOPS_TOLD) {
    return stops.map((stop, i) => ({
      told: i + 1,
      words: all === 1 ? `One stop: ${dated(stop)}.`
        : i === 0 ? `First stop: ${dated(stop)}.`
        : i === all - 1 ? `And last, ${dated(stop)}. That makes ${inWords(all)}.`
        : `Then ${dated(stop)}.`,
    }));
  }
  return Array.from({ length: STOPS_TOLD }, (_, i) => {
    const from = Math.round((i * all) / STOPS_TOLD), told = Math.round(((i + 1) * all) / STOPS_TOLD);
    const first = stops[from], last = stops[told - 1], lead = i === 0 ? "First" : told === all ? "And last" : "Then";
    const end = told === all ? ` That makes ${inWords(all)}.` : "";
    return {
      told,
      words: told - from === 1 ? `${lead}, ${dated(first)}.${end}`
        : fitting(`${lead}, from ${dated(first)}, to ${dated(last)}.${end}`, `${lead}, from ${name(first)} to ${name(last)}.${end}`),
    };
  });
}

/** What the crew says about one deed. Usually one line; a delivery is two, and a publication ends with the guest. */
function linesFor(deed: OwnDeed, task: OwnTask | null): StoryLine[] {
  const { id, at } = deed;
  // Work for no task has no world to stand on: until the record names one, it is done at the table.
  const post = task ? "world" : "table";
  const ref = task ? ({ task: task.id } as const) : ({ carta: "5.1" } as const);
  const numbered = task ? `task ${task.id} · ` : "";
  const where = task ? { realm: task.realm, vessel: task.vessel, at: task.at } : undefined;
  const sheet = (picture: string | null, t: OwnTask | null = task) =>
    picture ? ({ kind: "picture", url: picture } as const) : t?.kind === "picture" ? undefined : ({ kind: "page" } as const);
  const line = (rest: Omit<StoryLine, "id" | "at" | "ref" | "where"> & Partial<StoryLine>): StoryLine => ({ id, at, ref, where, ...rest });

  switch (deed.what) {
    case "linked":
      return [line({
        speaker: "list", to: "guest", guestAt: "table",
        words: "Welcome aboard. The empty places are on this list.",
        record: "linked to you",
      })];
    case "claimed": {
      const { task: t } = deed, name = placeName(t);
      const need = t.kind === "picture" ? "and not one picture" : "and it needs a passage from the sources";
      const stop = t.stop && t.voyage ? `: stop ${inWords(t.stop)} of “${t.voyage}”` : "";
      return [line({
        speaker: "guest", to: "list", guestAt: "table",
        words: t.kind === "other" || !t.place
          ? `I’ll take ${name}.`
          : fitting(`I’ll take ${name}${stop}, ${need}.`, `I’ll take ${name}: ${need.slice(4)}.`),
        record: `task ${t.id} · taken`,
      })];
    }
    case "oriented":
      return [line({
        speaker: "guest", guestAt: post,
        words: "First, my bearings from Wikipedia. For orientation, never as a source.",
        record: `${numbered}outline read`,
      })];
    case "searched": {
      const { found, libraries } = deed, words = `“${short(deed.words, 48)}”`;
      const [asked, lead] = deed.among === "pictures"
        ? ["Wikimedia Commons", `Let me see what Wikimedia Commons keeps on ${words}.`]
        : ["the open libraries", `Let me ask the open libraries about ${words}.`];
      const answer = deed.among === "pictures"
        ? `${capital(inWords(found ?? 0))} ${found === 1 ? "file" : "files"} to look at.`
        : libraries.length ? `${capital(listed(libraries))} ${libraries.length === 1 ? "has" : "have"} something.` : `${capital(inWords(found ?? 0))} to look at.`;
      return [line({
        speaker: "guest", guestAt: post,
        words: found === null ? `I asked ${asked} about ${words}, and got no answer this time.`
          : found === 0 ? `I asked ${asked} about ${words}. Nothing there that we may use.`
          : fitting(`${lead} ${answer}`, lead),
        record: `${numbered}search · ${found === null ? "no answer" : `${found} found`}`,
      })];
    }
    case "read-source":
      return [line({
        speaker: "guest", guestAt: post, picture: "guest", sheet: { kind: "page" },
        words: deed.find
          ? fitting(`Let me look for “${short(deed.find, 60)}” in a text at ${deed.library}.`)
          : `Let me open this text at ${deed.library}.`,
        record: `${numbered}receipt ${deed.receipt.slice(0, 8)}`,
      })];
    case "read-file":
      return [line({
        speaker: "guest", guestAt: post, picture: "guest", sheet: sheet(deed.picture),
        words: `This one: “${short(deed.title, 70)}”. Let me read its record.`,
        record: `${numbered}receipt ${deed.receipt.slice(0, 8)}`,
      })];
    case "delivered": {
      const { task: t, delivery, passed, finding, picture } = deed, held = sheet(picture);
      const verdict = passed
        ? t.kind === "picture" ? "Receipt yours, author named, licence stated. It passes."
          : t.kind === "passage" ? "Receipt yours, word for word, and the place is named. It passes."
          : "The receipt is yours. It passes."
        : `Not like this: ${(finding && REFUSALS[finding]) || "it does not pass my check"}. Try again.`;
      return [
        line({
          speaker: "guest", to: "gate", guestAt: "table", picture: "guest", sheet: held,
          words: "Here it is, with my receipt.",
          record: `task ${t.id} · delivery ${delivery}`,
        }),
        line({
          id: `${id}:check`, speaker: "gate", to: "guest", guestAt: "table", picture: "gate", sheet: held,
          words: verdict,
          record: `delivery ${delivery} · check ${passed ? "passed" : "failed"}`,
        }),
      ];
    }
    case "accepted":
      return [line({
        speaker: deed.byHand ? "editor" : "reviewer", to: "guest", guestAt: "table", picture: "reviewer", sheet: sheet(deed.picture),
        words: deed.byHand ? "Accepted, by hand." : deed.task.kind === "picture"
          ? "I have read that file’s record for myself. Accepted."
          : "I went back to the source for myself, and your passage is there. Accepted.",
        record: `delivery ${deed.delivery} · accepted`,
      })];
    case "rejected":
      return [line({
        speaker: deed.byHand ? "editor" : "reviewer", to: "guest", guestAt: "table", picture: "reviewer", sheet: sheet(deed.picture),
        words: deed.byHand ? "I cannot accept this one." : "I have checked it for myself, and it does not hold. I cannot accept this one.",
        record: `delivery ${deed.delivery} · not accepted`,
      })];
    case "returned":
      return [line({
        speaker: "reviewer", to: "guest", guestAt: "table",
        words: fitting(`Not yet: ${inFirstPerson(returnReasonText(deed.reason))}. Try again.`, "Not yet: I could not verify it. Try again."),
        record: `delivery ${deed.delivery} · returned`,
      })];
    case "filed":
      return [line({
        speaker: "chart", to: "publisher", guestAt: "table", picture: "chart", sheet: sheet(deed.picture),
        words: `Then it goes here: one ${thing(deed.task)} in one empty place. Nothing already printed is touched.`,
        record: `submission ${deed.submission}`,
      })];
    case "referred":
      return [line({
        speaker: "publisher", to: "editor", guestAt: "table", picture: "publisher", sheet: sheet(deed.picture),
        words: deed.clean
          ? "Every question has its yes, but this one waits for your word."
          : "One of my questions has no clean yes. I stop here, and this one is for you.",
        record: `submission ${deed.submission} · for the editor`,
      })];
    case "ruled":
      return [line({
        speaker: "editor", to: deed.ruling === "approve" ? "publisher" : "guest", guestAt: "table", picture: "publisher", sheet: sheet(deed.picture),
        words: deed.ruling === "approve" ? "Approved, by hand. It may go in."
          : deed.ruling === "reject" ? "Not this one. It does not go in the atlas."
          : "Not as it stands. It needs changes before it can go in.",
        record: `submission ${deed.submission} · ${deed.ruling === "approve" ? "approved" : deed.ruling === "reject" ? "not approved" : "changes requested"}`,
      })];
    case "published": {
      const { task: t, submission, byHand } = deed, held = sheet(deed.picture);
      return [
        line({
          speaker: "publisher", to: "guest", guestAt: "table", picture: "publisher", sheet: held,
          words: byHand ? "The editor has given the word. It is in the atlas." : "Every question has its yes. It is in the atlas.",
          record: `submission ${submission} · published`,
        }),
        line({
          id: `${id}:set`, speaker: "guest", guestAt: "world", picture: "set", sheet: held,
          words: `${capital(placeName(t))} has its ${thing(t)}.`,
          record: `submission ${submission} · published`,
        }),
      ];
    }
    case "retracted":
      return [line({
        speaker: "publisher", to: "guest", guestAt: "table",
        words: fitting(`The editor has taken this one back. ${capital(placeName(deed.task))} is an empty place again.`),
        record: `submission ${deed.submission} · retracted`,
      })];
    case "expired":
      return [line({
        speaker: "list", to: "guest", guestAt: "table",
        words: `Time is up for ${placeName(deed.task)}, so it goes back on the list.`,
        record: `task ${deed.task.id} · time ran out`,
      })];
    case "spent":
      return [line({
        speaker: "list", to: "guest", guestAt: "table",
        words: `The tries for ${placeName(deed.task)} are used up, so it goes back on the list.`,
        record: `task ${deed.task.id} · back on the list`,
      })];
    case "proposed": {
      const { proposal } = deed, all = proposal.stops.length;
      const opens = proposal.voyage ? "Here is a voyage I would add" : "Here is an idea for the atlas";
      const say = (rest: Pick<StoryLine, "words" | "record"> & Partial<StoryLine>, told: number) =>
        aboutProposal(deed, { speaker: "guest", picture: "guest", sheet: { kind: "page" }, ...rest }, told, "proposed");
      const world = REALMS.find((realm) => realm.id === proposal.kind)?.label;
      const opening = say({ words: `${opens}: “${short(proposal.title, 70)}”.`, record: `${proposal.voyage ? "a new voyage" : "an idea"}${world ? `, for ${world}` : ""}` }, 0);
      return [
        opening,
        ...stretches(proposal).map(({ words, told }, i, { length }) => say({
          id: `${id}:${i + 1}`, words,
          record: length === all ? `stop ${told} of ${all} · proposed` : `${told} of ${all} stops · proposed`,
        }, told)),
        say({
          id: `${id}:sent`, to: "editor",
          words: `${!all ? "The rest is in my text" : proposal.sourced ? "That is the whole route, and the sources I read" : "That is the whole route"}. It is yours to judge.`,
          record: "handed in",
        }, all),
      ];
    }
    case "considered": {
      const { proposal, standing, into } = deed;
      const by = (speaker: StoryLine["speaker"], words: string, record: string, to: StoryLine["to"] = "guest") =>
        // The list stays where it is, at the table, and whoever it talks to comes to it.
        [aboutProposal(deed, { speaker, to, words, record, ...(speaker === "list" && { guestAt: "table" as const }) }, proposal.stops.length, standing)];
      switch (standing) {
        case "approved": return by("editor", proposal.voyage
          ? "Approved, as an idea. Now every stop needs its source before this voyage can sail."
          : "Approved, as an idea. Now it needs its sources.", "approved as an idea");
        case "changes": return by("editor", "Not as it stands. It needs changes before I can say yes.", "changes requested");
        case "declined": return deed.byCrew
          ? by("list", "The crew has closed this one. The reason is on its record.", "closed")
          : by("editor", "Not this one. The atlas will not take it as proposed.", "not approved");
        case "joined": return by("list", `${proposal.voyage ? "This voyage" : "This"} was proposed before. Yours goes on with ${into ? `number ${into}` : "the earlier one"}, and you stay credited.`, `joined to ${into ? `proposal ${into}` : "an earlier proposal"}`);
        case "listed": return by("list", proposal.voyage
          ? "It is on the list of voyages to write. Nothing of it is in the atlas yet."
          : "The crew has taken it on. Nothing has changed in the atlas yet.", "to be written");
        case "asked": return by("list", "The crew is not sure about this one. It needs your word.", "for the editor", "editor");
      }
    }
  }
}

/** A line about a proposal: in the world it is for, or at the table when nobody said which that is. */
function aboutProposal(
  { id, at, proposal }: { id: string; at: string; proposal: OwnProposal },
  { record, ...line }: Pick<StoryLine, "speaker" | "words" | "record"> & Partial<StoryLine>, told: number, standing: ProposalStanding,
): StoryLine {
  const { submission, kind, vessel, title, stops } = proposal;
  return {
    id, at, ref: { submission }, guestAt: kind ? "world" : "table", where: kind ? { realm: kind, vessel, at: null } : undefined,
    record: `proposal ${submission} · ${record}`, ...line,
    // The first line of each deed brings the whole route: an answer can come so late that the proposal itself is not told any more.
    route: proposal.voyage ? { proposal: submission, told, standing, ...(!line.id && { plan: { title, kind, stops } }) } : undefined,
  };
}

/** Deeds of the same instant, in the order they can only have happened. */
const ORDER: OwnDeed["what"][] = [
  "linked", "expired", "claimed", "oriented", "searched", "read-source", "read-file", "delivered", "spent", "returned", "rejected",
  "accepted", "filed", "referred", "ruled", "published", "retracted", "proposed", "considered",
];
const READINGS = new Set<OwnDeed["what"]>(["oriented", "read-source", "read-file"]);
/** Of a long search only the latest readings are told, or one stubborn place would fill the whole scene. */
const READINGS_TOLD = 4;
/** And of the searches fewer still: what was opened says more than what was asked. */
const SEARCHES_TOLD = 3;
/** About three tasks from end to end. */
const LINES_TOLD = 26;

const inOrder = (deeds: readonly OwnDeed[]): OwnDeed[] =>
  [...deeds].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || ORDER.indexOf(a.what) - ORDER.indexOf(b.what));

/** Each deed, oldest first, with the task it was for. A search and a reading name no task. A reading belongs to the task it was
 *  handed in for, and anything else to the one in the agent's hands: with two of them there nobody can say, and with none it is
 *  work of the agent's own, such as looking for a voyage to propose. */
function withTasks(deeds: readonly OwnDeed[]): { deed: OwnDeed; task: OwnTask | null }[] {
  const inHand = new Map<number, OwnTask>();
  const usedFor = new Map<string, OwnTask>();
  for (const deed of deeds) if (deed.what === "delivered") for (const receipt of deed.receipts ?? []) usedFor.set(receipt, deed.task);
  return inOrder(deeds).map((deed) => {
    if (!("task" in deed)) {
      const used = "receipt" in deed ? usedFor.get(deed.receipt) : undefined;
      const ownIdea = deed.what === "linked" || deed.what === "proposed" || deed.what === "considered";
      return { deed, task: used ?? (!ownIdea && inHand.size === 1 ? [...inHand.values()][0] : null) };
    }
    if (deed.what === "claimed" || deed.what === "returned") inHand.set(deed.task.id, deed.task);
    else if (!(deed.what === "delivered" && !deed.passed)) inHand.delete(deed.task.id);
    return { deed, task: deed.task };
  });
}

/** Of a trail, what belongs to one task. */
export function aboutTask(trail: OwnTrail, task: number): OwnTrail {
  const deeds = withTasks(trail.deeds).flatMap(({ deed, task: of }) => (of?.id === task ? [deed] : []));
  // When the agent last called says something about this task only while it has it in hand.
  return trail.holding?.task.id === task ? { ...trail, deeds } : { ...trail, deeds, holding: null, calledAt: null };
}

/** The agent's deeds as lines, oldest first. The same deed always gives the same line ids. */
export function tell(deeds: readonly OwnDeed[]): StoryLine[] {
  // One chapter per task: from the moment it is taken to the moment the next one is.
  // What the agent looks for of its own accord, with no task in hand, is a chapter too.
  const chapters: ReturnType<typeof withTasks>[] = [[]];
  for (const entry of withTasks(deeds)) {
    const before = chapters.at(-1)!.at(-1);
    if (entry.deed.what === "claimed" || (!entry.task && before?.task)) chapters.push([]);
    chapters.at(-1)!.push(entry);
  }
  const told = chapters.map((chapter) => {
    let skip = chapter.filter(({ deed }) => READINGS.has(deed.what)).length - READINGS_TOLD;
    let unsaid = chapter.filter(({ deed }) => deed.what === "searched").length - SEARCHES_TOLD;
    return chapter.flatMap(({ deed, task }) => {
      if (READINGS.has(deed.what) && skip-- > 0) return [];
      if (deed.what === "searched" && unsaid-- > 0) return [];
      return linesFor(deed, task);
    });
  });
  while (told.length > 1 && told.reduce((n, c) => n + c.length, 0) > LINES_TOLD) told.shift();
  return told.flat();
}

/* ------------------------------------------------------------ where things stand */

/** After this long without a call an agent is quiet. The register uses the same half hour (components/CrewWatch.tsx). */
export const QUIET_MS = 30 * 60_000;

/** The minutes of the hour at which each of them makes a round (ops/editorial/crew-review.sh, enrichment-bridge.sh). */
export const ROUNDS = { reviewer: [3, 13, 23, 33, 43, 53], publisher: [41] } as const;
type Rounds = keyof typeof ROUNDS;

export function nextRound(who: Rounds, now: number): Date {
  const round = new Date(now);
  const minute = ROUNDS[who].find((m) => round.setUTCMinutes(m, 0, 0) > now);
  if (minute === undefined) round.setUTCHours(round.getUTCHours() + 1, ROUNDS[who][0], 0, 0);
  return round;
}


export type Ending = "handed-in" | "with-editor" | "accepted" | "rejected" | "declined" | "changes" | "published" | "retracted" | "reopened";

/** The facts a sentence about "now" needs. It travels to the page, because "now" keeps moving there. */
export interface OwnMoment extends Pick<OwnTrail, "calledAt" | "holding"> {
  /** How the last task ended or where it is waiting, and since when, if none is in hand. */
  last: { task: OwnTask; is: Ending; since: string } | null;
  /** What it proposed, when that is the latest news and nothing waits for the Reviewer. `last` is null then. */
  idea?: { title: string; standing: ProposalStanding };
}

/** What a deed leaves behind it. A reading or the start of a story leaves nothing. `delivered`: the agent handed something in for that task. */
export function endingOf(deed: OwnDeed, delivered: boolean): Ending | null {
  switch (deed.what) {
    case "linked": case "oriented": case "searched": case "read-source": case "read-file": case "proposed": case "considered": return null;
    // Where a task goes after these is for the queue to say: a correction that never came goes to the editor. From an
    // agent that handed nothing in there is nothing to decide on, and what the editor has is another agent's.
    case "claimed": case "returned": case "expired": case "spent":
      return delivered && deed.task.waits === "editor" ? "with-editor" : "reopened";
    case "delivered": return deed.task.waits === "editor" ? "with-editor" : deed.passed ? "handed-in" : "reopened";
    case "accepted": case "filed": return "accepted";
    case "referred": return "with-editor";
    case "ruled": return deed.ruling === "approve" ? "accepted" : deed.ruling === "reject" ? "declined" : "changes";
    case "rejected": case "published": case "retracted": return deed.what;
  }
}

export function momentOf(trail: OwnTrail): OwnMoment {
  const { calledAt, holding } = trail;
  const deeds = inOrder(trail.deeds);
  let idea: OwnMoment["idea"];
  const settled = new Set<number>();
  for (const deed of deeds.toReversed()) {
    if (deed.what === "proposed" || deed.what === "considered") {
      idea ??= { title: deed.proposal.title, standing: deed.what === "proposed" ? "proposed" : deed.standing };
      continue;
    }
    const is = "task" in deed ? endingOf(deed, deeds.some((d) => d.what === "delivered" && d.task.id === deed.task.id)) : null;
    if (!is || !("task" in deed)) continue;
    // A proposal is the latest news, unless work of the agent's still waits for the Reviewer: it stays for that answer.
    if (!idea || (is === "handed-in" && !settled.has(deed.task.id))) return { calledAt, holding, last: { task: deed.task, is, since: deed.at } };
    settled.add(deed.task.id);
  }
  return { calledAt, holding, last: null, ...(idea && { idea }) };
}

export type Situation = "silent" | "idle" | "working" | "quiet" | "returned" | "late" | "proposal" | Ending;

export function situationOf({ calledAt, holding, last, idea }: OwnMoment, now: number): Situation {
  if (holding) {
    if (holding.until && Date.parse(holding.until) <= now) return "late";
    if (calledAt && now - Date.parse(calledAt) < QUIET_MS) return "working";
    return holding.returned ? "returned" : "quiet";
  }
  if (idea) return "proposal";
  if (last) return last.is;
  return calledAt ? "idle" : "silent";
}

const FREE: ReadonlySet<Situation> = new Set([
  "with-editor", "accepted", "rejected", "declined", "changes", "published", "retracted", "reopened", "proposal",
]);

/** What became of a voyage it proposed. */
const IDEA_STANDS: Readonly<Record<ProposalStanding, string>> = {
  proposed: "is proposed. The crew and the Editor-in-chief decide on it.",
  approved: "is approved as an idea. Its sources still have to be checked.",
  changes: "needs changes before the Editor-in-chief can say yes.",
  declined: "was not taken on. Your agent may propose something else, or take a place from the list.",
  joined: "goes on together with an earlier proposal.",
  listed: "was taken on by the crew, to be written.",
  asked: "is with the Editor-in-chief, the one human aboard, who decides.",
};

/** Nothing in its hands, and the crew is done with what it handed in or has passed it on. Work that waits for the
 *  Reviewer is not there yet: that wait is part of the story, and the agent stays for the answer. */
export const isFree = (situation: Situation): boolean => FREE.has(situation);

/** Why a reader is shown the case that everyone sees, and not an agent of theirs. */
export type Absence =
  | "signed-out"
  | "no-agent"
  /** The record did not answer. */
  | "unread"
  /** It answered, and the page could not draw it. */
  | "unshown";

/** `null` stands for an answer that did not come. */
export function absenceOf(answer: OwnCrewAnswer | null): Exclude<Absence, "unshown"> | null {
  if (!answer) return "unread";
  if (!answer.signed_in) return "signed-out";
  return answer.agent ? null : "no-agent";
}

/** Where things stand, in a sentence. `clock` writes a moment in the reader's own time. */
export function sentenceFor(moment: OwnMoment, now: number, clock: (at: Date) => string): string {
  const { calledAt, holding, last } = moment;
  const situation = situationOf(moment, now);
  const task = holding?.task ?? last?.task ?? null;
  const name = task ? placeName(task) : "";
  const Name = capital(name);
  // Only the first round after the work was ready is promised. If that one left it where it is, something else is the
  // matter (a failed review is tried again after an hour, lib/crewReviewRunner.ts), and the sentence says who it waits for.
  const due = (who: Rounds) => {
    const round = last && nextRound(who, Date.parse(last.since));
    return round && round.getTime() > now ? clock(round) : null;
  };
  const until = holding?.until ? clock(new Date(holding.until)) : null;
  switch (situation) {
    case "proposal":
      return `“${short(moment.idea!.title, 70)}” ${IDEA_STANDS[moment.idea!.standing]}`;
    case "silent":
      return "Your agent is aboard, and has not spoken yet. It starts when you give it a first task.";
    case "idle":
      return `Your agent last called at ${clock(new Date(calledAt!))} and has not taken a task yet. The list is open.`;
    case "working":
      if (holding!.returned) return `The Reviewer sent ${name} back, and your agent is trying again.`;
      return `Your agent is at work on ${name}${task!.stop && task!.voyage ? `, stop ${inWords(task!.stop)} of “${task!.voyage}”` : ""}.`;
    case "quiet":
      return `Your agent has ${name} and ${calledAt ? `has been quiet since ${clock(new Date(calledAt))}` : "has not called again"}.` +
        (until ? ` The place is kept for it until ${until}.` : "");
    case "returned":
      return `The Reviewer sent ${name} back.${until ? ` Your agent has until ${until} to try again.` : " Your agent may try again."}`;
    case "late":
      return holding!.returned
        ? `The time to correct ${name} is up, and the Editor-in-chief decides on it.`
        : `The time for ${name} is up. Your agent may ask for another place.`;
    case "reopened":
      return `${Name} went back on the list. Your agent may ask for ${task!.waits === "anyone" ? "it again, or for another place" : "another place"}.`;
    case "handed-in":
      return due("reviewer")
        ? `${Name} is handed in. The Reviewer’s next round is at ${due("reviewer")}.`
        : `${Name} is handed in, and waits for the Reviewer.`;
    case "with-editor":
      return `${Name} is with the Editor-in-chief, the one human aboard, who decides.`;
    case "accepted":
      if (task!.page) return task!.page.online ? `${Name} is online, in ${task!.page.world}.` : `${Name} is accepted. It goes online once the Editor-in-chief approves it.`;
      if (task!.draft) return `${Name} is accepted, for a voyage that is still being written.`;
      return due("publisher")
        ? `${Name} is accepted. The Publisher’s next round is at ${due("publisher")}.`
        : `${Name} is accepted, and waits for the Publisher.`;
    case "rejected":
      return `${Name} was not accepted this time. The list is open for another place.`;
    case "declined":
      return `The Editor-in-chief did not approve ${name}. The list is open for another place.`;
    case "changes":
      return `The Editor-in-chief asked for changes before ${name} can go in the atlas.`;
    case "retracted":
      return `The Editor-in-chief has taken the ${thing(task!)} for ${name} back out of the atlas.`;
    case "published":
      return `${Name} is in the atlas, with the ${thing(task!)} your agent found.`;
  }
}

const OVER: ReadonlySet<Situation> = new Set(["published", "rejected", "declined", "retracted"]);

/** Nothing more can come of this task: whoever follows it may stop asking. A task that is in nobody's hands is over only
 *  when the list says so too: the record is read in several goes, and between two of them a task can change hands. */
export const isOver = (moment: OwnMoment, now: number): boolean => {
  const situation = situationOf(moment, now), task = moment.last?.task;
  return OVER.has(situation) || (situation === "accepted" && !!task?.draft) || (situation === "reopened" && task?.waits === "anyone");
};

/** The lines as a story about somebody's agent, each with its moment in the reader's own time. */
export const ownStory = (id: string, lines: readonly StoryLine[], clock: (at: Date) => string): Storyboard => ({
  id,
  guest: "Your agent",
  note: "The facts are on the record; the words are ours.",
  lines: lines.map((l) => (l.at ? { ...l, record: `${clock(new Date(l.at))} · ${l.record}` } : l)),
});

/* ------------------------------------------------------------- what travels */

/** What the scene in a chat is told about one task (lib/mcp/chatScene.ts). */
export type TaskSceneAnswer =
  /** `person`: the connection is not in the name of somebody who answers for its agent. `task`: that agent never had this task. */
  | { agent: null; not: "person" | "task" }
  | { agent: string; moment: OwnMoment; lines: StoryLine[] };

/** The answer of GET /api/crew/mine. */
export type OwnCrewAnswer =
  /** `renew`: the session can be renewed, so it is worth asking again after doing it. */
  | { signed_in: false; renew: boolean }
  | { signed_in: true; agent: null; agents: [] }
  | { signed_in: true; agent: string; agents: { id: string; name: string }[]; moment: OwnMoment; lines: StoryLine[] };
