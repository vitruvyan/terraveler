import type { IconName } from "@/components/Icon";
import { modeOf, realmOf } from "./realms";

/* THE INSTRUMENTS' WORDS, BY WHAT KIND OF JOURNEY THIS IS.
 *
 * Every Earth voyage was told in a ship's words: a Ship's Log, landfalls, days
 * at sea, "Off Plymouth". True of Drake; false of Xuanzang crossing the
 * Pamirs, of Lewis and Clark on the Missouri, of Mungo Park on foot. The
 * orrery already had words of its own (Mission Log, Telemetry, flybys), so the
 * mechanism existed by halves. This is the other half: one arrangement of
 * instruments, and a lexicon the voyage supplies to it.
 *
 * A realm decides which instruments exist at all; within Earth, the travel
 * mode (lib/realms.ts) decides what they are called. Add a realm and give it
 * a lexicon here; nothing in the rail spells a word. */

export type ToolId = "log" | "chart" | "carto" | "plates" | "ask";

export interface ToolWords {
  label: string;
  /** One line under the label where there is room, and the accessible
   *  description: what this instrument shows. */
  hint: string;
  icon: IconName;
}

export interface Lexicon {
  tools: Record<ToolId, ToolWords>;
  /** What a stop is called: "Landfall 12", "Stage 12", "Flyby 3". */
  stop: string;
  /** "Off Plymouth" at sea, "At Samarkand" on land. */
  near: string;
  days: string;
  travelled: string;
  stopsMade: string;
  /** The log's button that resumes the voyage: "Sail on", "Travel on". */
  onward: string;
}

const ASK: ToolWords = {
  label: "Ask Pigafetta",
  hint: "Questions answered from this voyage's sources, cited",
  icon: "mariner",
};

const SEA: Lexicon = {
  tools: {
    log: { label: "Ship's Log", hint: "The journal at each landfall", icon: "anchor" },
    chart: { label: "Navigation chart", hint: "Position, distance, days at sea", icon: "map" },
    carto: { label: "Cartographer", hint: "The map layers and their sources", icon: "compass" },
    plates: { label: "Plates", hint: "Period images from the log", icon: "plates" },
    ask: ASK,
  },
  stop: "Landfall",
  near: "Off",
  days: "Days at sea",
  travelled: "Sailed so far",
  stopsMade: "Ports made",
  onward: "Sail on",
};

const LAND: Lexicon = {
  tools: {
    log: { label: "Travel journal", hint: "The account at each stage", icon: "scroll" },
    chart: { label: "Route chart", hint: "Position, distance, days on the road", icon: "map" },
    carto: { label: "Cartographer", hint: "The map layers and their sources", icon: "compass" },
    plates: { label: "Plates", hint: "Period images from the account", icon: "plates" },
    ask: ASK,
  },
  stop: "Stage",
  near: "At",
  days: "Days on the road",
  travelled: "Travelled so far",
  stopsMade: "Stages made",
  onward: "Travel on",
};

const WORLDS: Lexicon = {
  tools: {
    log: { label: "Surface log", hint: "The record at each station", icon: "bootprint" },
    chart: { label: "Traverse chart", hint: "Position, distance, time on the surface", icon: "map" },
    carto: { label: "Cartographer", hint: "The basemap and its sources", icon: "compass" },
    plates: { label: "Imagery", hint: "Pictures from the surface", icon: "plates" },
    ask: ASK,
  },
  stop: "Station",
  near: "At",
  days: "Days on the surface",
  travelled: "Travelled so far",
  stopsMade: "Stations made",
  onward: "Move on",
};

const SPACE: Lexicon = {
  tools: {
    log: { label: "Mission Log", hint: "The record at each flyby", icon: "antenna" },
    chart: { label: "Telemetry", hint: "The probe's instruments", icon: "chart" },
    carto: { label: "Orrery", hint: "Orbit rings, labels and scale", icon: "orrery" },
    plates: { label: "Imagery", hint: "Pictures from the flybys", icon: "plates" },
    ask: ASK,
  },
  stop: "Flyby",
  near: "Near",
  days: "Days in flight",
  travelled: "Flown so far",
  stopsMade: "Flybys made",
  onward: "Fly on",
};

export function lexiconFor(v: { kind?: string | null; mode?: string | null }): Lexicon {
  const realm = realmOf(v).id;
  if (realm === "space") return SPACE;
  if (realm === "surface") return WORLDS;
  return modeOf(v) === "sea" ? SEA : LAND;
}

/** The instruments a voyage offers, in rail order. An instrument with nothing
 *  to show is not offered — Plates on a voyage with no plates used to open on
 *  "No plates recorded", which is a door into an empty room. */
export function toolsFor(lexicon: Lexicon, has: { plates: boolean }): { id: ToolId; words: ToolWords }[] {
  const order: ToolId[] = ["log", "chart", "carto", "plates", "ask"];
  return order
    .filter((id) => id !== "plates" || has.plates)
    .map((id) => ({ id, words: lexicon.tools[id] }));
}
