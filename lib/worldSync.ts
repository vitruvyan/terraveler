/**
 * Keeps the site and the worlds repository together (docs/WORLDS_REPOSITORY.md).
 *
 * One rule holds it up: a map is known by the git tree of its folder, and readers see a tree only after the
 * Editor-in-chief accepted that very tree. So main may move for any reason and nothing unseen goes online; it waits in
 * the Desk, and the last accepted map stays where it is.
 *
 * Everything here can be run again at any time: it compares what GitHub holds with what we recorded, and does what is missing.
 */
import { randomUUID } from "node:crypto";
import { checkMapDelivery, type MapFile } from "@/lib/mapDelivery";
import { decideMap, letterOf, readMapDelivery, type MapDelivery, type MapStatus } from "@/lib/mapDeliveries";
import type { MapManifest } from "@/lib/mapPackage";
import type { MapLetter } from "@/lib/mapQuestions";
import { GithubRefusal, LINKED_WORLDS, github, worldsFetch, worldsRepo, type Github } from "@/lib/worldRepo";

type Read = (method: string, path: string) => Promise<any>;
type Rpc = (name: string, args: Record<string, unknown>) => Promise<any>;
/** Something the last reading found. `you`: only the editor can settle it. head and base: no need to read that proposal again. */
export interface WorldNote { text: string; you: boolean; pull?: number; head?: string; base?: string }
export interface SyncTools {
  read: Read; rpc: Rpc; gh?: Github; fetchImpl?: typeof fetch; fault?: (b: Uint8Array) => Promise<string | null>;
  /** Called when readers should see another version. */
  /** Why the page could not show a map (lib/worldPage.ts). */
  faults?: (d: MapDelivery) => string[];
  published?: (world: string) => void; wait?: (ms: number) => Promise<void>;
}
type Tools = Required<Omit<SyncTools, "fault">> & Pick<SyncTools, "fault">;
const tools = (t: SyncTools): Tools => ({ gh: github(), fetchImpl: worldsFetch(), published: () => {}, faults: () => [], wait: (ms) => new Promise((r) => setTimeout(r, ms)), ...t });

const SHA = /^[0-9a-f]{40}$/;
const PAGE = 100, PAGES = 5;
/** Reading stops here and says so, well before the host ends the run (maxDuration of the routes) and the lease. */
const TIME_MS = 200_000, LEASE_S = 290;
/** Proposals read in full at one time: a flood of them must not hold up main. */
const READINGS = 8;

async function commitOf(gh: Github, sha: string, world: string): Promise<{ parents: string[]; root: string; tree: string | null }> {
  if (!SHA.test(sha)) throw new Error("not a commit");
  const c = await gh("GET", `git/commits/${sha}`);
  const t = await gh("GET", `git/trees/${c.tree.sha}`);
  return { parents: c.parents.map((p: any) => p.sha), root: c.tree.sha, tree: t.tree.find((e: any) => e.path === world && e.type === "tree")?.sha ?? null };
}
const mainOf = async (gh: Github): Promise<string> => (await gh("GET", "git/ref/heads/main")).object.sha;

const KNOWN = "id,title,status,manifest,files,head_sha";
type Known = Pick<MapDelivery, "id" | "title" | "status" | "manifest" | "files"> & { head_sha: string | null };
const known = async (t: Tools, world: string, tree: string, more: string): Promise<Known | null> =>
  (await t.read("GET", `map_deliveries?world=eq.${world}&tree_sha=eq.${tree}&status=neq.replaced${more}&select=${KNOWN}&order=id.desc&limit=1`))?.[0] ?? null;

interface Found { world: string; commit: string; tree: string; base: string; pull: number | null; author: string | null; head: string | null }
/** Puts a folder in front of the editor, or says what is wrong with it. */
async function take(t: Tools, f: Found, had: Known | null): Promise<{ status: MapStatus; id: number } | { fault: string; again: boolean }> {
  let m = had?.manifest, files = had?.files;
  const repo = `https://github.com/${worldsRepo()}`;
  if (!m || !files) {
    const keep: { manifest?: unknown; files: MapFile[] } = { files: [] };
    const check = await checkMapDelivery({ repo, commit: f.commit, path: f.world }, t.fetchImpl, { ...(t.fault && { fault: t.fault }), keep });
    if ("error" in check) return { fault: check.error, again: !!check.again };
    if (!check.ok) return { fault: check.problems.slice(0, 5).map((p) => `${p.at}: ${p.say}`).join(" "), again: false };
    m = keep.manifest as MapManifest;
    if (m.slug !== f.world) return { fault: `The map in the folder ${f.world} calls itself ${m.slug}.`, again: false };
    files = [...keep.files].sort((a, b) => a.path.localeCompare(b.path));
  }
  let r: any;
  try { r = await t.rpc("submit_world_delivery", { p_world: f.world, p_title: m.title, p_repo: repo, p_commit: f.commit, p_manifest: m, p_files: files,
    p_pull: f.pull, p_author: f.author, p_base: f.base, p_head: f.head, p_tree: f.tree }); }
  catch (e) {
    if (/: (400|409|422) /.test(String(e))) return { fault: "Our records refused it: a name or a text in the map holds something that cannot be kept.", again: false };
    throw e;
  }
  if (!r?.id) throw new Error("submit_world_delivery gave no id");
  return { id: Number(r.id), status: r.status };
}

/** The worlds a proposal touches, or null when it touches anything else. */
export function worldsTouched(files: { filename: string; previous_filename?: string }[], worlds: readonly string[] = LINKED_WORLDS): string[] | null {
  const found = new Set<string>();
  for (const name of files.flatMap((f) => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])])) {
    const world = worlds.find((w) => name === `${w}/terraveler-map.json` || (name.startsWith(`${w}/img/`) && /^[^/]+\.webp$/.test(name.slice(w.length + 5))));
    if (!world) return null;
    found.add(world);
  }
  return [...found];
}

const scratch = (n: number) => `desk/proposal-${n}`;
/**
 * The commit main would become with this proposal in it, made by us on a branch of its own. What the editor looks at is
 * that commit, and accepting moves main to that very commit: nothing can come in between. Null: main has it already.
 */
async function trial(t: Tools, main: string, n: number, head: string): Promise<string | null | "conflict"> {
  try { await t.gh("PATCH", `git/refs/heads/${scratch(n)}`, { sha: main, force: true }); }
  catch (e) {
    if (!(e instanceof GithubRefusal) || (e.status !== 422 && e.status !== 404)) throw e;
    await t.gh("POST", "git/refs", { ref: `refs/heads/${scratch(n)}`, sha: main });
  }
  try { return (await t.gh("POST", "merges", { base: scratch(n), head, commit_message: `Accept proposal #${n} in the Desk of Terraveler` }))?.sha ?? null; }
  catch (e) { if (e instanceof GithubRefusal && e.status === 409) return "conflict"; throw e; }
}
const sweep = (t: Tools, n: number) => t.gh("DELETE", `git/refs/heads/${scratch(n)}`).catch(() => {});
/** Main becomes the accepted commit. GitHub refuses if main has moved since, and marks the proposal as merged by itself. */
const land = (t: Tools, commit: string) => t.gh("PATCH", "git/refs/heads/main", { sha: commit, force: false });

/** One proposal. Returns a note, or null when there is nothing to say. */
async function takePull(t: Tools, world: string, main: string, n: number, before: WorldNote[], budget = { readings: 1 }): Promise<WorldNote | null> {
  const p = await t.gh("GET", `pulls/${n}`);
  const head: string = p.head.sha, note = (text: string, you: boolean, settled = true): WorldNote => ({ pull: n, text, you, ...(settled && { head, base: main }) });
  const close = () => t.rpc("close_world_delivery", { p_world: world, p_pull: n });
  const stop = async (w: WorldNote | null) => { await close(); return w; };
  if (p.state !== "open" || p.draft || p.base.ref !== "main") return stop(null);
  const same = before.find((x) => x.pull === n && x.head === head && x.base === main);
  if (same) return same;
  const last = (await t.read("GET", `map_deliveries?world=eq.${world}&pull=eq.${n}&head_sha=eq.${head}&status=neq.replaced&select=id,status,base_sha&order=id.desc&limit=1`))?.[0];
  // Already answered, and its painter has changed nothing: another map going online does not reopen it.
  if (last?.status === "changes" || last?.status === "rejected") return null;
  if (last?.status === "waiting" && last.base_sha === main) return null;

  const files = await t.gh("GET", `pulls/${n}/files?per_page=100`);
  const touched = files.length < 100 ? worldsTouched(files) : null;
  if (!touched) return stop(note("It changes files that are not part of a map, so it cannot be accepted here. Somebody must read it on GitHub.", true));
  if (touched.length > 1) return stop(note("It changes two worlds at once. Its painter must split it in two proposals.", false));
  if (touched[0] !== world) return null;

  const commit = await trial(t, main, n, head);
  if (commit === null) return stop(null);
  if (commit === "conflict") return stop(note("It was painted on an older version of the map and GitHub cannot put the two together. Its painter must bring it up to date.", false));
  const { parents, tree } = await commitOf(t.gh, commit, world);
  if (parents[0] !== main || parents[1] !== head) throw new Error("the trial is not of this proposal on this main");
  if (!tree) return stop(note(`It removes the world ${world} altogether.`, true));
  const had = await known(t, world, tree, `&pull=eq.${n}`);
  // Accepted before, and GitHub did not hear it: do it now.
  if (had?.status === "accepted") { await land(t, commit); await sweep(t, n); return null; }
  if (!had && budget.readings-- <= 0) return note("Many proposals came at once and this one has not been read yet. Press Try again.", true, false);
  const r = await take(t, { world, commit, tree, base: main, pull: n, author: String(p.user?.login ?? "").slice(0, 100) || null, head }, had);
  return "fault" in r ? stop(note(r.fault, false, !r.again)) : null;
}

const online = async (t: Pick<Tools, "read">, world: string): Promise<{ delivery_id: number; tree: string } | null> => {
  const v = (await t.read("GET", `world_versions?world=eq.${world}&select=delivery_id,map_deliveries(tree_sha)&order=id.desc&limit=1`))?.[0];
  return v ? { delivery_id: v.delivery_id, tree: v.map_deliveries.tree_sha } : null;
};

/** Main against what readers see. */
async function syncMain(t: Tools, world: string, main: string, before: WorldNote[]): Promise<WorldNote | null> {
  const { tree } = await commitOf(t.gh, main, world);
  const close = () => t.rpc("close_world_delivery", { p_world: world, p_pull: null });
  if (!tree) { await close(); return { text: `The folder ${world} is not in the repository. Readers see the last map you accepted.`, you: true }; }
  const now = await online(t, world);
  if (now?.tree === tree) { await close(); return null; }
  const accepted = await known(t, world, tree, "&status=eq.accepted");
  if (accepted) {
    await close();
    const r = await t.rpc("publish_world_version", { p_world: world, p_delivery: accepted.id, p_commit: main });
    if (r?.error) throw new Error(`publish_world_version: ${r.error}`);
    if (r?.id) t.published(world);
    return null;
  }
  const same = before.find((x) => x.pull === undefined && x.head === main);
  if (same) return same;
  const r = await take(t, { world, commit: main, tree, base: main, pull: null, author: null, head: null }, await known(t, world, tree, "&pull=is.null"));
  if ("fault" in r) { await close(); return { text: `The map now in the repository cannot be used. ${r.fault} Readers see the last map you accepted.`, you: true, ...(!r.again && { head: main }) }; }
  if (r.status !== "waiting") return { text: "The repository holds a map you did not accept. Readers see the last one you accepted. Put a version back to bring the two together.", you: true };
  return null;
}

const said = (e: unknown): string => e instanceof GithubRefusal && e.status === 403
  ? "GitHub does not let our key do this. On GitHub, give it read and write access to Contents and Pull requests of the repository, then press Try again."
  : e instanceof GithubRefusal && e.status === 401
  ? "GitHub refused the key to the repository. It may have expired: make a new one and put it in Vercel as WORLDS_GITHUB_TOKEN."
  : e instanceof GithubRefusal && e.status === 429 ? "GitHub asked us to slow down. Press Try again in a few minutes."
  : e instanceof GithubRefusal && e.status === 404 ? "GitHub does not show the repository to our key." : "The repository could not be read. Try again in a moment.";

async function readAll(t: Tools, world: string): Promise<void> {
  const before: WorldNote[] = (await t.read("GET", `world_state?world=eq.${world}&select=notes`))?.[0]?.notes ?? [];
  const notes: WorldNote[] = [], end = Date.now() + TIME_MS;
  const add = (n: WorldNote | null) => { if (n) notes.push(n); };
  let main: string | null = null;
  const save = (list: WorldNote[]) => t.rpc("note_world_state", { p_world: world, p_main: main, p_notes: list });
  try {
    main = await mainOf(t.gh);
    add(await syncMain(t, world, main, before));
    // Main matters most: it is on record before any proposal is opened.
    await save([...notes, ...before.filter((n) => n.pull)]);
    for (const { id, pull } of await t.read("GET", `map_deliveries?world=eq.${world}&status=in.(changes,rejected)&pull=not.is.null&told_at=is.null&select=id,pull&order=id.asc&limit=20`) ?? []) {
      try { await tell(t, (await readMapDelivery(id, t.read))!); }
      catch (e) { console.error("world answer", id, e); notes.push({ pull, text: `Your answer to map ${id} has not reached GitHub. ${said(e)}`, you: true }); }
    }
    const open: { number: number }[] = [];
    let all = false;
    for (let page = 1; page <= PAGES && !all; page++) {
      const some = await t.gh("GET", `pulls?state=open&base=main&sort=created&direction=asc&per_page=${PAGE}&page=${page}`);
      open.push(...some); all = some.length < PAGE;
    }
    if (!all) notes.push({ text: `More than ${PAGE * PAGES} proposals are open, and the newest are not read. Close some on GitHub.`, you: true });
    // Those that gave trouble last time go last, so that they never keep the others out.
    const trouble = (n: number) => before.some((x) => x.pull === n && !x.head && !/has not been read yet/.test(x.text)) ? 1 : 0;
    const budget = { readings: READINGS };
    for (const { number } of [...open].sort((a, b) => trouble(a.number) - trouble(b.number))) {
      if (Date.now() > end) { notes.push({ text: "There was not enough time to read every proposal. Press Try again.", you: true }); break; }
      try { add(await takePull(t, world, main, number, before, budget)); }
      catch (e) {
        console.error("world proposal", number, e); add({ pull: number, text: said(e), you: true });
        if (e instanceof GithubRefusal && (e.status === 401 || e.status === 429)) break;
      }
    }
    if (all) for (const w of await t.read("GET", `map_deliveries?world=eq.${world}&status=eq.waiting&pull=not.is.null&select=pull`) ?? [])
      if (!open.some((p) => p.number === w.pull)) { await t.rpc("close_world_delivery", { p_world: world, p_pull: w.pull }); await sweep(t, w.pull); }
    // Landing an accepted proposal moved main: publish it now rather than at the next signal.
    const after = await mainOf(t.gh);
    if (after !== main) { main = after; add(await syncMain(t, world, main, [])); }
  } catch (e) { console.error("world sync", world, e); notes.push({ text: said(e), you: true }); }
  await save(notes);
}

/** Runs `work` while nobody else touches the world. Null when it stayed busy for `patience` seconds. Marks once: every mark makes the one at work read it all again. */
async function alone<T>(t: Tools, world: string, patience: number, mark: boolean, work: () => Promise<T>): Promise<{ value: T; again: boolean } | null> {
  const token = randomUUID();
  for (let i = 0; !(await t.rpc("lease_world", { p_world: world, p_token: token, p_seconds: LEASE_S, p_mark: mark && i === 0 })); i++) { if (i >= patience) return null; await t.wait(1000); }
  let value: T, again = false;
  try { value = await work(); } finally { again = await t.rpc("release_world", { p_world: world, p_token: token }).catch(() => false) === true; }
  return { value, again };
}
const BUSY = { ok: false as const, status: 409, error: "The Desk is reading the repository at this moment. Nothing was recorded: try again in a minute." };

/** Reads the repository. If somebody is already reading it, they read it once more, and this waits up to `patience` seconds for them. */
export async function syncWorld(world: string, given: SyncTools, patience = 0): Promise<void> {
  const t = tools(given), end = Date.now() + TIME_MS / 2;
  for (let first = true; ; first = false) {
    // Reading once more, it waits for its turn without asking others to read again, or two readers would never end.
    const r = await alone(t, world, patience, first || !patience, () => readAll(t, world));
    if (!r?.again || Date.now() > end) return;
  }
}
/** An answer in the Desk takes less than this: a signal that arrives meanwhile waits for it. */
export const PATIENCE_S = 60;
export async function syncWorlds(given: SyncTools): Promise<void> { for (const w of LINKED_WORLDS) await syncWorld(w, given, PATIENCE_S); }

/** The editor's words as a comment. Names come from the painter's file: they must not call anybody, nor draw anything. */
export function letterComment(l: MapLetter): string {
  const tame = (s: string) => s.replace(/@/g, "@\u200b").replace(/[<>[\]!`]/g, (c) => `\\${c}`);
  return [l.opening, ...l.notes.map((n) => `**${n.question}**\n${tame(n.stops.join(", "))}\n\n${n.note}`)].join("\n\n");
}

/** The answer, where the painter reads it. Sent again in full if GitHub fails halfway: twice is better than never. */
async function tell(t: Tools, d: MapDelivery): Promise<void> {
  const letter = letterOf(d);
  if (letter) await t.gh("POST", `issues/${d.pull}/comments`, { body: letterComment(letter) });
  if (d.status === "rejected") { await t.gh("PATCH", `pulls/${d.pull}`, { state: "closed" }); await sweep(t, d.pull!); }
  await t.rpc("told_map_delivery", { p_id: d.id });
}

type Answer = { ok: true; status: MapStatus; warning?: string } | { ok: false; status: number; error: string };
/** The editor's answer to a map, wherever it came from. For our repository, one yes also merges and publishes. */
export async function decideAnyMap(id: number, raw: unknown, given: SyncTools): Promise<Answer> {
  const d = await readMapDelivery(id, given.read);
  if (!d?.tree_sha) return decideMap(id, raw, given.read, given.rpc);
  const t = tools(given);
  return (await alone(t, d.world, 40, false, () => decideHere(id, raw, d, t)))?.value ?? BUSY;
}
async function decideHere(id: number, raw: unknown, d: MapDelivery, t: Tools): Promise<Answer> {
  if (d.status === "waiting" && d.pull) {
    // What is accepted must be what main would become now.
    try {
      const note = await takePull(t, d.world, await mainOf(t.gh), d.pull, []);
      if (note) return { ok: false, status: 409, error: `${note.text} Nothing was recorded.` };
    }
    catch (e) { console.error("world proposal", d.pull, e); return { ok: false, status: 502, error: `${said(e)} Nothing was recorded.` }; }
  }
  if ((raw as { verdict?: unknown } | null)?.verdict === "accepted") {
    const faults = t.faults(d);
    if (faults.length) return { ok: false, status: 409, error: `The page of this world cannot show this map: ${faults.join(" ")}` };
  }
  const r = await decideMap(id, raw, t.read, t.rpc, t.fetchImpl);
  if (!r.ok) return r;
  const now = (await readMapDelivery(id, t.read))!;
  try {
    if (r.status === "accepted") {
      if (now.pull) { await land(t, now.commit_sha); await sweep(t, now.pull); }
      const note = await syncMain(t, now.world, await mainOf(t.gh), []);
      if ((await online(t, now.world))?.delivery_id !== id) return { ...r, warning: note?.text ?? "Accepted, but the repository moved meanwhile. What it holds now waits under Today." };
    } else if (now.pull) {
      await tell(t, now);
    }
  } catch (e) {
    console.error("world answer", id, e);
    return { ...r, warning: r.status === "accepted" ? "Accepted, but GitHub has not taken it yet, so it is not online. Open the world’s page and press Try again."
      : "Your answer is recorded, but GitHub did not take it yet. It is sent again at the next reading, or when you press Try again on the world’s page." };
  }
  return r;
}

/** Readers get an earlier accepted map back: main returns to its folder, as a new commit, and nothing is erased. */
export async function putBack(world: string, deliveryId: number, given: SyncTools): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const t = tools(given);
  const d = await readMapDelivery(deliveryId, t.read);
  const was = (await t.read("GET", `world_versions?world=eq.${world}&delivery_id=eq.${deliveryId}&select=id&limit=1`))?.[0];
  if (!was || !d?.tree_sha || d.world !== world) return { ok: false, status: 404, error: "This version was never online." };
  const faults = t.faults(d);
  if (faults.length) return { ok: false, status: 409, error: `The page can no longer show this version: ${faults.join(" ")}` };
  return (await alone(t, world, 40, false, () => putBackHere(world, deliveryId, d, t)))?.value ?? BUSY;
}
async function putBackHere(world: string, deliveryId: number, d: MapDelivery, t: Tools): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  try {
    const main = await mainOf(t.gh), at = await commitOf(t.gh, main, world);
    let commit = main;
    if (at.tree !== d.tree_sha) {
      const root = await t.gh("POST", "git/trees", { base_tree: at.root, tree: [{ path: world, mode: "040000", type: "tree", sha: d.tree_sha }] });
      commit = (await t.gh("POST", "git/commits", { message: `Put back map ${deliveryId}`, tree: root.sha, parents: [main] })).sha;
      await land(t, commit);
    }
    const note = await syncMain(t, world, commit, []);
    return note ? { ok: false, status: 502, error: note.text } : { ok: true };
  } catch (e) { console.error("world put back", world, e); return { ok: false, status: 502, error: `${said(e)} Press Try again before you retry.` }; }
}

export interface WorldDesk {
  checked_at: string | null; main_sha: string | null; notes: WorldNote[];
  versions: { id: number; delivery_id: number; commit_sha: string; published_at: string; stops: number; author: string | null }[];
  waiting: { id: number; title: string; pull: number | null; author: string | null }[];
}
export async function readWorldDesk(world: string, read: Read): Promise<WorldDesk> {
  const [state, versions, waiting] = await Promise.all([
    read("GET", `world_state?world=eq.${world}&select=main_sha,notes,checked_at`),
    read("GET", `world_versions?world=eq.${world}&select=id,delivery_id,commit_sha,published_at,map_deliveries(pull_author,stops:manifest->stops)&order=id.desc&limit=30`),
    read("GET", `map_deliveries?world=eq.${world}&status=eq.waiting&tree_sha=not.is.null&select=id,title,pull,pull_author&order=id.asc&limit=100`),
  ]);
  const s = state?.[0];
  return { checked_at: s?.checked_at ?? null, main_sha: s?.main_sha ?? null, notes: s?.notes ?? [],
    versions: (versions ?? []).map((v: any) => ({ id: v.id, delivery_id: v.delivery_id, commit_sha: v.commit_sha, published_at: v.published_at, stops: v.map_deliveries?.stops?.length ?? 0, author: v.map_deliveries?.pull_author ?? null })),
    waiting: (waiting ?? []).map((w: any) => ({ id: w.id, title: w.title, pull: w.pull, author: w.pull_author })) };
}

/** What readers see of a world: the accepted map, and where each of its pictures is. Null before the first one. */
export async function readLiveWorld(world: string, read: Read): Promise<{ map: MapManifest; pictures: Record<string, string> } | null> {
  const v = (await read("GET", `world_versions?world=eq.${world}&select=map_deliveries(manifest,files)&order=id.desc&limit=1`))?.[0]?.map_deliveries;
  return v ? { map: v.manifest, pictures: Object.fromEntries((v.files as MapFile[]).map((f) => [f.path, `/api/worlds/picture/${f.sha256}`])) } : null;
}
