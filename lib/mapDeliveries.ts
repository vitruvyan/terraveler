/**
 * Maps waiting for the Editor-in-chief: recording a delivery, reading it, answering it (supabase/map_deliveries.sql).
 *
 * The author's words travel as data. A manifest is stored only after checkMapPackage passed it, which is what makes it
 * safe to draw on a page; the pictures are read again from the commit and shown only if their hash is the recorded one.
 */
import { checkMapDelivery, readMapPicture, type MapFile } from "@/lib/mapDelivery";
import { LINKED_WORLDS } from "@/lib/worldRepo";
import type { MapManifest, MapPicture, MapStop } from "@/lib/mapPackage";
import { mapLetter, readDecision, type MapAnswer, type MapCase, type MapDecision, type MapKind, type MapLetter } from "@/lib/mapQuestions";

type Read = (method: string, path: string) => Promise<any>;
type Rpc = (name: string, args: Record<string, unknown>) => Promise<any>;
export type MapStatus = "waiting" | "replaced" | "changes" | "accepted" | "rejected";

export interface MapDelivery {
  id: number; /** Null for a map found in our own repository (lib/worldSync.ts), which the fields at the end describe. */ contributor_id: number | null; world: string; title: string; kind: MapKind; shared: boolean;
  repo: string; commit_sha: string; folder: string; manifest: MapManifest; files: MapFile[];
  status: MapStatus; answers: MapAnswer[]; reason: string; created_at: string; decided_at: string | null;
  pull: number | null; pull_author: string | null; head_sha: string | null; tree_sha: string | null; looked_id: number | null;
}

/** Worlds several people draw in one repository. Empty until the Editor-in-chief opens the first. */
export const SHARED_WORLDS: ReadonlySet<string> = new Set<string>();

const REFUSED: Record<string, string> = {
  inactive: "This contributor is not active, so it cannot deliver a map.",
  taken: "Somebody else is already drawing this world. Choose another slug only if it is a different world.",
  rejected_before: "The editor rejected your map of this world. Read why with get_my_maps, and propose another world.",
  first_stop_first: "Send one stop first, with sample: true. Paint the rest once the editor has accepted it.",
  too_many_waiting: "Two of your maps are already waiting for the editor. Send this one when the first has an answer.",
};

/** Checks a commit and, if it is sound, puts it in front of the editor. */
export async function submitMap(
  by: { id: number; rank: string; /** Whether the editor said yes to this world (lib/worldProposal.ts). */ refused: (world: string) => Promise<string | null> }, d: { repo: string; commit: string; path?: string; sample?: boolean },
  rpc: Rpc, { fetchImpl = fetch, fault, shared = SHARED_WORLDS }: { fetchImpl?: typeof fetch; fault?: (b: Uint8Array) => Promise<string | null>; shared?: ReadonlySet<string> } = {},
): Promise<{ error: string } | { check: Extract<Awaited<ReturnType<typeof checkMapDelivery>>, { ok: boolean }> } | { id: number; status: MapStatus; already: boolean; kind: MapKind }> {
  const keep: { manifest?: unknown; files: MapFile[] } = { files: [] };
  const check = await checkMapDelivery(d, fetchImpl, { ...(fault && { fault }), keep });
  if ("error" in check) return check;
  if (!check.ok) return { check };
  if (LINKED_WORLDS.includes((keep.manifest as MapManifest).slug)) return { error: "This world is painted by several people in one repository of its own. Propose your stop there, or choose another world." };
  const m = keep.manifest as MapManifest, open = shared.has(m.slug);
  if (!open && by.rank === "cabin-boy") return { error: "Drawing a world needs one accepted delivery first, on any voyage of the atlas. list_tasks shows what is open." };
  const refusal = open ? null : await by.refused(m.slug);
  if (refusal) return { error: refusal };
  const kind: MapKind = d.sample ? "sample" : "whole";
  const r = await rpc("submit_map_delivery", {
    p_contributor_id: by.id, p_world: m.slug, p_title: m.title, p_kind: kind, p_shared: open,
    // One spelling for one place, or the same commit could be sent twice.
    p_repo: d.repo.replace(/\/$/, "").replace(/\.git$/, ""), p_commit: d.commit, p_folder: (d.path ?? "").replace(/^\/+|\/+$/g, ""),
    p_manifest: m, p_files: [...keep.files].sort((a, b) => a.path.localeCompare(b.path)),
  });
  if (r?.error) return { error: REFUSED[r.error] ?? `The delivery was refused (${r.error}).` };
  if (!r?.id) throw new Error("submit_map_delivery gave no id");
  return { id: Number(r.id), status: r.status, already: r.already === true, kind };
}

const FIELDS = "id,contributor_id,world,title,kind,shared,repo,commit_sha,folder,manifest,files,status,answers,reason,created_at,decided_at,pull,pull_author,head_sha,tree_sha,looked_id";
/** The migration has not been applied yet. */
export const NO_TABLE = /backend 404\b|42P01|PGRST205/;

export async function readMapDelivery(id: number, read: Read): Promise<MapDelivery | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return (await read("GET", `map_deliveries?id=eq.${id}&select=${FIELDS}`))?.[0] ?? null;
}

/** The version the editor last saw of this world: by the same author, or by anybody on a shared one. */
export async function previousDelivery(d: MapDelivery, read: Read): Promise<Pick<MapDelivery, "id" | "status" | "answers" | "manifest" | "files"> | null> {
  // In our repository several proposals wait side by side: what counts is the map readers see.
  if (d.tree_sha) return (await read("GET", `world_versions?world=eq.${d.world}&select=map_deliveries(id,status,answers,manifest,files)&order=id.desc&limit=1`))?.[0]?.map_deliveries ?? null;
  const mine = d.shared ? "&status=eq.accepted" : `&contributor_id=eq.${d.contributor_id}&status=in.(accepted,changes)`;
  return (await read("GET", `map_deliveries?world=eq.${d.world}&id=lt.${d.id}${mine}&select=id,status,answers,manifest,files&order=id.desc&limit=1`))?.[0] ?? null;
}

export interface WaitingMap { id: number; title: string; kind: MapKind; created_at: string; handle: string | null; /** Which of several maps of the same world this is. */ from: string | null; /** An earlier version of this proposal was opened in the Desk. */ seen: boolean }
/** Whether the site shows an accepted map from its author's own repository. Asked apart: its column is newer than the table. */
export const isWithdrawn = async (id: number, read: Read): Promise<boolean> => !!(await read("GET", `map_deliveries?id=eq.${id}&select=withdrawn_at`))?.[0]?.withdrawn_at;
/** What waits for the editor, oldest first. Before the migration there is nothing to wait. */
export async function waitingMaps(read: Read): Promise<WaitingMap[]> {
  try {
    const rows = await read("GET", "map_deliveries?status=eq.waiting&select=id,title,kind,created_at,pull,pull_author,looked_id,tree_sha,contributors(handle)&order=id.asc&limit=200");
    return (rows ?? []).map((r: any) => ({ id: r.id, title: r.title, kind: r.kind, created_at: r.created_at, seen: !!r.looked_id, from: r.pull ? `proposal ${r.pull}` : r.tree_sha ? "found in the repository" : null,
      handle: r.contributors?.handle ?? (r.pull ? `proposal ${r.pull} by ${r.pull_author ?? "somebody"}` : r.tree_sha ? "found in the repository" : null) }));
  } catch (e) { if (NO_TABLE.test(String(e))) return []; throw e; }
}

export const caseOf = (d: Pick<MapDelivery, "kind" | "shared" | "manifest">): MapCase => ({ kind: d.kind, shared: d.shared, sheet: d.manifest.layout === "sheet" });
const nameOf = (m: MapManifest) => (id: string) => m.stops.find((s) => s.id === id)?.name ?? id;
export function letterOf(d: Pick<MapDelivery, "status" | "answers" | "reason" | "kind" | "shared" | "manifest">): MapLetter | null {
  if (d.status === "waiting" || d.status === "replaced") return null;
  return mapLetter({ verdict: d.status, answers: d.answers, reason: d.reason } as MapDecision, caseOf(d), nameOf(d.manifest));
}

/** An author's own maps, newest first, each with the editor's letter. */
export async function myMaps(contributorId: number, read: Read) {
  const rows: MapDelivery[] = await read("GET", `map_deliveries?contributor_id=eq.${contributorId}&select=${FIELDS}&order=id.desc&limit=20`) ?? [];
  return rows.map((d) => ({ id: d.id, world: d.world, title: d.title, kind: d.kind, commit: d.commit_sha, status: d.status,
    sent_at: d.created_at, answered_at: d.decided_at, editor: letterOf(d) }));
}

/** One stop as the Desk shows it. On a sheet every stop shares the one picture. */
export interface StopView { id: string; n: number; name: string; place: string; by: string; made_with: string; picture: MapPicture; quotation?: MapStop["quotation"]; /** Where the verse can be checked. */ edition?: MapManifest["texts"][number]; /** And its translation. */ translation?: MapManifest["texts"][number]; name_english?: string; figures: { name: string; note: string }[]; marks: { name: string; x: number; y: number }[]; change: "new" | "changed" | null }
/** The same content gives the same text, whatever the order of its keys. */
const plain = (v: unknown): string => JSON.stringify(v, (_k, x) => x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x);
export function stopViews(d: Pick<MapDelivery, "manifest" | "files">, before: Pick<MapDelivery, "manifest" | "files"> | null): StopView[] {
  const m = d.manifest, old = new Map(before?.manifest.stops.map((s) => [s.id, s]));
  const hash = (x: Pick<MapDelivery, "files">, p?: MapPicture) => x.files.find((f) => f.path === p?.file)?.sha256;
  return m.stops.map((s, i) => {
    const picture = (m.layout === "sheet" ? m.image : s.image)!, was = old.get(s.id);
    // Its number may move when a stop is added before it: that alone is not a change to look at.
    const shown = before?.manifest.layout === "sheet" ? before.manifest.image : was?.image;
    const same = was && before && hash(d, picture) === hash(before, shown) &&
      plain({ ...was, seq: 0, image: { ...shown, file: "" } }) === plain({ ...s, seq: 0, image: { ...picture, file: "" } });
    return { id: s.id, n: i + 1, name: s.name, place: [s.where, s.locus].filter(Boolean).join(", "), by: s.drawn_by?.name ?? m.author.name, made_with: s.drawn_by?.made_with ?? m.made_with, picture,
      quotation: s.quotation, edition: m.texts.find((t) => t.id === s.quotation?.original_from), translation: m.texts.find((t) => t.id === s.quotation?.english_from), name_english: s.name_english,
      figures: (s.figures ?? []).map((f) => ({ name: f.name, note: [f.subtitle, f.locus].filter(Boolean).join(", ") })), marks: [...(m.layout === "sheet" && s.pointer ? [{ name: s.name, x: s.pointer.x, y: s.pointer.y }] : []), ...(s.figures ?? []).map((f) => ({ name: f.name, x: f.pointer.x, y: f.pointer.y }))],
      change: !before ? null : !was ? "new" : same ? null : "changed" };
  });
}
/** What a reader can read that is not the same, in words: who made it, its licence, its sources, and the names at each stop. */
export interface WordChange { where: string; was: string; now: string }
export function wordChanges(d: Pick<MapDelivery, "manifest">, before: Pick<MapDelivery, "manifest"> | null): WordChange[] {
  if (!before) return [];
  const SKIP = new Set(["image", "file", "seq", "areas", "pointer", "centre", "phone_crop", "format", "slug", "id"]);
  const words = (m: MapManifest) => {
    const out = new Map<string, string>();
    const walk = (v: unknown, at: string[]) => {
      // Lists of lines read as one text; lists of things are told apart by their id, or by their place.
      if (Array.isArray(v) && v.every((x) => typeof x !== "object")) { if (v.length) out.set(at.join(", "), v.join(" / ")); }
      else if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...at.slice(0, at.length - 1), x?.name ?? x?.id ?? `${at.at(-1)} ${i + 1}`]));
      else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (!SKIP.has(k)) walk(x, [...at, k.replace(/_/g, " ")]); }
      else if (v !== undefined && v !== null && v !== "") out.set(at.join(", "), String(v));
    };
    walk(m, []);
    for (const s of m.stops) if (s.image?.alt) out.set(`${s.name}, what the picture shows`, s.image.alt);
    return out;
  };
  const was = words(before.manifest), now = words(d.manifest);
  // The author, the licence and the sources first: they speak for the whole map.
  const ofStop = (where: string) => [...d.manifest.stops, ...before.manifest.stops].some((x) => where.startsWith(`${x.name}, `)) ? 1 : 0;
  return [...new Set([...was.keys(), ...now.keys()])].sort((a, b) => ofStop(a) - ofStop(b)).filter((k) => was.get(k) !== now.get(k)).map((where) => ({ where, was: was.get(where) ?? "", now: now.get(where) ?? "" }));
}
/** Stops of the version before that this one no longer has. On a shared map they may be somebody else's. */
export const missingStops = (d: Pick<MapDelivery, "manifest">, before: Pick<MapDelivery, "manifest"> | null): string[] =>
  (before?.manifest.stops ?? []).filter((s) => !d.manifest.stops.some((t) => t.id === s.id)).map((s) => s.name);

const PART = 500_000;
const DECIDE: Record<string, string> = {
  closed: "This map has already been answered, or its author has sent a newer version. Nothing was changed.",
  pictures_missing: "The copy of the pictures is not complete, so the map was not accepted. Try again.",
  unknown: "This map is not on record.",
};

/** The editor's answer. A whole map is copied before it is accepted: the yes and the copy arrive together, or not at all. */
export async function decideMap(id: number, raw: unknown, read: Read, rpc: Rpc, fetchImpl: typeof fetch = fetch): Promise<{ ok: true; status: MapStatus } | { ok: false; status: number; error: string }> {
  const d = await readMapDelivery(id, read);
  if (!d) return { ok: false, status: 404, error: DECIDE.unknown };
  if (d.status !== "waiting") return { ok: false, status: 409, error: DECIDE.closed };
  const decision = readDecision(raw, caseOf(d), d.manifest.stops.map((s) => s.id));
  if (typeof decision === "string") return { ok: false, status: 400, error: decision };
  if (decision.verdict === "accepted" && d.kind === "whole") {
    const queue = [...d.files];
    let lost: string | null = null;
    const copy = async () => {
      for (let f = queue.shift(); f && !lost; f = queue.shift()) {
        const bytes = await readMapPicture({ repo: d.repo, commit: d.commit_sha, path: d.folder }, f, fetchImpl);
        if (!bytes) { lost ??= f.path; return; }
        for (let part = 0; part * PART < bytes.length; part++) {
          const r = await rpc("keep_map_picture", { p_id: id, p_path: f.path, p_part: part, p_base64: Buffer.from(bytes.subarray(part * PART, (part + 1) * PART)).toString("base64") });
          if (r?.error) { lost ??= f.path; return; }
        }
      }
    };
    await Promise.all([copy(), copy(), copy()]);
    if (lost) return { ok: false, status: 502, error: `${lost} could not be copied from the author's repository, so the map was not accepted. Try again; if it happens twice, the repository may be gone.` };
  }
  const r = await rpc("decide_map_delivery", { p_id: id, p_verdict: decision.verdict, p_answers: decision.answers, p_reason: decision.reason });
  if (r?.error) return { ok: false, status: 409, error: DECIDE[r.error] ?? "The answer was not recorded." };
  return { ok: true, status: r.status };
}
