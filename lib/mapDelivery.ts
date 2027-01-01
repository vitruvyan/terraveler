/**
 * Reads a map package from its author's repository and checks it (lib/mapPackage.ts). Nothing is stored here: a caller
 * that wants to keep what was read (lib/mapDeliveries.ts) passes `keep`.
 *
 * The author names the address, so this is the one place where a stranger's words decide what the server fetches:
 *  - only the three hosts rawFileUrl knows, only at a full commit hash, and a redirect is never followed;
 *  - every read has a ceiling in bytes, and the whole check one in bytes and one in time;
 *  - only the manifest and the pictures it names are asked for, so nothing else in the repository matters here.
 */
import { createHash } from "node:crypto";
import { MANIFEST, MAP_FORMAT, MAP_LIMITS, checkMapPackage, rawFileUrl, webpCut, webpSize, type MapCheck, type MapManifest, type PackageFile } from "@/lib/mapPackage";

/** Below the route's own 30 seconds, so an author gets an answer rather than a cut connection. */
const TIME_MS = 20_000;
const AT_ONCE = 6;
/** Read a little past the limit: enough to say a picture is too heavy, never enough to be a burden. */
const PICTURE_CEILING = MAP_LIMITS.picture_bytes * 2;

type Read = { bytes: Uint8Array; size: number } | { status: number };

/** One picture as it was read at the commit. The hash is what ties a later copy to what the editor looked at. */
export interface MapFile { path: string; sha256: string; bytes: number; width: number; height: number }
export const sha256 = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");

/**
 * Opens a picture to its last pixel, because a sound header says nothing about the rest. Returns what is wrong, or null.
 * Loaded on demand: only a map delivery needs the decoder.
 */
export async function pictureFault(bytes: Uint8Array): Promise<string | null> {
  const sharp = (await import("sharp")).default;
  try {
    const open = sharp(bytes, { failOn: "warning", limitInputPixels: MAP_LIMITS.picture_width.max * MAP_LIMITS.picture_height_max });
    const meta = await open.metadata();
    if ((meta.pages ?? 1) > 1) return "moves. Each picture must work standing still: export one frame.";
    await open.resize(8, 8, { fit: "fill" }).raw().toBuffer();
    return null;
  } catch { return "cannot be opened: the file is damaged. Export it again."; }
}

/** At most `ceiling` bytes of one file. `size` is what the host declares when we stopped early. */
async function readFile(url: string, ceiling: number, signal: AbortSignal, fetchImpl: typeof fetch): Promise<Read> {
  const res = await fetchImpl(url, { redirect: "manual", signal, headers: { "User-Agent": "terraveler-mcp/1.0 (+https://www.terraveler.com)" } });
  if (res.status !== 200 || !res.body) { await res.body?.cancel().catch(() => {}); return { status: res.status }; }
  const reader = res.body.getReader(), parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); n += value.length;
    if (n > ceiling) { await reader.cancel().catch(() => {}); break; }
  }
  const bytes = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { bytes.set(p, at); at += p.length; }
  return { bytes, size: n > ceiling ? Math.max(n, Number(res.headers.get("content-length")) || 0) : n };
}

/** The pictures a manifest names, whatever state the manifest is in. Capped: a map has at most one a stop. */
function namedPictures(raw: unknown): string[] {
  const m = raw as { image?: { file?: unknown }; stops?: unknown } | null;
  const stops = Array.isArray(m?.stops) ? m.stops : [];
  const names = [m?.image?.file, ...stops.map((s) => s?.image?.file)].filter((f): f is string => typeof f === "string");
  return [...new Set(names.map((f) => f.trim()))].filter((f) => f.endsWith(".webp")).slice(0, MAP_LIMITS.stops.max + 1);
}

export async function checkMapDelivery(
  d: { repo: string; commit: string; path?: string; sample?: boolean }, fetchImpl: typeof fetch = fetch,
  { fault = pictureFault, keep }: { fault?: typeof pictureFault; keep?: { manifest?: unknown; files: MapFile[] } } = {},
): Promise<MapCheck | { error: string; /** The host failed, not the map. */ again?: true }> {
  const at = rawFileUrl(d, MANIFEST);
  if (!at) return { error: "Give the https address of a public repository on github.com, gitlab.com or codeberg.org, the full 40-character commit hash, and optionally the folder that holds the map." };
  const signal = AbortSignal.timeout(TIME_MS);
  const slow = { again: true as const, error: "The repository did not answer in time. Nothing is wrong with your map as far as we know: try again shortly." };
  try {
    const m = await readFile(at, MAP_LIMITS.manifest_bytes, signal, fetchImpl);
    if ("status" in m) return m.status === 429 || m.status >= 500 ? slow
      : { error: `${MANIFEST} was not found at that commit (the host answered ${m.status}). Check that the repository is public, the commit is pushed and the folder is right.` };
    if (m.size > MAP_LIMITS.manifest_bytes) return { error: `${MANIFEST} is larger than ${MAP_LIMITS.manifest_bytes / 1000} KB: the voyage's text does not belong in it.` };
    let raw: unknown;
    try { raw = JSON.parse(new TextDecoder().decode(m.bytes)); } catch (e) { return { error: `${MANIFEST} is not valid JSON: ${(e as Error).message.slice(0, 200)}` }; }

    const files: PackageFile[] = [{ path: MANIFEST, bytes: m.size, format: "json" }];
    const names = namedPictures(raw);
    if (keep) keep.manifest = raw;
    let total = m.size, busy = false;
    // One at a time: an open picture is some 50 MB of pixels, and six at once would not fit.
    let opening: Promise<unknown> = Promise.resolve();
    const next = async (): Promise<void> => {
      for (let file = names.shift(); file !== undefined; file = names.shift()) {
        const url = rawFileUrl(d, file);
        if (!url) continue; // the check says why the name is refused
        const r = await readFile(url, PICTURE_CEILING, signal, fetchImpl);
        if ("status" in r) { if (r.status === 429 || r.status >= 500) busy = true; continue; }
        const size = webpSize(r.bytes);
        // A file we stopped reading ourselves is too heavy, not damaged.
        const whole = r.bytes.length <= PICTURE_CEILING, cut = whole && webpCut(r.bytes);
        const fits = size && whole && !cut && size.width <= MAP_LIMITS.picture_width.max && size.height <= MAP_LIMITS.picture_height_max;
        const opened = fits ? opening.then(() => { signal.throwIfAborted(); return fault(r.bytes); }) : Promise.resolve(null);
        opening = opened.catch(() => null);
        files.push({ path: file, bytes: r.size, format: size ? "webp" : "other", ...size, cut, broken: (await opened) ?? undefined });
        if (keep && size) keep.files.push({ path: file, sha256: sha256(r.bytes), bytes: r.size, ...size });
        total += r.bytes.length;
        if (total > MAP_LIMITS.package_bytes * 2) names.length = 0;
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, next));
    // A picture we could not read is not a picture that is missing: never blame the author for the host.
    if (busy) return slow;
    if (total > MAP_LIMITS.package_bytes * 2) return { error: `The pictures weigh more than ${(MAP_LIMITS.package_bytes * 2) / 1e6} MB, twice what a map may weigh (${MAP_LIMITS.package_bytes / 1e6} MB). Make them lighter, then check again.` };
    return checkMapPackage(raw, files, { sample: d.sample });
  } catch { return slow; }
}

/** One picture of a recorded delivery, read again from its author's repository. Null unless it is still the same bytes. */
export async function readMapPicture(d: { repo: string; commit: string; path?: string }, file: MapFile, fetchImpl: typeof fetch = fetch): Promise<Uint8Array | null> {
  const url = rawFileUrl(d, file.path);
  if (!url) return null;
  try {
    const r = await readFile(url, MAP_LIMITS.picture_bytes, AbortSignal.timeout(TIME_MS), fetchImpl);
    return "bytes" in r && sha256(r.bytes) === file.sha256 ? r.bytes : null;
  } catch { return null; }
}

const scene = (n: string) => ({ file: `img/${n}.webp`, width: 1000, height: 1300 });
/** The smallest map that says everything the format can say of a scroll. test/map-delivery.test.ts keeps it valid. */
export const MAP_EXAMPLE: MapManifest = {
  format: MAP_FORMAT, slug: "inferno-in-brief", title: "Inferno, in brief",
  work: { title: "Commedia, Inferno", author: "Dante Alighieri", year: "about 1321", nature: "imagined" },
  author: { name: "Your name" }, license: "CC-BY-4.0", made_with: "ink on paper, scanned", layout: "scroll",
  texts: [{ id: "it", title: "Inferno", language: "it", license: "PD", source_url: "https://it.wikisource.org/wiki/Divina_Commedia/Inferno" }],
  stops: [
    { seq: 1, id: "selva", name: "selva oscura", name_english: "The dark wood", locus: "Canto I",
      image: { ...scene("01-selva"), phone_crop: { x: 100, w: 800 }, alt: "A dark wood. A man in red looks up at a hill lit by the sun." },
      quotation: { locus: "I 1", original: ["Nel mezzo del cammin di nostra vita"], original_from: "it" } },
    { seq: 2, id: "porta", name: "porta", name_english: "The gate", locus: "Canto III",
      image: { ...scene("02-porta"), alt: "A stone gate with words cut above it. Two men stand before it." } },
    { seq: 3, id: "citta-di-dite", name: "Dite", name_english: "The city of Dis", locus: "Canto X",
      image: { ...scene("03-dite"), alt: "Open tombs in flames under a red wall. A man rises from one, seen from the waist up." },
      figures: [{ id: "farinata", name: "Farinata", locus: "X 32", areas: [{ x: 400, y: 600, w: 300, h: 400 }], pointer: { x: 550, y: 560 } }] },
  ],
};
