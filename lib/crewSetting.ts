/* WHERE A LINE IS ACTED OUT.
 *
 * The orrery is the whole newsroom, and one world of it holds a vessel with the
 * crew aboard. A story starts at the table, where the list is; the work is done
 * aboard; and what comes of it hangs outside, over the place it belongs to.
 *
 * The vessels are the crew's own. None of them is the one a voyage sailed in,
 * and the page says so (components/orrery/CrewOrrery.tsx). */

import type { CastId, StoryLine } from "./crewStory";
import { modeOf, realmOf, type RealmId } from "./realms";

export type VesselId = "ship" | "rocket" | "wheel";

/** Any other realm is told round the table until it has a vessel of its own. */
const VESSEL_OF: Partial<Record<RealmId, VesselId>> = { earth: "ship", surface: "rocket", space: "wheel" };

/** What the crew works in while the story is about this voyage. A ship is for voyages by sea: nobody sails to Lhasa. */
export function vesselFor(voyage: { kind?: string | null; mode?: string | null }): VesselId | null {
  const realm = realmOf(voyage).id;
  if (realm === "earth" && modeOf(voyage) !== "sea") return null;
  return VESSEL_OF[realm] ?? null;
}

/** The same for a voyage that is only proposed. How they travelled on Earth may not have been said, and then no ship is assumed. */
export function vesselForProposal({ kind, travel }: { kind: RealmId | null; travel?: string | null }): VesselId | null {
  return !kind || (kind === "earth" && travel !== "sea") ? null : vesselFor({ kind, mode: travel });
}

export const VESSEL_NAME: Record<VesselId, string> = { ship: "ship", rocket: "rocket", wheel: "space station" };

export type Setting = "table" | "world" | "aboard";

export function settingOf(line: StoryLine, vessel: VesselId | null): Setting {
  const withList = line.speaker === "list" || line.to === "list";
  return !vessel || withList || line.picture === "set" ? line.guestAt : "aboard";
}

/** The vessel a line is said in, or null when it is said outside. `own`: the story's, for a line that names no place of its own. */
export function vesselOf(line: StoryLine, own: VesselId | null): VesselId | null {
  const vessel = line.where ? (line.where.vessel ?? null) : own;
  return settingOf(line, vessel) === "aboard" ? vessel : null;
}

/** Whose room the guest is in while a line is said aboard: it goes to whoever it has to do with, and waits there while
 *  the others talk. Alone, it is at its own work. */
export function hostOf(lines: readonly StoryLine[], at: number, own: VesselId | null): CastId {
  for (let i = at; i >= 0 && vesselOf(lines[i], own) === vesselOf(lines[at], own); i--) {
    const { speaker, to } = lines[i];
    if (speaker === "guest") return to ?? "guest";
    if (to === "guest") return speaker;
  }
  return "guest";
}

/** Said under the scene, whatever else it says: a reader could take the ship for Bougainville's. */
export function vesselNote(lines: readonly StoryLine[], own: VesselId | null): string {
  const seen = new Set(lines.map((line) => vesselOf(line, own)).filter((v) => v !== null));
  if (!seen.size) return "";
  if (seen.size > 1) return "The vessels are the crew’s own, not the ones in the voyages.";
  return `The ${VESSEL_NAME[[...seen][0]]} is the crew’s own, not one from the voyage.`;
}
