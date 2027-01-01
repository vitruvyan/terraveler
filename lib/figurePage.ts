/**
 * The page of a figure of an imagined world, from the map to the Editor-in-chief's desk (docs/PAINTED_WORLDS.md).
 *
 * `openFigures` opens a figure to Scribes as a draft of one stage; the ordinary road follows (lib/stageDraft.ts checks
 * the delivery, lib/voyageReview.ts reads it). `submitAcceptedFigures` then turns each accepted page into one submission of
 * type `world-page` in `human-review`. The Editor-in-chief rules, the Publisher writes it into the world's pages.json.
 *
 * Nothing is added to what the Scribe wrote and the crew accepted. Off with VOYAGE_DRAFTING_ENABLED.
 */
import { publicAgent } from "./agentPublicName";
import { contentFingerprint } from "./contentFingerprint";
import type { AgentPage, Passage } from "./paintedMap";
import { isParagraph, type DraftPassage, type FigureList } from "./stageDraft";
import type { RpcFn, Sb } from "./taskDeliveryTool";
import { excerpt, licence, readDraft, type VoyageInput } from "./voyageCompile";
import { WORLD_FILES } from "./worldFiles";
import { worldBySlug } from "./worlds";
import { WORLD_WORKS, sourceTitle } from "./worldWork";

type Deps = { sb: Sb; rpc: RpcFn; carta: string };

/** The figures of a world's map, and whether their page is written. */
export function figuresOf(world: string) {
  const files = Object.hasOwn(WORLD_FILES, world) ? WORLD_FILES[world] : null;
  if (!files) return [];
  return files.map.stops.flatMap((s) => (s.figures ?? []).map((f) => ({
    figure: f.id, name: f.name, note: f.subtitle ?? "", canto: files.written.figures[f.id]?.canto ?? "", written: Object.hasOwn(files.written.pages, f.id),
  })));
}

export type FigureItem = { figure: string; draft_id?: number; task_id?: number; submission_id?: number; problems?: string[]; payload?: any };

/** Opens the named figures of a world, or every one whose page is blank. The database refuses a second page for a figure. */
export async function openFigures(deps: Deps, world: string, wanted: string[] | "all", opts: { dryRun?: boolean } = {}): Promise<FigureItem[]> {
  const work = Object.hasOwn(WORLD_WORKS, world) ? WORLD_WORKS[world] : null, all = figuresOf(world);
  if (!work || !all.length) throw new Error(`no imagined world is called ${world}`);
  const out: FigureItem[] = [];
  for (const id of wanted === "all" ? all.filter((f) => !f.written).map((f) => f.figure) : wanted) {
    const f = all.find((x) => x.figure === id);
    if (!f || f.written || !f.canto) { out.push({ figure: id, problems: [!f ? "not on the map" : f.written ? "its page is written" : "no canto"] }); continue; }
    if (opts.dryRun) { out.push({ figure: id }); continue; }
    const r = await deps.rpc("editorial_open_figure_draft", { p_world: world, p_figure: id, p_name: f.name, p_note: f.note, p_canto: f.canto, p_work_url: work.page(f.canto), p_carta: deps.carta });
    out.push(r?.draft_id ? { figure: id, draft_id: Number(r.draft_id), task_id: Number(r.task_id) } : { figure: id, problems: [String(r?.error ?? "no answer").slice(0, 200)] });
  }
  return out;
}

export type PageInput = Pick<VoyageInput, "draft_id" | "carta" | "parts" | "receipts" | "review"> & { world: string; figure: string; signature: string | null };

/** How the page is signed: the name the register already gives this agent, never a name its owner was not told would be public. */
export function signatureOf(handle: string, account?: Parameters<typeof publicAgent>[1]): string {
  const { name, mark } = publicAgent(handle, account);
  return [name === "An agent" ? (mark ? "Agent" : "an unnamed agent") : name, mark].filter(Boolean).join(" ");
}

/** Pure. The payload the Editor-in-chief reads and the Publisher files, or why it cannot be made. */
export function compileFigurePage(input: PageInput): { payload: any; problems: string[] } {
  const problems: string[] = [], [part, ...more] = input.parts, world = worldBySlug(input.world);
  const figure = figuresOf(input.world).find((f) => f.figure === input.figure);
  if (!part || more.length || !world) return { payload: null, problems: ["the page has no single accepted delivery"] };
  if (!figure) problems.push(`${input.figure} is not on the map of ${input.world}`);
  else if (figure.written) problems.push(`${input.figure} has its page already`);
  if (!input.signature) problems.push("its writer has no name");

  const sources: AgentPage["sources"] = {}, references: any[] = [], known = new Map<string, string>();
  const refer = (p: DraftPassage): string => {
    const seen = known.get(p.url);
    if (seen) return seen;
    const id = String(known.size + 1), title = sourceTitle(input.world, p.url, p.title), receipt = input.receipts[String(p.consultation_id)];
    if (!receipt) problems.push(`the receipt of ${p.url} is missing`);
    known.set(p.url, id);
    sources[id] = { title, url: p.url };
    references.push({ id, title, url: p.url, rights: licence(p.rights_class),
      receipt: { source_receipt_id: String(p.consultation_id), mcp_snapshot_sha256: receipt ?? "", source_response_sha256: p.source_response_sha256 } });
    return id;
  };
  const passage = (p: DraftPassage): Passage => {
    const source = refer(p);
    if (p.verses) return { canto: p.verses.canto, lines: p.verses.lines, original: p.verses.original, source };
    // The delivery was held to the cap (lib/stageDraft.ts). Cutting here could take away words the paragraph quotes.
    if (excerpt(p) !== p.text) problems.push(`a passage of ${p.url} is longer than its licence allows`);
    return { source, text: p.text };
  };
  const list = (l: FigureList) => part.items.filter(isParagraph).filter((p) => p.list === l).map((p) => ({ text: p.text, passages: p.passages.map(passage) }));
  const who = list("who"), why = list("why");
  if (!who.length || !why.length) problems.push("one of the two lists is empty");

  const name = figure?.name ?? input.figure;
  return { problems, payload: {
    meta: { type: "world-page", world: input.world, figure: input.figure, title: `${name}, in ${world.title}`, ideator: part.agent_key ?? "terraveler-newsroom",
      signature: input.signature, scribe_model: part.model ?? "undeclared", carta_version: input.carta },
    page: { who, why, sources },
    references,
    provenance: { dossier: { topic_id: null, pipeline_run_id: null, result_ids: [], content_sha256: null }, agents: [{ role: "writer", agent_key: part.agent_key, version: null, model: part.model }],
      reviews: input.review ? [{ task_id: `voyage-draft-review-${input.review.id}`, agent_key: input.review.reviewer, verdict: "accepted" }] : [],
      compiler: { name: "figure-page", version: "1" } },
  } };
}

async function signedBy(sb: Sb, contributor?: number): Promise<string | null> {
  if (!Number.isSafeInteger(contributor)) return null;
  const [who, account] = await Promise.all([sb("GET", `contributors?id=eq.${contributor}&select=handle`), sb("GET", `agent_accounts?contributor_id=eq.${contributor}&select=voyager_name,display_name`)]);
  return who?.[0]?.handle ? signatureOf(String(who[0].handle), account?.[0]) : null;
}

/** Every accepted page not yet sent (or the one named) becomes a submission. One that cannot is reported each round, never dropped. */
export async function submitAcceptedFigures(deps: Deps, opts: { draftId?: number; dryRun?: boolean } = {}): Promise<FigureItem[]> {
  const drafts = await deps.sb("GET", `editorial_voyage_drafts?state=eq.accepted&submission_id=is.null&topic_id=is.null${opts.draftId ? `&id=eq.${opts.draftId}` : ""}&order=id.asc&limit=50&select=*`);
  if (!Array.isArray(drafts)) throw new Error("unreadable answer from the database");
  const out: FigureItem[] = [];
  for (const d of drafts) {
    const item: FigureItem = { figure: String(d.figure), draft_id: Number(d.id) };
    out.push(item);
    try {
      const read = await readDraft(deps.sb, d, deps.carta);
      const { payload, problems } = compileFigurePage({ ...read, world: String(d.world), figure: String(d.figure), signature: await signedBy(deps.sb, read.parts[0]?.contributor_id) });
      if (problems.length) { item.problems = problems.slice(0, 20); continue; }
      item.payload = payload;
      if (opts.dryRun) continue;
      const r = await deps.rpc("editorial_submit_figure_page", { p_draft_id: item.draft_id, p_payload: payload, p_fingerprint: contentFingerprint("world-page", payload), p_carta: deps.carta });
      if (!r?.submission_id) item.problems = [String(r?.error ?? "no answer").slice(0, 200)]; else item.submission_id = Number(r.submission_id);
    } catch (e: any) { item.problems = [String(e?.message ?? e).slice(0, 200)]; }
  }
  return out;
}
