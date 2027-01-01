/**
 * From an accepted voyage draft to one `new-voyage` submission (Magna Carta v0.12 section 5;
 * docs/AGENT_TASK_QUEUE.md, "stage drafts"). `compileVoyage` is pure; `submitAcceptedDrafts` does the I/O.
 *
 * It arranges what the Scribes wrote and the crew accepted, and adds nothing: a field nobody stated stays empty.
 * The submission waits in `human-review`; the Editor-in-chief rules, the Publisher publishes.
 */
import { contentFingerprint } from "./contentFingerprint";
import { QUOTE_WORD_CAP, quoteWords, stage0 } from "./gate";
import { spaceRoute, type SpaceStage } from "./spaceRoute";
import { factsOf, isParagraph, type DraftItem, type DraftPassage } from "./stageDraft";
import type { RpcFn, Sb } from "./taskDeliveryTool";

export type AcceptedPart = { contract: Record<string, any>; items: DraftItem[]; agent_key: string | null; model: string | null; contributor_id?: number };
export type VoyageInput = {
  draft_id: number; topic_id: number; voyage: string; title: string; carta: string; parts: AcceptedPart[];
  /** sha256 of each stored receipt, by consultation id. */
  receipts: Record<string, string>;
  review: { id: number; reviewer: string } | null;
  /** Handle of who proposed the voyage; the opening page's writer when nobody outside did. */
  ideator: string | null;
};
export type VoyageItem = { draft_id: number; voyage: string; submission_id?: number; problems?: string[]; payload?: any };

// A class whose licence version we cannot name is declared unknown, never guessed: Carta 3.2 then caps the excerpt.
export const licence = (rights: string | null) => (rights === "public_domain" ? "Public domain" : "unknown");
const fold = (s: unknown) => String(s ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
/** Cut to the gate's own count: whole words, or characters in scripts written without spaces. */
export function excerpt(p: DraftPassage): string {
  if (licence(p.rights_class) !== "unknown" || quoteWords(p.text) <= QUOTE_WORD_CAP) return p.text;
  const words = p.text.split(/\s+/).slice(0, QUOTE_WORD_CAP).join(" ");
  let chars = [...words];
  while (quoteWords(chars.join("")) > QUOTE_WORD_CAP) chars = chars.slice(0, -1);
  return chars.join("").trim();
}

export function compileVoyage(input: VoyageInput): { payload: any; problems: string[] } {
  const problems: string[] = [], references: any[] = [], refOf = new Map<string, string>();
  const refer = (p: DraftPassage): string => {
    const known = refOf.get(p.url);
    if (known) return known;
    const id = `source-${references.length + 1}`, receipt = input.receipts[String(p.consultation_id)];
    if (!receipt) problems.push(`the receipt of ${p.url} is missing`);
    references.push({ id, title: p.title ?? p.url, url: p.url, rights: licence(p.rights_class),
      receipt: { source_receipt_id: String(p.consultation_id), mcp_snapshot_sha256: receipt ?? "", source_response_sha256: p.source_response_sha256 } });
    refOf.set(p.url, id);
    return id;
  };
  const page = input.parts.find((p) => p.contract.part === "voyage");
  const stages = input.parts.filter((p) => p !== page).sort((a, b) => a.contract.waypoint_seq - b.contract.waypoint_seq);
  if (!page) return { payload: null, problems: ["the voyage has no opening page"] };
  const v = factsOf(page.items), opening = page.items.filter(isParagraph);

  // Every task of a draft carries the same kind and body: the database wrote them at the opening.
  const { voyage_kind: kind = "earth", voyage_body: body } = page.contract;
  const route = kind === "space" ? spaceRoute(stages.map((s) => factsOf(s.items) as unknown as SpaceStage)) : null;
  if (typeof route === "string") return { payload: null, problems: [route] };

  const waypoints = stages.map((s, i) => {
    const f = factsOf(s.items), prose = s.items.filter(isParagraph), passages = prose.flatMap((p) => p.passages);
    passages.forEach(refer);
    const names = [s.contract.place_historical, s.contract.place_modern].map(fold).filter(Boolean);
    const e = passages.find((p) => names.some((n) => fold(p.text).includes(n))) ?? passages[0];
    if (!e) problems.push(`stage ${s.contract.waypoint_seq} names no passage`);
    return { seq: s.contract.waypoint_seq, place_historical: s.contract.place_historical, place_modern: s.contract.place_modern ?? null,
      ...(route ? { r_au: route[i].r_au, theta_deg: route[i].theta_deg, is_flyby: route[i].is_flyby, date_note: route[i].note } : { latitude: f.latitude, longitude: f.longitude }),
      arrival_date: f.arrival_date, 
      // The atlas reads this as how sure the POSITION is: only a planet encounter in space can be certain.
      confidence: route && !route[i].is_flyby && f.confidence === "certain" ? "approximate" : f.confidence,
      claims: e ? [{ text: prose.map((p) => p.text).join("\n\n"), evidence: { source_url: e.url, source_title: e.title ?? e.url, license: licence(e.rights_class), excerpt: excerpt(e) } }] : [] };
  });
  const paragraphs = opening.map((p) => ({ text: p.text, citations: [...new Set(p.passages.map(refer))].map((ref) => ({ ref })) }));
  const agents = input.parts.map((p) => ({ role: "writer", agent_key: p.agent_key, version: null, model: p.model }))
    .filter((a, i, all) => all.findIndex((b) => b.agent_key === a.agent_key && b.model === a.model) === i).slice(0, 29);
  const payload = {
    meta: { type: "new-voyage", target_voyage: input.voyage, ideator: input.ideator ?? page.agent_key ?? "terraveler-newsroom", scribe_model: page.model ?? "undeclared", carta_version: input.carta },
    voyage: { slug: input.voyage, title: input.title, navigator: v.navigator, ships: v.ships ?? null, sponsor: v.sponsor ?? null,
      summary: opening[0]?.text ?? null, evidence_basis: v.evidence_basis, what_was_lost: v.what_was_lost,
      ...(kind !== "earth" && { kind }), ...(kind === "surface" && { body }) },
    waypoints, references, editorial: { title: input.title, paragraphs },
    provenance: { dossier: { topic_id: input.topic_id, pipeline_run_id: null, result_ids: [], content_sha256: null }, agents,
      reviews: input.review ? [{ task_id: `voyage-draft-review-${input.review.id}`, agent_key: input.review.reviewer, verdict: "accepted" }] : [],
      compiler: { name: "voyage-draft", version: "1" } },
  };
  return { payload, problems: [...problems, ...stage0(payload)] };
}

const ids = (xs: unknown[]) => [...new Set(xs.filter((x) => Number.isSafeInteger(Number(x)) && Number(x) > 0).map(Number))];
const rows = async (sb: Sb, path: string): Promise<any[]> => {
  const r = await sb("GET", path);
  if (!Array.isArray(r)) throw new Error("unreadable answer from the database");
  return r;
};

export async function readDraft(sb: Sb, d: any, carta: string): Promise<VoyageInput> {
  const tasks = await rows(sb, `editorial_gaps?draft_id=eq.${d.id}&task_type=eq.write_stage&select=contract,accepted_delivery_id&limit=50`);
  const deliveries = new Map((await rows(sb, `editorial_task_deliveries?id=in.(${ids(tasks.map((t) => t.accepted_delivery_id)).join(",") || 0})&select=id,contributor_id,declared_model,evidence,mcp_consultation_ids`)).map((x) => [Number(x.id), x]));
  if (!tasks.length || tasks.some((t) => !deliveries.has(Number(t.accepted_delivery_id)))) throw new Error("a stage has no accepted delivery");
  const all = [...deliveries.values()], people = ids(all.map((x) => x.contributor_id)).join(",");
  const keys = new Map((await rows(sb, `agent_accounts?contributor_id=in.(${people})&select=contributor_id,public_id`)).map((a) => [Number(a.contributor_id), String(a.public_id)]));
  const cids = [...new Set<string>(all.flatMap((x) => x.mcp_consultation_ids ?? []))], receipts: Record<string, string> = {};
  for (let i = 0; i < cids.length; i += 50)
    for (const r of await rows(sb, `editorial_mcp_consultations?id=in.(${cids.slice(i, i + 50).join(",")})&select=id,response_sha256`)) receipts[r.id] = String(r.response_sha256).toLowerCase();
  const [review] = await rows(sb, `editorial_voyage_draft_reviews?draft_id=eq.${d.id}&outcome=eq.accepted&order=id.desc&limit=1&select=id,reviewer_contributor_id`);
  const [reviewer] = review ? await rows(sb, `contributors?id=eq.${Number(review.reviewer_contributor_id)}&select=handle`) : [];
  const [proposer] = d.proposer_contributor_id ? await rows(sb, `contributors?id=eq.${Number(d.proposer_contributor_id)}&select=handle`) : [];
  return { draft_id: Number(d.id), ideator: proposer?.handle ?? null, topic_id: Number(d.topic_id), voyage: d.voyage, title: d.title, carta, receipts,
    review: review ? { id: Number(review.id), reviewer: String(reviewer?.handle ?? "") } : null,
    parts: tasks.map((t) => { const x = deliveries.get(Number(t.accepted_delivery_id)); return { contract: t.contract, items: x.evidence?.items ?? [], agent_key: keys.get(Number(x.contributor_id)) ?? null, model: x.declared_model ?? null, contributor_id: Number(x.contributor_id) }; }) };
}

/** A draft with no topic is the page of a figure, and lib/figurePage.ts sends it.
 * Every accepted draft not yet sent (or the one named) becomes a submission. One that cannot is reported each round, never dropped. */
export async function submitAcceptedDrafts(deps: { sb: Sb; rpc: RpcFn; carta: string }, opts: { draftId?: number; dryRun?: boolean } = {}): Promise<VoyageItem[]> {
  const out: VoyageItem[] = [];
  const drafts = await rows(deps.sb, `editorial_voyage_drafts?state=eq.accepted&submission_id=is.null&topic_id=not.is.null${opts.draftId ? `&id=eq.${opts.draftId}` : ""}&order=id.asc&limit=50&select=id,topic_id,voyage,title,proposer_contributor_id`);
  for (const d of drafts) {
    const item: VoyageItem = { draft_id: Number(d.id), voyage: d.voyage };
    out.push(item);
    try {
      const { payload, problems } = compileVoyage(await readDraft(deps.sb, d, deps.carta));
      if (problems.length) { item.problems = problems.slice(0, 20); continue; }
      item.payload = payload;
      if (opts.dryRun) continue;
      const r = await deps.rpc("editorial_submit_voyage_draft", { p_draft_id: item.draft_id, p_payload: payload, p_fingerprint: contentFingerprint("new-voyage", payload), p_carta: deps.carta });
      if (!r?.submission_id) item.problems = [String(r?.error ?? "no answer").slice(0, 200)]; else item.submission_id = Number(r.submission_id);
    } catch (e: any) { item.problems = [String(e?.message ?? e).slice(0, 200)]; }
  }
  return out;
}
