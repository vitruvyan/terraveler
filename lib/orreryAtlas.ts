import { getVoyageLocalWaypoints } from "./data";
import { realmOf, realmsWithCounts, type RealmId } from "./realms";
import { ATLAS, voyageMapPath } from "./voyages";
import { worldPath } from "./worlds";

/* What the orrery needs to know about the atlas, read from the atlas.
 *
 * The rim carries one tooth per published stage and the globe carries every
 * published route, so a number typed into the scene would be wrong the day the
 * next voyage sails. Computed on the server and handed to the scene as props:
 * the scene never imports the bundles, which are megabytes. */

export interface OrreryRealm {
  id: RealmId;
  label: string;
  count: number;
  /** One voyage: straight to it. Several: that realm's shelf in the atlas. */
  href: string;
}

/** Longitude, latitude, and whether the place is certain. */
export type RouteStop = readonly [lon: number, lat: number, certain: boolean];

export interface OrreryAtlas {
  realms: OrreryRealm[];
  /** Where the scroll on its own arm leads: the painted map of the Inferno. */
  scroll: string;
  stages: number;
  /** Routes on Earth, for the globe. */
  routes: RouteStop[][];
}

interface PlacedStop {
  latitude?: unknown;
  longitude?: unknown;
  confidence?: unknown;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Built once: it reads nothing that changes while the server runs, and a page with two scenes sends it once. */
export const orreryAtlas = (): OrreryAtlas => (built ??= build());
let built: OrreryAtlas | undefined;

function build(): OrreryAtlas {
  let stages = 0;
  const routes: RouteStop[][] = [];
  for (const entry of ATLAS) {
    const stops = (getVoyageLocalWaypoints(entry.slug) ?? []) as PlacedStop[];
    stages += stops.length;
    if (realmOf(entry).id !== "earth") continue;
    routes.push(
      stops
        .filter((s) => typeof s.longitude === "number" && typeof s.latitude === "number")
        .map((s) => [round(s.longitude as number), round(s.latitude as number), s.confidence === "certain"] as const),
    );
  }
  const realms = realmsWithCounts(ATLAS).map(({ realm, count }) => {
    const only = count === 1 ? ATLAS.find((v) => realmOf(v).id === realm.id) : undefined;
    return {
      id: realm.id,
      label: realm.label,
      count,
      href: only ? voyageMapPath(only.slug) : `/voyages#realm-${realm.id}`,
    };
  });
  return { realms, scroll: worldPath("inferno"), stages, routes };
}
