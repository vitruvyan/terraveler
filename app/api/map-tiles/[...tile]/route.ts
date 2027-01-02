import { NextResponse } from "next/server";

export const runtime = "nodejs";

/* `{z}/{x}/{y}.png` is the Earth; `moon/…` and `mars/…` are OpenPlanetary's.
   The body is matched against this closed list, never pasted into a URL. */
const TILE_PATH = /^(?:(moon|mars)\/)?(\d{1,2})\/(\d{1,7})\/(\d{1,7})\.png$/;

const OPENPLANETARY = "https://cartocdn-gusc.global.ssl.fastly.net/opmbuilder/api/v1/map/named";
/* OpenPlanetary's edge keeps a tile for a year, a badly drawn one included: in
   January 2027 the copy nearest our server had a blank grey moon/3/4/2. The
   query asks for a copy of our own; raise the number if another goes bad. */
const OPENPLANETARY_COPY = "?copy=1";
const UPSTREAM = {
  earth: "https://tile.openstreetmap.org",
  moon: `${OPENPLANETARY}/opm-moon-basemap-v0-1/all`,
  mars: `${OPENPLANETARY}/opm-mars-basemap-v0-2/all`,
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ tile: string[] }> },
) {
  const parts = (await params).tile;
  const tilePath = parts.join("/");
  const match = tilePath.match(TILE_PATH);
  if (!match) return new NextResponse("Invalid tile path", { status: 400 });

  const [, body = "earth", zoom, x, y] = match;
  const upstream = `${UPSTREAM[body as keyof typeof UPSTREAM]}/${zoom}/${x}/${y}.png${body === "earth" ? "" : OPENPLANETARY_COPY}`;

  const response = await fetch(upstream, {
    headers: { "User-Agent": "Terraveler/1.0 basemap proxy" },
    next: { revalidate: 86400 },
  });

  if (!response.ok) {
    return new NextResponse("Basemap tile unavailable", { status: response.status });
  }

  return new NextResponse(await response.arrayBuffer(), {
    status: 200,
    headers: {
      "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800",
      "Content-Type": response.headers.get("content-type") ?? "image/png",
    },
  });
}
