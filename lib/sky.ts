/**
 * The real sky, unpacked: 5044 naked-eye stars and the constellation figures,
 * as scripts/build_sky.py packs them. Everything comes out as unit vectors in
 * the map's own frame, ecliptic J2000. Sources: public/sky/CREDITS.md.
 */
import { equatorialToEcliptic } from "@/lib/planet-ephemeris";

export interface Star {
  at: [number, number, number];
  /** Apparent magnitude: smaller is brighter. */
  magnitude: number;
  /** B-V: about -0.3 for a blue star, 0.6 for one like the Sun, 1.6 for a red. */
  colour: number;
}

const BYTES = 8;
const DEGREE = 90 / 16384;

export function readStars(packed: ArrayBuffer): Star[] {
  const view = new DataView(packed);
  return Array.from({ length: Math.floor(packed.byteLength / BYTES) }, (_, i) => {
    const o = i * BYTES;
    return {
      at: equatorialToEcliptic(view.getInt16(o, true) * DEGREE, view.getInt16(o + 2, true) * DEGREE),
      magnitude: view.getUint16(o + 4, true) / 100 - 2,
      colour: view.getUint16(o + 6, true) / 100 - 1,
    };
  });
}

/** What public/sky/constellations.json holds: right ascension and declination. */
export interface Figures {
  lines: [number, number][][];
  /** Name, right ascension, declination, and 1 to 3 by how well known it is. */
  names: [string, number, number, number][];
}
