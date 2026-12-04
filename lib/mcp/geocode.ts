/**
 * Place name to coordinate: Wikidata's P625 first (a citable QID), Nominatim/OpenStreetMap as the fallback, and
 * null when neither resolves. TypeScript port of ingest/oculus.py::geocode with the same two stages and the same
 * refusal to fabricate; the operator-side Python is not reachable from an agent, so keep the two in step by hand if
 * this policy ever changes.
 */
const GEOCODE_UA = "terraveler-mcp/1.0 (+https://www.terraveler.com)";

async function geocodeFetchJson(url: string, fetchImpl: typeof fetch): Promise<any> {
  const r = await fetchImpl(url, { headers: { "User-Agent": GEOCODE_UA, Accept: "application/json" } });
  if (!r.ok) throw new Error(`geocode fetch ${r.status}`);
  return r.json();
}

export type GeocodeHit = {
  lat: number; lng: number; gazetteer: "wikidata" | "nominatim"; provenance: string;
  matched: string; source_url: string | null;
};

export async function geocodePlace(place: string, fetchImpl: typeof fetch = fetch): Promise<GeocodeHit | null> {
  const q = (place ?? "").trim();
  if (!q) return null;

  // 1) Wikidata: search the entity, read its P625 coordinate.
  try {
    const search = await geocodeFetchJson(
      `https://www.wikidata.org/w/api.php?${new URLSearchParams({
        action: "wbsearchentities", search: q, language: "en", format: "json", limit: "1", type: "item",
      })}`, fetchImpl);
    const hit = search?.search?.[0];
    if (hit?.id) {
      const ent = await geocodeFetchJson(`https://www.wikidata.org/wiki/Special:EntityData/${hit.id}.json`, fetchImpl);
      const p625 = ent?.entities?.[hit.id]?.claims?.P625?.[0]?.mainsnak?.datavalue?.value;
      if (p625 && typeof p625.latitude === "number" && typeof p625.longitude === "number") {
        return {
          lat: Math.round(p625.latitude * 1e5) / 1e5, lng: Math.round(p625.longitude * 1e5) / 1e5,
          gazetteer: "wikidata", provenance: `wikidata:${hit.id}`, matched: hit.label ?? q,
          source_url: `https://www.wikidata.org/wiki/${hit.id}`,
        };
      }
    }
  } catch {
    // fall through to Nominatim, same as the Python original
  }

  // 2) Nominatim / OpenStreetMap fallback.
  try {
    const rows = await geocodeFetchJson(
      `https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q, format: "json", limit: "1" })}`, fetchImpl);
    const hit = rows?.[0];
    if (hit) {
      return {
        lat: Math.round(parseFloat(hit.lat) * 1e5) / 1e5, lng: Math.round(parseFloat(hit.lon) * 1e5) / 1e5,
        gazetteer: "nominatim", provenance: "nominatim", matched: String(hit.display_name ?? q).slice(0, 60),
        source_url: null,
      };
    }
  } catch {
    // unanchored: the caller must not invent a coordinate
  }
  return null;
}
