#!/usr/bin/env node
/* Coasts for the orrery's globe: public/world_1783.geojson, thinned until it is
 * a line an engraver would cut at that size (half a degree) instead of 900 KB.
 * Source and licence: aourednik/historical-basemaps, CC BY-SA 4.0 (see
 * scripts/fetch-basemaps.md). The page that shows the globe credits it.
 *
 *   node scripts/build_orrery_coastlines.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";

const TOLERANCE = 0.5; // degrees
const SMALLEST = 2; // degrees across; anything less is a speck on the globe

const { features } = JSON.parse(readFileSync(new URL("../public/world_1783.geojson", import.meta.url), "utf8"));

function distance([x, y], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

function thin(points) { // Douglas and Peucker, without recursion
  const keep = new Uint8Array(points.length), stack = [[0, points.length - 1]];
  keep[0] = keep[points.length - 1] = 1;
  while (stack.length) {
    const [a, b] = stack.pop();
    let far = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = distance(points[i], points[a], points[b]);
      if (d > far) { far = d; at = i; }
    }
    if (far > TOLERANCE) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return points.filter((_, i) => keep[i]);
}

const rings = [];
for (const { geometry } of features) {
  if (!geometry) continue;
  const polygons = geometry.type === "MultiPolygon" ? geometry.coordinates : [geometry.coordinates];
  for (const [outer] of polygons) {
    const xs = outer.map((p) => p[0]), ys = outer.map((p) => p[1]);
    if (Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) < SMALLEST) continue;
    // A closed ring has no chord to measure from, so it is thinned in two halves.
    const half = outer.length >> 1;
    const ring = [...thin(outer.slice(0, half + 1)), ...thin(outer.slice(half)).slice(1)];
    if (ring.length > 3) rings.push(ring.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]));
  }
}

const out = {
  source: "aourednik/historical-basemaps, world_1783, CC BY-SA 4.0; thinned by scripts/build_orrery_coastlines.mjs",
  rings,
};
writeFileSync(new URL("../components/orrery/coastlines.json", import.meta.url), JSON.stringify(out) + "\n");
console.log(`${rings.length} rings, ${rings.reduce((n, r) => n + r.length, 0)} points`);
