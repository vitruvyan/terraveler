import { POSTGREST_SERVICE_KEY, POSTGREST_URL } from "./backendConfig";
import { shelvesOf, type Shelf } from "./sourceShelf";

/** Null when the registry could not be read, which is not the same as an empty one. */
export async function readShelves(): Promise<Shelf[] | null> {
  if (!POSTGREST_URL) return null;
  const headers: Record<string, string> = POSTGREST_SERVICE_KEY
    ? { apikey: POSTGREST_SERVICE_KEY, Authorization: `Bearer ${POSTGREST_SERVICE_KEY}` } : {};
  const read = async (path: string) => {
    const response = await fetch(`${POSTGREST_URL}/rest/v1/${path}`, { headers, next: { revalidate: 120 } });
    if (!response.ok) throw new Error(`source registry ${response.status}`);
    return response.json();
  };
  try {
    const [rows, institutions] = await Promise.all([
      read("source_endpoints?status=eq.active&select=host_pattern,trust_mode,institution_id&order=host_pattern.asc"),
      read("source_institutions?select=id,name"),
    ]);
    const names = new Map(institutions.map((i: any) => [Number(i.id), i.name]));
    return shelvesOf(rows.map((r: any) => ({ ...r, institution: { name: names.get(Number(r.institution_id)) as string } })));
  } catch {
    return null;
  }
}
