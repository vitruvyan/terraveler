/**
 * Which voyages lead from which place on the solar map. Worked out from the
 * published voyages themselves, so a new one opens its own doors and nobody
 * keeps a list. Server only: it reads every space voyage's data.
 */
import { getVoyageBundle } from "@/lib/data";
import { formatKm, isMoon, moonVisits, type MoonName } from "@/lib/moon-ephemeris";
import { ATLAS as ATLAS_PAGE } from "@/lib/nav";
import { realmOf } from "@/lib/realms";
import type { Door, Doors, Place } from "@/lib/solar-bodies";
import { ALL_BODIES, isBody } from "@/lib/solar-ephemeris";
import type { SpaceWaypoint } from "@/lib/types";
import { ATLAS, voyageMapPath } from "@/lib/voyages";

const day = (t: number) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(t));

export async function solarDoors(): Promise<Doors> {
  const doors: Doors = {};
  const add = (at: Place, door: Door) => void (doors[at] ??= []).push(door);

  for (const entry of ATLAS) {
    const realm = realmOf(entry).id;
    const map = voyageMapPath(entry.slug);
    /** The voyage, opened on that day. */
    const on = (t: number) => `${map}?at=${new Date(t).toISOString().slice(0, 10)}`;
    if (realm === "earth") continue;
    const { voyage, waypoints } = await getVoyageBundle(entry.slug);
    if (realm === "surface") {
      const ground = voyage.body ?? "moon";
      if (isMoon(ground) || isBody(ground)) add(ground, { href: map, title: entry.title, when: `On its surface, ${entry.years}` });
      continue;
    }
    for (const wp of waypoints as SpaceWaypoint[]) {
      const at = ALL_BODIES.find((key) => wp.body.toLowerCase().startsWith(key));
      const t = Date.parse(wp.arrival_date ?? "");
      if (!at || !wp.is_flyby || !Number.isFinite(t)) continue;
      const left = /\(launch\)/i.test(wp.body);
      add(at, { href: on(t), title: entry.title, when: `${left ? "Left" : "Passed"} on ${day(t)}` });
    }
    for (const visit of moonVisits(entry.slug))
      for (const [moon, pass] of Object.entries(visit.moons))
        add(moon as MoonName, { href: on(pass.closest), title: entry.title, when: `Passed at ${formatKm(pass.km)} on ${day(pass.closest)}` });
  }

  const onEarth = ATLAS.filter((v) => realmOf(v).id === "earth").length;
  if (onEarth) add("earth", { href: `${ATLAS_PAGE.href}#realm-earth`, title: "The voyages made on it", when: `${onEarth} in the Atlas` });
  return doors;
}
