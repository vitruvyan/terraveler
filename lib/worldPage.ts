/** What the page of a painted world shows: the map the Editor-in-chief accepted from the worlds repository, or the one built into the site. */
import { missingStops, stopViews, type MapDelivery } from "@/lib/mapDeliveries";
import { completed, heldStops, unshowable, type PaintedMap, type World } from "@/lib/paintedMap";
import { WORLD_FILES } from "@/lib/worldFiles";
import { worldsLinked } from "@/lib/worldLink";
import { readLiveWorld } from "@/lib/worldSync";

type Read = (method: string, path: string) => Promise<any>;

/** Why the page cannot be drawn from a delivered map. The site's own files set some stops in motion, and those must be there. */
export function worldFaults(d: Pick<MapDelivery, "world" | "manifest">): string[] {
  const ours = WORLD_FILES[d.world];
  if (!ours) return [`The site has no page for ${d.world} yet.`];
  if (d.manifest.layout !== "scroll") return ["The page shows a scroll, and this map is a single sheet."];
  return unshowable(d.manifest as unknown as PaintedMap, ours.staging);
}

/** The stops a delivery changes where the site adds its own lettering or movement. */
export function heldNames(d: Pick<MapDelivery, "world" | "manifest" | "files">, before: Pick<MapDelivery, "manifest" | "files"> | null): string[] {
  const ours = WORLD_FILES[d.world];
  if (!ours || !before) return [];
  const held = new Set(heldStops(ours.staging));
  return [...stopViews(d, before).filter((s) => s.change && held.has(s.id)).map((s) => s.name), ...missingStops(d, { manifest: { ...before.manifest, stops: before.manifest.stops.filter((s) => held.has(s.id)) } })];
}

/**
 * Read when the page is made again: on a publication, or after a while. If the records do not answer, this throws and
 * the page already made stays up; only while the site is being built is the built-in map the better answer.
 */
export async function worldOnPage(slug: string, read: Read, env: Record<string, string | undefined> = process.env): Promise<World | null> {
  const ours = WORLD_FILES[slug];
  if (!ours) return null;
  if (!worldsLinked(env)) return completed(ours);
  const live = await readLiveWorld(slug, read).catch((e) => {
    if (env.NEXT_PHASE === "phase-production-build") { console.warn(`world ${slug}: records not reached while building`); return null; }
    throw e;
  });
  const map = live?.map as unknown as PaintedMap | undefined;
  if (!live || !map || unshowable(map, ours.staging).length) return completed(ours);
  return completed({ ...ours, map, pictures: live.pictures });
}
