import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { GET } from "../app/api/map-tiles/[...tile]/route";
import { basemapStyle } from "../lib/basemaps";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Asks the route for a tile and reports which upstream address it called. */
async function ask(path: string): Promise<{ status: number; upstream: string | null }> {
  let upstream: string | null = null;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    upstream = String(input);
    return new Response(new Uint8Array([1]), { headers: { "content-type": "image/png" } });
  }) as typeof fetch;
  const response = await GET(new Request(`https://example.invalid/api/map-tiles/${path}`), {
    params: Promise.resolve({ tile: path.split("/") }),
  });
  return { status: response.status, upstream };
}

/* MapLibre fetches its tiles, and the site's policy is connect-src 'self'. A
   tile address on another host leaves the map blank (Apollo 11, January 2027). */
test("every body's basemap tiles come from our own origin, and the route serves them", async () => {
  for (const body of ["earth", "moon", "mars"] as const) {
    for (const source of Object.values(basemapStyle(body).sources) as { tiles: string[] }[]) {
      for (const template of source.tiles) {
        assert.match(template, /^\/api\/map-tiles\//, `${body}: ${template}`);
        const path = template
          .replace("/api/map-tiles/", "")
          .replace(/\?.*$/, "")
          .replace("{z}", "2")
          .replace("{x}", "2")
          .replace("{y}", "1");
        const { status, upstream } = await ask(path);
        assert.equal(status, 200, body);
        const expected = { earth: "tile.openstreetmap.org", moon: "opm-moon-basemap", mars: "opm-mars-basemap" };
        assert.ok(upstream?.includes(expected[body]), `${body}: ${upstream}`);
        assert.equal(new URL(upstream!).pathname.endsWith("/2/2/1.png"), true, `${body}: ${upstream}`);
      }
    }
  }
});

test("the tile route refuses any path that is not a known body's tile", async () => {
  for (const path of ["venus/2/2/1.png", "moon/2/2/1.jpg", "moon/../2/2/1.png", "moon/2/2"]) {
    assert.deepEqual(await ask(path), { status: 400, upstream: null }, path);
  }
});
