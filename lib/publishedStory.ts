import { RIO_STORY, type CrewStory } from "./crewStory";
import { getVoyageLocalWaypoints } from "./data";
import type { MediaItem, Waypoint } from "./types";

/* A story ends when its picture does. The Editor-in-chief may take a published
 * picture back, so everything that leads to the story asks here first: the page
 * itself, the invitation, the guide and the sitemap close together. */

export const RIO_PATH = "/how-it-works/a-picture-for-rio";

/** The stage a story is about and the picture that hangs there, or null once it has been taken down. */
export function hangingIn(story: CrewStory): { stage: Waypoint; plate: MediaItem } | null {
  const stage = ((getVoyageLocalWaypoints(story.voyage) ?? []) as Waypoint[]).find((s) => s.seq === story.stage);
  const plate = ((stage?.media ?? []) as (MediaItem & { receipt_id?: string })[]).find((m) => m.receipt_id === story.receipt);
  return stage && plate ? { stage, plate } : null;
}

/** Where to read the story of the picture for Rio, while it can be told. */
export const rioStoryPath = (): string | undefined => (hangingIn(RIO_STORY) ? RIO_PATH : undefined);
