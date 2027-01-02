/**
 * Which published stages tell of a planet flown past, and which of them can already be flown. Worked out from the
 * voyages, so a new one is in the list by itself. docs/FLY_PAST.md is the guide it goes with (MCP get_flyby_guide).
 */
import { getVoyageBundle } from "@/lib/data";
import { hasFlyby } from "@/lib/flybys";
import { ALL_PLANETS } from "@/lib/planet-ephemeris";
import type { SpaceWaypoint } from "@/lib/types";
import { ATLAS } from "@/lib/voyages";

export interface FlybyStage { voyage: string; waypoint_seq: number; planet: string; day: string | null; flown: boolean }

export async function flybyStages(): Promise<FlybyStage[]> {
  const voyages = await Promise.all(ATLAS.filter((v) => v.kind === "space").map(async ({ slug }) => ({ slug, ...(await getVoyageBundle(slug)) })));
  return voyages.flatMap(({ slug, waypoints }) => (waypoints as SpaceWaypoint[]).flatMap((w) => {
    // A launch is a stage at a planet too, but its body reads "Earth (launch)": nothing was flown past.
    const planet = w.is_flyby ? ALL_PLANETS.find((p) => w.body.trim().toLowerCase() === p) : undefined;
    return planet ? [{ voyage: slug, waypoint_seq: w.seq, planet, day: w.arrival_date ?? null, flown: hasFlyby(slug, planet) }] : [];
  }));
}
