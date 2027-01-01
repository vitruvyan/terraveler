/**
 * How the orrery draws a planet's moons — pure math, no three.js.
 *
 * Their directions are true (lib/moon-ephemeris.ts). Their distances and sizes
 * cannot be: Callisto stands 26 Jupiter radii out, and Mimas is 1/300 of the
 * width of Saturn. So distances are pulled in and sizes pushed up, by one law
 * for every moon. The order from the planet, and which moon is larger than
 * which, are both kept.
 */
import { moonPole, MOONS, moonsOf, type MoonName } from "@/lib/moon-ephemeris";
import { PLANET_RADII } from "@/lib/orrery-camera";
import type { PlanetName } from "@/lib/planet-ephemeris";

/** Equatorial radii, km (IAU 2015). */
export const PLANET_RADIUS_KM: Record<PlanetName, number> = {
  mercury: 2440.5,
  venus: 6051.8,
  earth: 6378.1,
  mars: 3396.2,
  jupiter: 71492,
  saturn: 60268,
  uranus: 25559,
  neptune: 24764,
};

/**
 * Drawn distance from the planet's centre, in the planet's own radii.
 * It starts at 2.4, clear of Saturn's ring (2.3) and of the probe's lifted
 * route (1.75), and grows with the logarithm of the true distance.
 */
export function moonOrbitRadii(key: MoonName): number {
  // Alone out there, and Venus passes within ten units of Earth.
  if (key === "moon") return 3;
  const { planet, a_km } = MOONS[key];
  return drawnRadii(planet, a_km);
}

/** The same law for anything else that far from a planet's centre. */
export const drawnRadii = (planet: PlanetName, km: number) => 1.95 + 0.42 * Math.log(km / PLANET_RADIUS_KM[planet]);

/** Drawn distance in world units, before bodyScale. */
export const moonOrbit = (key: MoonName) => moonOrbitRadii(key) * PLANET_RADII[MOONS[key].planet];

/** Drawn radius in world units, before bodyScale: by the square root, so
 *  Mimas is a dot and Titan a globe on the same page. */
export const moonRadius = (key: MoonName) => 0.47 * Math.sqrt(MOONS[key].radius_km / 2600);

/** The room a planet's moons take up, before bodyScale. Upward it depends on
 *  how their orbits lean: Uranus's stand almost on end. */
export function moonExtent(planet: PlanetName): { across: number; up: number } | undefined {
  const keys = moonsOf(planet);
  if (keys.length === 0) return undefined;
  const lean = (key: MoonName) => Math.hypot(...moonPole(key, Date.UTC(2000, 0, 1)).slice(0, 2));
  return {
    across: Math.max(...keys.map(moonOrbit)),
    up: Math.max(...keys.map((key) => moonOrbit(key) * lean(key))),
  };
}

/** Drawn radius of its planet, in CSS pixels, at which moons begin to show
 *  and at which they are fully there. Below that they would be specks. */
export const MOONS_FROM_PX = 26;
export const MOONS_FULL_PX = 40;
