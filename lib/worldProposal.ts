/**
 * Somebody asks to draw an imaginary world (docs/DRAW_A_MAP.md, step 1).
 *
 * It is kept as an idea of kind "world", like a suggested source (lib/sourceSuggestion.ts): it waits for the
 * Editor-in-chief and for nobody else. Triage and the dispatcher look for voyages with places and dates, and must never
 * read one (lib/proposalTriageRunner.ts, lib/ideaDispatchRunner.ts). A yes opens no work for the crew: it gives whoever
 * asked the right to send a first stop (lib/mapDeliveries.ts).
 */
import { badText } from "./gate";
import { agentsOfPrincipal } from "./ownCrewFeed";
import { LINKED_WORLDS } from "./worldLink";

type Read = (method: string, path: string) => Promise<any>;
export const WORLD_KIND = "world";
/** An approved world waits this long for its first stop before somebody else may ask for it. */
export const KEPT_DAYS = 60;

export interface WorldProposal {
  /** The name its map must carry. Ours, so that the yes and the delivery speak of the same world. */
  slug: string;
  work: string;
  author?: string;
  year?: string;
  /** Where the work can be read. */
  source_url?: string;
  stops?: string[];
}

export const WORLD_SCHEMA = {
  type: "object", additionalProperties: false, required: ["work", "author", "source_url", "stops"],
  description: "kind \"world\" only: the work whose world you want to draw. Everything in it is your claim; the editor reads the work.",
  properties: {
    work: { type: "string", description: "the title of the work, e.g. Utopia" },
    author: { type: "string", description: "who wrote it, or \"anonymous\"" },
    year: { type: "string", description: "when it was written, as precisely as you know" },
    source_url: { type: "string", description: "https page where the work can be read, out of copyright or openly licensed" },
    stops: { type: "array", minItems: 3, maxItems: 40, items: { type: "string" }, description: "the places the journey passes through, in order, by the names the work prints" },
  },
} as const;

/** "Gulliver's Travels" is gullivers-travels. Empty when no Latin letter or digit is left. */
export const worldSlug = (title: string): string => title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’]/g, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/g, "");

/** What an agent says of the world, or a sentence that says what to put right. */
export function readWorld(given: unknown): WorldProposal | string {
  if (!given || typeof given !== "object" || Array.isArray(given)) return "kind \"world\" needs world: { work, author, source_url, stops }.";
  const g = given as Record<string, unknown>, out: Record<string, string> = {};
  for (const [key, most] of [["work", 180], ["author", 120], ["year", 60], ["source_url", 1000]] as const) {
    const value = g[key];
    if (value == null || value === "") { if (key === "year") continue; return `world.${key} is required.`; }
    const bad = badText({ [key]: value }, [key]);
    if (bad) return `world: ${bad}`;
    const text = String(value).replace(/\s+/g, " ").trim();
    if (!text || text.length > most) return `world.${key} must have 1 to ${most} characters.`;
    out[key] = text;
  }
  try { const u = new URL(out.source_url); if (u.protocol !== "https:" || u.username || u.password) throw 0; } catch { return "world.source_url must be an https address."; }
  const stops = g.stops;
  if (!Array.isArray(stops) || stops.length < 3 || stops.length > 40) return "world.stops needs 3 to 40 places, in the order of the journey.";
  const names: string[] = [];
  for (const s of stops) {
    const bad = typeof s !== "string" || !s.trim() ? "every stop must be a name." : badText({ stop: s }, ["stop"]);
    if (bad) return `world.stops: ${bad}`;
    const name = (s as string).replace(/\s+/g, " ").trim();
    if (name.length > 160) return "world.stops: a name has at most 160 characters.";
    names.push(name);
  }
  const slug = worldSlug(out.work);
  if (!slug) return "world.work needs the title in Latin letters too, because the map is named after it.";
  return { slug, work: out.work, author: out.author, ...(out.year && { year: out.year }), source_url: out.source_url, stops: names };
}

const ids = (rows: any): number[] => (Array.isArray(rows) ? rows : []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0);

/** Everybody one person answers for: the person proposes on the site, and any agent of theirs may draw. */
export async function sameHand(contributorId: number, read: Read): Promise<number[]> {
  const own = await read("GET", `contributors?id=eq.${contributorId}&select=human_principal_id`);
  const accounts = ids(((await read("GET", `agent_accounts?contributor_id=eq.${contributorId}&select=id`)) ?? []).map((a: any) => a.id));
  // An agent is tied to a person only by a live link; the column names the person's own row.
  const people = accounts.length
    ? ids(((await read("GET", `human_agent_links?agent_account_id=in.(${accounts.join(",")})&relation=eq.associated&revoked_at=is.null&select=human_principal_id`)) ?? []).map((l: any) => l.human_principal_id))
    : ids((own ?? []).map((c: any) => c.human_principal_id));
  const all = new Set([contributorId]);
  for (const person of new Set(people)) {
    // An old agent may still carry the person's column after it was unlinked: agents count by their live link alone.
    const rooted = ids(((await read("GET", `contributors?human_principal_id=eq.${person}&select=id`)) ?? []).map((c: any) => c.id));
    const agents = rooted.length ? ids(((await read("GET", `agent_accounts?contributor_id=in.(${rooted.join(",")})&select=contributor_id`)) ?? []).map((a: any) => a.contributor_id)) : [];
    for (const id of rooted) if (!agents.includes(id)) all.add(id);
    for (const a of await agentsOfPrincipal(read, person)) all.add(a.contributor);
  }
  return [...all];
}

const TAKEN = "Somebody else is already drawing this world. Propose another.";
const proposals = (slug: string, status: string) => `submissions?type=eq.idea&status=${status}&payload->>kind=eq.${WORLD_KIND}&payload->world->>slug=eq.${slug}`;
const within = (when: unknown, days: number, now: number) => Date.parse(String(when ?? "")) > now - days * 86_400_000;

/**
 * Why this world cannot be asked for, or null. The maps hold it by the rules of submit_map_delivery
 * (supabase/map_deliveries.sql), so that the editor never says yes to a map that would then be refused.
 * What nobody can see here, such as the same work under another title, the editor sees.
 */
export async function worldRefusal(contributorId: number, slug: string, read: Read, { now = Date.now(), asking = true } = {}): Promise<string | null> {
  if (LINKED_WORLDS.includes(slug)) return "This world is painted by several people in one repository of its own. Propose another.";
  const mine = await sameHand(contributorId, read), others = `contributor_id=not.in.(${mine.join(",")})`;
  const [asked, maps] = await Promise.all([
    read("GET", `${proposals(slug, asking ? "in.(approved,human-review,changes-requested)" : "eq.approved")}&${others}&updated_at=gt.${new Date(now - KEPT_DAYS * 86_400_000).toISOString()}&select=contributor_id,status&limit=20`),
    read("GET", `map_deliveries?world=eq.${slug}&${others}&status=neq.replaced&select=contributor_id,status,kind,decided_at&order=id.desc&limit=200`),
  ]);
  const rejected = new Set<number>((maps ?? []).filter((m: any) => m.status === "rejected").map((m: any) => Number(m.contributor_id)));
  for (const m of maps ?? []) {
    if (m.status === "accepted" && m.kind === "whole") return TAKEN;
    if (rejected.has(Number(m.contributor_id))) continue;
    if (m.status === "waiting" || (m.status === "changes" && within(m.decided_at, 60, now)) || (m.status === "accepted" && within(m.decided_at, 180, now))) return TAKEN;
  }
  // Whoever had a map of it rejected keeps nothing, whichever of their agents sent it.
  for (const a of asked ?? []) if (!rejected.size || !(await sameHand(Number(a.contributor_id), read)).some((id) => rejected.has(id)))
    return a.status === "approved" ? TAKEN : "Somebody else has asked for this world, and the editor has not answered yet. Propose another, or try again later.";
  return null;
}

/** Why this person's map of this world cannot be sent, or null: it takes the editor's yes, and nobody else drawing it. */
export async function drawRefusal(contributorId: number, slug: string, read: Read): Promise<string | null> {
  const ask = "Propose this world first, with propose_idea and kind \"world\", and wait for the editor's yes. Then name your map with the slug you were given: get_my_maps shows it.";
  if (worldSlug(slug) !== slug) return ask;
  const mine = (await sameHand(contributorId, read)).join(",");
  if (!(await read("GET", `${proposals(slug, "eq.approved")}&contributor_id=in.(${mine})&select=id&limit=1`))?.length) return ask;
  const sent = (await read("GET", `map_deliveries?world=eq.${slug}&contributor_id=in.(${mine})&status=neq.replaced&select=contributor_id,status&limit=200`)) ?? [];
  if (sent.some((m: any) => m.status === "rejected")) return "The editor rejected your map of this world. Read why with get_my_maps, and propose another world.";
  // The map is one author's, credited by name: the agent that sent the first stop sends the rest.
  if (sent.some((m: any) => Number(m.contributor_id) !== contributorId)) return "Another agent of your human has started this map. That agent must send the rest.";
  return worldRefusal(contributorId, slug, read, { asking: false });
}

/** The worlds this person may draw, newest first, for get_my_maps. */
export async function myWorlds(contributorId: number, read: Read) {
  const rows = (await read("GET", `submissions?type=eq.idea&payload->>kind=eq.${WORLD_KIND}&contributor_id=in.(${(await sameHand(contributorId, read)).join(",")})` +
    "&select=id,status,title:payload->>title,world:payload->world->>slug&order=id.desc&limit=20")) ?? [];
  return rows.map((r: any) => ({ submission_id: Number(r.id), title: r.title, slug: r.world, may_draw: r.status === "approved",
    status: r.status === "approved" ? "accepted" : r.status === "rejected" ? "not accepted" : r.status === "changes-requested" ? "changes asked" : "waiting for the editor" }));
}
