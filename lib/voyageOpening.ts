/**
 * Opens an approved voyage to its Scribes without an operator (docs/AGENT_TASK_QUEUE.md, "stage drafts").
 *
 * The Editor-in-chief approves an idea (their own verdict in audit_log: the status alone may be the dispatcher's,
 * which marks what it commissions 'approved'); the dispatcher records it as a new voyage and gives it a project
 * (lib/ideaDispatchRunner.ts). This step takes the route the proposal carries (lib/voyageItinerary.ts) and opens one
 * write_stage task per stop. No model is called and nothing is published. The route is the proposer's CLAIM: writers
 * see it as proposed, and the crew checks what they write against the sources.
 *
 * Off unless VOYAGE_AUTO_OPEN_TOPICS names the project (or says "all"). At most VOYAGE_AUTO_OPEN_DAILY (2) a day.
 * A project that ever had a draft is left alone, whatever became of it: reopening is a person's decision.
 */
import { SURFACE_BODIES } from "./gate";
import { INVISIBLE, MARKUP } from "./stageDraft";
import { readItinerary, type VoyageItinerary } from "./voyageItinerary";
import type { RpcFn, Sb } from "./taskDeliveryTool";

export type OpeningItem = { topic_id: number; submission_id: number; voyage?: string; stages?: number; draft_id?: number; waiting?: string };
export type OpeningPlan = { voyage: string; title: string; kind: string; body: string | null; stages: Record<string, unknown>[] };

const SLUG_WORDS_MAX = 48, BRIEF_MAX = 600, DAILY_DEFAULT = 2;

/** "all" is null (every project); a list is its ids; anything else, unset included, opens nothing. */
export function openingTopics(raw: string | undefined): number[] | null {
  const text = (raw ?? "").trim();
  if (text === "all") return null;
  const ids = text.split(",").map((s) => s.trim());
  return ids.every((s) => /^[1-9]\d{0,14}$/.test(s)) ? [...new Set(ids.map(Number))] : [];
}
export const openingDailyCap = (raw: string | undefined): number => (/^\d{1,2}$/.test((raw ?? "").trim()) ? Math.min(20, Number(raw)) : DAILY_DEFAULT);

/** The voyage's address, for good: the title up to its first colon or dash, and the year of the first dated stop. */
export function voyageSlug(title: string, stops: VoyageItinerary["stops"]): string {
  const head = title.split(/[:(\[]|\s[–—-]\s/u)[0] || title;
  let words = head.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^the-/, "");
  while (words.length > SLUG_WORDS_MAX && words.includes("-")) words = words.slice(0, words.lastIndexOf("-"));
  words = words.slice(0, SLUG_WORDS_MAX);
  if (!/^[a-z]/.test(words)) words = `voyage-${words}`.replace(/-+$/, "");
  const year = stops.map((s) => s.date?.split("-")[0]).find(Boolean);
  return !year || words.split("-").includes(year) ? words : `${words}-${Number(year)}`;
}

/** What to open, or why it has to wait for a person. */
export function planOpening(title: string, given: unknown): OpeningPlan | string {
  if (given == null) return "the proposal carries no route: open it by hand, or have it proposed again with its stops";
  const route = readItinerary(given);
  if (typeof route === "string") return `the route cannot be read: ${route}`;
  // A stage states a year of four digits; the atlas has no way to write a year before the common era yet.
  if (route.stops.some((s) => s.date?.startsWith("-"))) return "a stop is dated before the common era: the atlas cannot store that yet";
  // These words become titles and place names in the atlas, and no writer's check ever reads them.
  const odd = [title, ...route.stops.flatMap((s) => [s.place, s.modern_name ?? ""])].findIndex((n) => INVISIBLE.test(n) || MARKUP.test(n));
  if (odd >= 0) return odd ? `the name of stop ${Math.ceil(odd / 2)} is not plain text` : "the title is not plain text";
  const body = route.kind === "surface" ? (route.body ?? "").toLowerCase().replace(/^the /, "") : null;
  if (body !== null && !SURFACE_BODIES.includes(body)) return `the atlas has no map of ${route.body ?? "an unnamed world"}`;
  return {
    voyage: voyageSlug(title, route.stops), title: title.slice(0, 200), kind: route.kind, body,
    stages: route.stops.map((s, i) => {
      const from = (s.sources ?? []).map((n) => route.sources[n - 1]).filter(Boolean).map((x) => `${x.title}, ${x.url}`);
      const brief = from.length ? `As proposed, not verified. Sources named for this stop: ${from.join("; ")}` : "";
      return { waypoint_seq: i + 1, place_historical: s.place, ...(s.modern_name && { place_modern: s.modern_name }),
        ...(s.date && { arrival_date: s.date.replace(/^\d+/, (y) => y.padStart(4, "0")) }), ...(brief && { brief: brief.slice(0, BRIEF_MAX) }) };
    }),
  };
}

const rows = async (sb: Sb, path: string): Promise<any[]> => {
  const r = await sb("GET", path);
  if (!Array.isArray(r)) throw new Error("unreadable answer from the database");
  return r;
};
const list = (xs: unknown[]) => [...new Set(xs.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))].join(",") || "0";

export async function openApprovedVoyages(
  deps: { sb: Sb; rpc: RpcFn; carta: string; now?: () => Date },
  opts: { topics: number[] | null; dailyCap: number; dryRun?: boolean },
): Promise<OpeningItem[]> {
  if (opts.topics && !opts.topics.length) return [];
  const { sb } = deps, out: OpeningItem[] = [];
  const decided = await rows(sb, "editorial_idea_dispatch?decision=eq.commission&reason_code=eq.new_voyage&voyage=is.null&select=submission_id,same:dispatcher->same_voyage_as&order=submission_id.asc&limit=1000");
  if (!decided.length) return [];
  const links = await rows(sb, `editorial_topic_submissions?submission_id=in.(${list(decided.map((d) => d.submission_id))})&select=submission_id,topic_id&order=submission_id.asc`);
  const named = links.filter((l) => !opts.topics || opts.topics.includes(Number(l.topic_id)));
  if (!named.length) return [];
  const drafted = new Set((await rows(sb, `editorial_voyage_drafts?topic_id=in.(${list(links.map((l) => l.topic_id))})&select=topic_id`)).map((d) => Number(d.topic_id)));
  // Two ideas the dispatcher recognised as one voyage and kept apart: the first to open is the voyage.
  const same = new Map(decided.filter((d) => Number(d.same) > 0).map((d) => [Number(d.submission_id), Number(d.same)]));
  const first = (id: number): number => { for (let n = 0; same.has(id) && n < 100; n++) id = same.get(id)!; return id; };
  const begun = new Map(links.filter((l) => drafted.has(Number(l.topic_id))).map((l) => [first(Number(l.submission_id)), Number(l.topic_id)]));
  const waiting = named.filter((l, i) => !drafted.has(Number(l.topic_id)) && named.findIndex((x) => Number(x.topic_id) === Number(l.topic_id)) === i);
  if (!waiting.length) return [];
  // The same voyage proposed again by the same Scribe is one project: a route given only in the later proposal still counts.
  const merged = await rows(sb, `editorial_idea_dispatch?decision=eq.merge&merge_into=in.(${list(waiting.map((l) => l.submission_id))})&select=submission_id,merge_into&order=submission_id.desc`);
  const ideas = new Map((await rows(sb, `submissions?id=in.(${list([...waiting, ...merged].map((x) => x.submission_id))})&type=eq.idea&select=id,contributor_id,status,title:payload->>title,itinerary:payload->itinerary`)).map((s) => [Number(s.id), s]));
  const ruled = new Map<number, string>();  // the Editor-in-chief's last word on each
  for (const a of await rows(sb, `audit_log?submission_id=in.(${list([...ideas.keys()])})&actor=eq.editor-in-chief&verdict=not.is.null&select=submission_id,verdict&order=id.asc&limit=5000`)) ruled.set(Number(a.submission_id), String(a.verdict));
  const said = (s: any) => ruled.get(Number(s?.id)) === "approve";
  const since = new Date((deps.now?.() ?? new Date()).getTime() - 86_400_000).toISOString();
  let left = opts.dailyCap - (await rows(sb, `editorial_voyage_drafts?created_at=gt.${since}&topic_id=not.is.null&select=id&limit=100`)).length;

  for (const l of waiting) {
    const id = Number(l.submission_id), own = ideas.get(id);
    if (own?.status !== "approved") continue;
    const item: OpeningItem = { topic_id: Number(l.topic_id), submission_id: id };
    out.push(item);
    const again = merged.filter((m) => Number(m.merge_into) === id).map((m) => ideas.get(Number(m.submission_id))).filter((s) => s && Number(s.contributor_id) === Number(own.contributor_id));
    const approved = [own, ...again].filter(said);
    if (!approved.length) { item.waiting = "the Editor-in-chief has not approved this idea"; continue; }
    const route = approved.map((s) => s.itinerary).find((r) => r != null);
    const plan = planOpening(String(own.title ?? "").replace(/\s+/g, " ").trim() || `Voyage ${id}`, route);
    if (typeof plan === "string") { item.waiting = plan; continue; }
    Object.assign(item, { voyage: plan.voyage, stages: plan.stages.length });
    const twin = begun.get(first(id));
    if (twin !== undefined) { item.waiting = `project ${twin} already has this voyage, proposed twice`; continue; }
    if (left <= 0) { item.waiting = "the daily number of new voyages is reached"; continue; }
    if (opts.dryRun) { left--; begun.set(first(id), item.topic_id); continue; }
    try {
      const r = await deps.rpc("editorial_open_voyage_draft", { p_topic_id: item.topic_id, p_voyage: plan.voyage, p_title: plan.title, p_stages: plan.stages, p_carta: deps.carta, p_kind: plan.kind, p_body: plan.body });
      if (r?.draft_id) { item.draft_id = Number(r.draft_id); left--; begun.set(first(id), item.topic_id); } else item.waiting = String(r?.error ?? "no answer").slice(0, 200);
    } catch (e: any) { item.waiting = String(e?.message ?? e).slice(0, 200); }
  }
  return out;
}
