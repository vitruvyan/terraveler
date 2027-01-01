/**
 * From the drawing to the real thing — pure math, no three.js.
 *
 * On the drawn map distances are squeezed and globes swollen, or there would be
 * nothing to see. `k` takes it to the truth: 0 is the drawing, 1 is one scale
 * for everything, where Earth is a twenty-four-thousandth of its distance from
 * the Sun. Every length passes from one to the other by equal ratios, so that a
 * globe shrinking ten-thousandfold does it evenly and not in the last instant.
 */
import { drawnRadii, moonOrbit, moonRadius } from "@/lib/orrery-moons";
import { PLANET_RADII } from "@/lib/orrery-camera";
import { projectRadius, R_SUN, type ScaleMode } from "@/lib/orrery-scale";
import { AU_KM, PHYSICAL } from "@/lib/solar-bodies";
import { MOONS, type MoonName } from "@/lib/moon-ephemeris";
import type { PlanetName } from "@/lib/planet-ephemeris";
import type { BodyName } from "@/lib/solar-ephemeris";

/** World units to a kilometre, on the one scale. */
const UNIT = projectRadius(1, "linear") / AU_KM;

function between(drawn: number, real: number, k: number): number {
  if (k <= 0) return drawn;
  return k >= 1 ? real : drawn * (real / drawn) ** k;
}

/** Distance from the Sun. */
export const orbitAt = (au: number, scale: ScaleMode, k: number) =>
  k <= 0 ? projectRadius(au, scale) : between(projectRadius(au, scale), projectRadius(au, "linear"), k);

export const bodyRadiusAt = (key: BodyName | "sun", k: number) =>
  between(key === "sun" ? R_SUN : PLANET_RADII[key], PHYSICAL[key].radius_km * UNIT, k);
/** From its planet's centre. */
export const moonOrbitAt = (key: MoonName, k: number) => between(moonOrbit(key), MOONS[key].a_km * UNIT, k);
/** Anything that far from a planet's centre, by the law its moons are drawn by. */
export const reachAt = (planet: PlanetName, km: number, k: number) =>
  between(drawnRadii(planet, km) * PLANET_RADII[planet], km * UNIT, k);
export const moonRadiusAt = (key: MoonName, k: number) => between(moonRadius(key), MOONS[key].radius_km * UNIT, k);

/** How much wider the whole is at the truth: Pluto, which the drawing pulls in
 *  inside the graduated circle, goes out to 49 times Earth's distance. */
export const stretchAt = (k: number) => 1 + 0.62 * k;
