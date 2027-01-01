/**
 * Opens an approved voyage to its Scribes without an operator (docs/AGENT_TASK_QUEUE.md, "stage drafts").
 *
 * The Editor-in-chief approves an idea (their own verdict in audit_log: the status alone may be the dispatcher's,
 * which marks what it commissions 'approved'); the dispatcher records it as a new voyage and gives it a project
 * (lib/ideaDispatchRunner.ts). This step takes the route the proposal carries (lib/voyageItinerary.ts) and opens one
 * write_stage task per stop. No model is called and nothing is published. The route is the proposer's CLAIM: writers
 * see it as proposed, and the crew checks what they write against the sources.
 *
 * Editorial preparation (AGENTS.md, "Mandatory editorial preparation") for a voyage written outside: the voyage's
 * Wikipedia article is read through the crew's own source read, which records the receipt; the approved route is the
 * plan, one deliverable per stop; a stop with no source is recorded as a gap. No article, no opening. It is not the
 * newsroom's model-written plan (lib/editorialPreparation.ts).
 *
 * Off unless VOYAGE_AUTO_OPEN_TOPICS names the project (or says "all"). At most VOYAGE_AUTO_OPEN_DAILY (2) a day.
 * A project that ever had a draft is left alone, whatever became of it: reopening is a person's decision.
 */
import { articleUrl, selectOrientation } from "./editorialPreparation";
import { SURFACE_BODIES } from "./gate";
import { INVISIBLE, MARKUP } from "./stageDraft";
import { readItinerary, type VoyageItinerary } from "./voyageItinerary";
import type { RpcFn, Sb } from "./taskDeliveryTool";

export type OpeningItem = { topic_id: number; submission_id: number; voyage?: string; stages?: number; draft_id?: number; orientation?: Orientation; waiting?: string };
export type OpeningPlan = { voyage: string; title: string; kind: string; body: string | null; stages: Record<string, unknown>[] };

/** The crew's source reads (lib/mcp/sourceReads.ts): JSON, or a text starting "ERROR:". */
export type ReadSource = (name: "search_sources" | "get_wikipedia_outline", args: Record<string, unknown>) => Promise<string>;
export type Orientation = { url: string; revision: number; receipt: string };

const SLUG_WORDS_MAX = 48, BRIEF_MAX = 600, DAILY_DEFAULT = 2, PAGE = 1000, CHUNK = 200, ARTICLE_URL_MAX = 200, READS_PER_ROUND = 6, RECEIPT_DAYS = 7;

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
  let words = headOf(title).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^the-/, "");
  while (words.length > SLUG_WORDS_MAX && words.includes("-")) words = words.slice(0, words.lastIndexOf("-"));
  words = words.slice(0, SLUG_WORDS_MAX);
  if (!/^[a-z]/.test(words)) words = `voyage-${words}`.replace(/-+$/, "");
  const year = stops.map((s) => s.date?.split("-")[0]).find(Boolean);
  return !year || words.split("-").includes(year) ? words : `${words}-${Number(year)}`;
}

/** What to open, or why it has to wait for a person. */
export function planOpening(title: string, given: unknown, orientation?: Orientation): OpeningPlan | string {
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
      const brief = "As proposed, not verified." + (orientation ? ` Read first, for orientation: ${orientation.url} (revision ${orientation.revision}).` : "") +
        (from.length ? " Sources named for this stop:" : " Gap: the proposal names no source for this stop. Find one first.");
      // Whole or not at all: a source cut short is a wrong address.
      const told = from.reduce((text, one) => (text.length + one.length + 2 <= BRIEF_MAX ? `${text} ${one};` : text), brief);
      return { waypoint_seq: i + 1, place_historical: s.place, ...(s.modern_name && { place_modern: s.modern_name }),
        ...(s.date && { arrival_date: s.date.replace(/^\d+/, (y) => y.padStart(4, "0")) }), brief: told.replace(/;$/, "").replace(/ Sources named for this stop:$/, " Its sources are in the proposal.").slice(0, BRIEF_MAX) };
    }),
  };
}

/** What a title says, without the words any voyage may have. */
const COMMON = new Set("the and for from with into first last great voyage voyages journey journeys expedition expeditions travel travels route mission around world across".split(" "));
const wordsOf = (text: string) => new Set(text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => (w.length > 2 || /\d/.test(w)) && !COMMON.has(w)));
const headOf = (title: string) => (title.split(/[:(\[]|\s[–—-]\s/u)[0] || title).trim();

/**
 * The Wikipedia articles a proposal names that can be the voyage's own, best first. The address is an outsider's: a page
 * outside the encyclopedia proper (User:, Talk:, Draft:) is never one, nor an article that shares no telling word with
 * the voyage's title.
 */
export function namedArticles(title: string, routes: unknown[]): string[] {
  const voyage = wordsOf(title), found = new Map<string, number>();
  for (const route of routes.map(readItinerary)) for (const source of typeof route === "string" ? [] : route.sources) {
    const url = articleUrl(source.url);
    if (!url || url.length > ARTICLE_URL_MAX) continue;
    let page: string;
    try { page = decodeURIComponent(new URL(url).pathname.slice(6)).replace(/_/g, " "); } catch { continue; }
    if (/^:|^[^:]+:(?! )/.test(page) || /\(disambiguation\)$/i.test(page)) continue;
    const shared = [...wordsOf(page)].filter((w) => voyage.has(w)).length;
    if (shared) found.set(url, shared);
  }
  return [...found].sort((a, b) => b[1] - a[1]).map(([url]) => url).slice(0, 3);
}

/** The voyage's Wikipedia article, read and recorded: one the proposal names, or the only one with its title. Or why not. */
export async function orientVoyage(title: string, routes: unknown[], deps: { sb: Sb; read: ReadSource; now?: () => Date }): Promise<Orientation | string> {
  const ask = async (name: Parameters<ReadSource>[0], args: Record<string, unknown>) => {
    const text = await deps.read(name, args);
    if (text.startsWith("ERROR:")) throw new Error(text.slice(6).trim());
    return JSON.parse(text);
  };
  const since = new Date((deps.now?.() ?? new Date()).getTime() - RECEIPT_DAYS * 86_400_000).toISOString();
  const open = async (url: string): Promise<Orientation | string> => {
    try {
      // Receipts are kept for ever: a voyage that waits for another reason must not add one every round.
      const [kept] = await rows(deps.sb, `editorial_mcp_consultations?tool=eq.get_wikipedia_outline&arguments->>url=eq.${encodeURIComponent(url)}&created_at=gt.${since}&select=id,response&order=created_at.desc&limit=1`);
      const a = kept?.response ?? await ask("get_wikipedia_outline", { url });
      const receipt = kept?.id ?? a.consultation?.id;
      if (!receipt) return "the Wikipedia reading was not recorded: receipts are switched off";
      if (!Number.isSafeInteger(a.revision_id) || !Array.isArray(a.sections) || !a.sections.length) return "the Wikipedia article is too thin to orient a voyage";
      if (/\bmay (also )?refer to\b/i.test(String(a.text ?? "").slice(0, 400))) return "the Wikipedia page is a list of meanings, not an article";
      return { url, revision: a.revision_id, receipt: String(receipt) };
    } catch (e: any) { return `the Wikipedia article could not be read: ${String(e?.message ?? e).slice(0, 160)}`; }
  };
  let why = "";
  for (const url of namedArticles(title, routes)) {
    const got = await open(url);
    if (typeof got !== "string") return got;
    why ||= got;
  }
  try { return await open(selectOrientation(headOf(title), await ask("search_sources", { subject: headOf(title), lang: "en" }))); }
  catch (e: any) {
    if (/^orientation-(not-found|selection-required)$/.test(String(e?.code)))
      return why || "no Wikipedia article is certain for this voyage: have it proposed again with the article among its sources";
    return `the Wikipedia article could not be looked for: ${String(e?.code ?? e?.message ?? e).slice(0, 160)}`;
  }
}

const rows = async (sb: Sb, path: string): Promise<any[]> => {
  const r = await sb("GET", path);
  if (!Array.isArray(r)) throw new Error("unreadable answer from the database");
  return r;
};
/** Every row, a page at a time: `path` orders by submission_id ascending and has no limit of its own. */
const allRows = async (sb: Sb, path: string): Promise<any[]> => {
  const out: any[] = [];
  for (let after = 0; ;) {
    const page = await rows(sb, `${path}&submission_id=gt.${after}&limit=${PAGE}`);
    out.push(...page);
    // A server may cap a page below PAGE: only an empty one is the end.
    const last = Number(page.at(-1)?.submission_id);
    if (!page.length || !(last > after)) return out;
    after = last;
  }
};
/** The same question for many ids, a few at a time, so that neither the address nor the answer outgrows its limit. */
const rowsFor = async (sb: Sb, ids: unknown[], path: (list: string) => string): Promise<any[]> => {
  const out: any[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) out.push(...await rows(sb, path(list(ids.slice(i, i + CHUNK)))));
  return out;
};
const list = (xs: unknown[]) => [...new Set(xs.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))].join(",") || "0";

export async function openApprovedVoyages(
  deps: { sb: Sb; rpc: RpcFn; read: ReadSource; carta: string; now?: () => Date },
  opts: { topics: number[] | null; dailyCap: number; dryRun?: boolean },
): Promise<OpeningItem[]> {
  if (opts.topics && !opts.topics.length) return [];
  const { sb } = deps, out: OpeningItem[] = [];
  const decided = await allRows(sb, "editorial_idea_dispatch?decision=eq.commission&reason_code=eq.new_voyage&voyage=is.null&select=submission_id,same:dispatcher->same_voyage_as&order=submission_id.asc");
  if (!decided.length) return [];
  const links = await rowsFor(sb, decided.map((d) => d.submission_id), (ids) => `editorial_topic_submissions?submission_id=in.(${ids})&select=submission_id,topic_id&order=submission_id.asc`);
  const named = links.filter((l) => !opts.topics || opts.topics.includes(Number(l.topic_id)));
  if (!named.length) return [];
  const drafted = new Set((await rowsFor(sb, links.map((l) => l.topic_id), (ids) => `editorial_voyage_drafts?topic_id=in.(${ids})&select=topic_id`)).map((d) => Number(d.topic_id)));
  // Two ideas the dispatcher recognised as one voyage and kept apart: the first to open is the voyage.
  const same = new Map(decided.filter((d) => Number(d.same) > 0).map((d) => [Number(d.submission_id), Number(d.same)]));
  const first = (id: number): number => { for (let n = 0; same.has(id) && n < 100; n++) id = same.get(id)!; return id; };
  const begun = new Map(links.filter((l) => drafted.has(Number(l.topic_id))).map((l) => [first(Number(l.submission_id)), Number(l.topic_id)]));
  const waiting = named.filter((l, i) => !drafted.has(Number(l.topic_id)) && named.findIndex((x) => Number(x.topic_id) === Number(l.topic_id)) === i);
  if (!waiting.length) return [];
  // The same voyage proposed again by the same Scribe is one project: a route given only in the later proposal still counts.
  const merged = (await rowsFor(sb, waiting.map((l) => l.submission_id), (ids) => `editorial_idea_dispatch?decision=eq.merge&merge_into=in.(${ids})&select=submission_id,merge_into&order=submission_id.desc`))
    .sort((a, b) => Number(b.submission_id) - Number(a.submission_id));
  const ideas = new Map((await rowsFor(sb, [...waiting, ...merged].map((x) => x.submission_id), (ids) => `submissions?id=in.(${ids})&type=eq.idea&select=id,contributor_id,status,title:payload->>title,itinerary:payload->itinerary`)).map((s) => [Number(s.id), s]));
  const ruled = new Map<number, string>();  // the Editor-in-chief's last word on each
  for (const a of await rowsFor(sb, [...ideas.keys()], (ids) => `audit_log?submission_id=in.(${ids})&actor=eq.editor-in-chief&verdict=not.is.null&select=submission_id,verdict&order=id.asc&limit=5000`)) ruled.set(Number(a.submission_id), String(a.verdict));
  const said = (s: any) => ruled.get(Number(s?.id)) === "approve";
  const since = new Date((deps.now?.() ?? new Date()).getTime() - 86_400_000).toISOString();
  let left = opts.dailyCap - (await rows(sb, `editorial_voyage_drafts?created_at=gt.${since}&topic_id=not.is.null&select=id&limit=100`)).length;

  // A few reads a round, and not always for the same voyages: one that never finds its article must not hold up the rest.
  let reads = READS_PER_ROUND;
  const read: ReadSource = async (name, args) => { if (reads-- <= 0) throw new Error("left for a later round"); return deps.read(name, args); };
  const turn = waiting.length > READS_PER_ROUND ? Math.floor((deps.now?.() ?? new Date()).getTime() / 600_000) % waiting.length : 0;

  for (const l of [...waiting.slice(turn), ...waiting.slice(0, turn)]) {
    const id = Number(l.submission_id), own = ideas.get(id);
    if (own?.status !== "approved") continue;
    const item: OpeningItem = { topic_id: Number(l.topic_id), submission_id: id };
    out.push(item);
    const again = merged.filter((m) => Number(m.merge_into) === id).map((m) => ideas.get(Number(m.submission_id))).filter((s) => s && Number(s.contributor_id) === Number(own.contributor_id));
    const approved = [own, ...again].filter(said);
    if (!approved.length) { item.waiting = "the Editor-in-chief has not approved this idea"; continue; }
    const route = approved.map((s) => s.itinerary).find((r) => r != null);
    const title = String(own.title ?? "").replace(/\s+/g, " ").trim() || `Voyage ${id}`;
    let plan = planOpening(title, route);
    if (typeof plan === "string") { item.waiting = plan; continue; }
    Object.assign(item, { voyage: plan.voyage, stages: plan.stages.length });
    const twin = begun.get(first(id));
    if (twin !== undefined) { item.waiting = `project ${twin} already has this voyage, proposed twice`; continue; }
    if (left <= 0) { item.waiting = "the daily number of new voyages is reached"; continue; }
    if (opts.dryRun) { item.waiting = "dry run: would read its Wikipedia article, then open"; left--; begun.set(first(id), item.topic_id); continue; }
    const oriented = await orientVoyage(title, approved.map((s) => s.itinerary), { sb, read, now: deps.now });
    if (typeof oriented === "string") { item.waiting = oriented; continue; }
    item.orientation = oriented;
    plan = planOpening(title, route, oriented) as OpeningPlan;
    try {
      const r = await deps.rpc("editorial_open_voyage_draft", { p_topic_id: item.topic_id, p_voyage: plan.voyage, p_title: plan.title, p_stages: plan.stages, p_carta: deps.carta, p_kind: plan.kind, p_body: plan.body });
      if (r?.draft_id) { item.draft_id = Number(r.draft_id); left--; begun.set(first(id), item.topic_id); } else item.waiting = String(r?.error ?? "no answer").slice(0, 200);
    } catch (e: any) { item.waiting = String(e?.message ?? e).slice(0, 200); }
  }
  return out;
}
