/**
 * What the map says of a body when a reader touches it: a few figures, and
 * nothing that anybody did there. What was done is told by a voyage
 * (docs/NEUTRAL_MAP.md).
 *
 * Mean radii, rotations and years: JPL Solar System Dynamics, "Planetary
 * Physical Parameters", https://ssd.jpl.nasa.gov/planets/phys_par.html, read in
 * January 2027. The Sun's radius is the IAU's nominal one (2015, resolution B3);
 * its rotation is the one the IAU counts solar longitudes by. Moons:
 * lib/moon-ephemeris.ts.
 */
import { formatKm, isMoon, MOONS, moonPeriodDays, moonsOf, type MoonName } from "@/lib/moon-ephemeris";
import { distanceAu, heliocentricAu, isPlanetName, lightTime, type BodyName } from "@/lib/solar-ephemeris";

interface Physical {
  name: string;
  radius_km: number;
  /** Against the stars; below zero, it turns backwards. */
  rotation_days: number;
  /** Absent for the Sun. */
  orbit_years?: number;
}

export const PHYSICAL: Record<BodyName | "sun", Physical> = {
  sun: { name: "Sun", radius_km: 695700, rotation_days: 25.38 },
  mercury: { name: "Mercury", radius_km: 2439.4, rotation_days: 58.6462, orbit_years: 0.2408467 },
  venus: { name: "Venus", radius_km: 6051.8, rotation_days: -243.018, orbit_years: 0.61519726 },
  earth: { name: "Earth", radius_km: 6371.0084, rotation_days: 0.99726968, orbit_years: 1.0000174 },
  mars: { name: "Mars", radius_km: 3389.5, rotation_days: 1.02595676, orbit_years: 1.8808476 },
  ceres: { name: "Ceres", radius_km: 469.7, rotation_days: 0.37809042, orbit_years: 4.61 },
  jupiter: { name: "Jupiter", radius_km: 69911, rotation_days: 0.41354, orbit_years: 11.862615 },
  saturn: { name: "Saturn", radius_km: 58232, rotation_days: 0.44401, orbit_years: 29.447498 },
  uranus: { name: "Uranus", radius_km: 25362, rotation_days: -0.71833, orbit_years: 84.016846 },
  neptune: { name: "Neptune", radius_km: 24622, rotation_days: 0.67125, orbit_years: 164.79132 },
  pluto: { name: "Pluto", radius_km: 1188.3, rotation_days: -6.3872, orbit_years: 247.92065 },
};

export const AU_KM = 149597870.7;
export type Place = BodyName | MoonName | "sun";

export const nameOf = (key: Place): string => (isMoon(key) ? MOONS[key].name : PHYSICAL[key].name);

export function kindOf(key: Place): string {
  if (isMoon(key)) return `Moon of ${nameOf(MOONS[key].planet)}`;
  if (key === "sun") return "Star";
  return isPlanetName(key) ? "Planet" : "Dwarf planet";
}

/** Short times in hours, long ones in days or years, three figures or so. */
export function span(days: number): string {
  const d = Math.abs(days);
  if (d < 2) {
    const minutes = Math.round(d * 1440);
    return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  }
  if (d < 1000) return `${d < 100 ? d.toFixed(1) : Math.round(d)} days`;
  const years = d / 365.25;
  return `${years < 100 ? years.toFixed(1) : Math.round(years)} years`;
}

export interface Fact {
  label: string;
  value: string;
}

/** The card's rows. Distances are those of the day, which is why they ask for it. */
export function factsOf(key: Place, t: number): Fact[] {
  if (isMoon(key)) {
    const m = MOONS[key];
    return [
      { label: "Diameter", value: formatKm(m.radius_km * 2, 4) },
      { label: `From ${nameOf(m.planet)}`, value: formatKm(m.a_km, 4) },
      { label: "Goes round in", value: span(moonPeriodDays(key)) },
      { label: "Turns once in", value: "the same, one face in" },
    ];
  }
  const p = PHYSICAL[key];
  const facts: Fact[] = [{ label: "Diameter", value: formatKm(p.radius_km * 2, 4) }];
  if (key !== "sun") facts.push({ label: "From the Sun", value: `${distanceAu(heliocentricAu(key, t)).toFixed(2)} AU` });
  if (key !== "earth") {
    const here = key === "sun" ? ([0, 0, 0] as [number, number, number]) : heliocentricAu(key, t);
    facts.push({ label: "Its light reaches Earth in", value: lightTime(distanceAu(here, heliocentricAu("earth", t))) });
  }
  facts.push({ label: "Turns once in", value: span(p.rotation_days) + (p.rotation_days < 0 ? ", backwards" : "") });
  if (p.orbit_years) facts.push({ label: "Goes round the Sun in", value: span(p.orbit_years * 365.25) });
  const moons = isPlanetName(key) ? moonsOf(key).length : 0;
  if (moons) facts.push({ label: "Moons on this map", value: String(moons) });
  return facts;
}

/* ------------------------------------------------------------ the doors */

/** A way from a place on the map into something the atlas tells about it. The
 *  map draws none of it: the voyage it opens does. */
export interface Door {
  href: string;
  title: string;
  /** "Passed on 26 August 1981", "Landed in 1969". */
  when: string;
}
export type Doors = Partial<Record<Place, Door[]>>;
