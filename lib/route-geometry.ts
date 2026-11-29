/* Geographic route geometry shared by every Earth map.
 *
 * A route is a sequence of [lng, lat] points. Two consecutive points on
 * opposite sides of the antimeridian (e.g. 158.6 -> -170.8) are 329 degrees
 * apart numerically but only 31 degrees apart on the globe; drawn as-is the
 * line crosses the whole map the long way round. Unwrapping shifts each
 * longitude by a multiple of 360 so every step is at most 180 degrees.
 * MapLibre renders world copies, so longitudes outside [-180, 180] are fine
 * for lines, markers and fitBounds alike. */

/** Shift `lng` by multiples of 360 so it is within 180 degrees of `prevLng`. */
export function unwrapLngFrom(lng: number, prevLng: number): number {
  let out = lng;
  while (out - prevLng > 180) out -= 360;
  while (out - prevLng < -180) out += 360;
  return out;
}

/** Unwrap a longitude sequence so each consecutive step is <= 180 degrees. */
export function unwrapLongitudes(lngs: number[]): number[] {
  const out: number[] = [];
  for (const lng of lngs) out.push(out.length === 0 ? lng : unwrapLngFrom(lng, out[out.length - 1]));
  return out;
}

/** Unwrap a [lng, lat] sequence; latitudes are untouched. */
export function unwrapRoute(points: ReadonlyArray<readonly [number, number]>): [number, number][] {
  const lngs = unwrapLongitudes(points.map(([lng]) => lng));
  return points.map(([, lat], i) => [lngs[i], lat] as [number, number]);
}
