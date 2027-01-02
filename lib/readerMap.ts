/**
 * The maps of imaginary worlds people drew, as readers see them: the last whole map the editor accepted, from the copy
 * kept when it was accepted. Maps of our own repository are not here: they have pages of their own (lib/worldPage.ts).
 */
import { LICENSE_PAGES } from "@/lib/paintedMap";
import { worldBySlug } from "@/lib/worlds";
import type { MapManifest, MapPicture, MapRect, MapStop, PackageFile } from "@/lib/mapPackage";

type Read = (method: string, path: string) => Promise<any>;
type Files = (Pick<PackageFile, "path"> & { sha256: string })[];
const ACCEPTED = "map_deliveries?kind=eq.whole&status=eq.accepted&tree_sha=is.null&withdrawn_at=is.null";
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface ReaderPicture { src: string; alt: string; width: number; height: number; /** What a phone shows of its width. */ crop: { x: number; w: number } }
/** Something to touch: a figure, or on a sheet the stop itself. */
export interface ReaderMark { id: string; name: string; note: string; areas: MapRect[]; pointer: { x: number; y: number }; centre?: { x: number; y: number; r: number } }
export interface ReaderStop {
  id: string; n: number; name: string; english?: string; place: string; by?: NonNullable<MapStop["drawn_by"]>;
  picture?: ReaderPicture; place_mark?: ReaderMark; marks: ReaderMark[];
  quotation?: { original: string[]; lang?: string; english?: string[]; source: string };
}
/** Without an address: out of copyright. */
export interface Licence { name: string; url?: string }
export interface ReaderMap {
  slug: string; title: string; work: MapManifest["work"]; author: MapManifest["author"]; made_with: string; invented?: string;
  licence: Licence | null; original: string | null;
  sheet?: ReaderPicture; stops: ReaderStop[]; 
  texts: { id: string; title: string; url: string; licence: Licence | null }[]; borrowed: { title: string; creator: string; date: string; url: string; licence: Licence | null }[];
}

const licenceOf = (l: string): Licence | null => l === "PD" ? { name: "public domain" } : LICENSE_PAGES[l as keyof typeof LICENSE_PAGES] ?? null;
const pictureOf = (p: MapPicture, files: Files): ReaderPicture | undefined => {
  const sha = files.find((f) => f.path === p.file)?.sha256;
  return sha ? { src: `/api/worlds/picture/${sha}`, alt: p.alt, width: p.width, height: p.height, crop: p.phone_crop ?? { x: 0, w: p.width } } : undefined;
};

/** A map laid out for reading, or null if a picture it needs is not among the files kept. */
export function readerMap(d: { manifest: MapManifest; files: Files; repo: string; commit_sha: string; folder: string }): ReaderMap | null {
  const m = d.manifest, sheet = m.layout === "sheet";
  const whole = sheet && m.image ? pictureOf(m.image, d.files) : undefined;
  if (sheet && !whole) return null;
  const stops = m.stops.map((s: MapStop, i): ReaderStop => {
    const q = s.quotation, from = m.texts.find((t) => t.id === q?.original_from), english = m.texts.find((t) => t.id === q?.english_from);
    const place = [s.where, s.locus].filter(Boolean).join(", ");
    return {
      id: s.id, n: i + 1, name: s.name, english: s.name_english, place, by: s.drawn_by, picture: !sheet && s.image ? pictureOf(s.image, d.files) : undefined,
      place_mark: sheet && s.pointer ? { id: s.id, name: s.name, note: place, areas: s.areas ?? [], pointer: s.pointer } : undefined,
      marks: (s.figures ?? []).map((f) => ({ id: `${s.id}/${f.id}`, name: f.name, note: [f.subtitle, f.locus].filter(Boolean).join(", "), areas: f.areas, pointer: f.pointer, centre: f.centre })),
      quotation: q && { original: q.original, lang: from?.language, english: q.english, source: [q.locus, from?.title, q.english?.length ? english?.title : null].filter(Boolean).join(". ") },
    };
  });
  if (!sheet && stops.some((s) => !s.picture)) return null;
  return { slug: m.slug, title: m.title, work: m.work, author: m.author, made_with: m.made_with, invented: m.invented, licence: licenceOf(m.license),
    original: folderUrl(d.repo, d.commit_sha, d.folder), sheet: whole, stops, 
    texts: m.texts.map((t) => ({ id: t.id, title: t.title, url: t.source_url, licence: licenceOf(t.license) })),
    borrowed: (m.borrowed ?? []).map((b) => ({ title: b.title, creator: b.creator, date: b.date, url: b.source_url, licence: licenceOf(b.license) })) };
}

/** The folder of the exact version we looked at, on the host the author chose. */
export function folderUrl(repo: string, commit: string, folder: string): string | null {
  const host = /^https:\/\/(github\.com|gitlab\.com|codeberg\.org)\//.exec(repo)?.[1];
  if (!host || !/^[0-9a-f]{40}$/.test(commit)) return null;
  const tree = host === "github.com" ? "tree" : host === "gitlab.com" ? "-/tree" : "src/commit";
  return `${repo.replace(/\/+$/, "")}/${tree}/${commit}${folder ? `/${folder.split("/").map(encodeURIComponent).join("/")}` : ""}`;
}

/** The sentence a page opens with. Carta §1: an imagined voyage says so before anything else. */
export function openingLine(m: Pick<ReaderMap, "work" | "author">): string {
  const year = m.work.year ? /^\d{3,4}$/.test(m.work.year) ? ` in ${m.work.year}` : `, ${m.work.year},` : "";
  const who = /^(anonymous|unknown)$/i.test(m.work.author) ? "Somebody whose name is lost" : m.work.author;
  return `Nobody made this journey. ${who} wrote it${year} and ${m.author.name} drew it.`;
}

export async function acceptedMap(slug: string, read: Read): Promise<ReaderMap | null> {
  if (!SLUG.test(slug) || worldBySlug(slug)) return null;
  const rows = await read("GET", `${ACCEPTED}&world=eq.${slug}&select=manifest,files,repo,commit_sha,folder&order=decided_at.desc,id.desc&limit=1`);
  return rows?.[0] ? readerMap(rows[0]) : null;
}

export interface MapCover { slug: string; title: string; by: string; drawn_by: string; picture: ReaderPicture }
/** What /worlds lists, newest first: one line a world. */
export async function acceptedCovers(read: Read): Promise<MapCover[]> {
  // Page by page: many versions of a few worlds must not push the others off the list.
  const rows: any[] = [], PAGE = 100;
  for (let at = 0; ; at += PAGE) {
    const some = (await read("GET", `${ACCEPTED}&select=world,title,files,work:manifest->work,author:manifest->author,sheet:manifest->image,first:manifest->stops->0->image&order=decided_at.desc,id.desc&limit=${PAGE}&offset=${at}`)) ?? [];
    rows.push(...some);
    if (some.length < PAGE) break;
  }
  const seen = new Set<string>(), covers: MapCover[] = [];
  for (const r of rows) {
    const image = r.sheet ?? r.first, picture = image && pictureOf(image, r.files);
    if (seen.has(r.world) || worldBySlug(r.world) || !picture) continue;
    seen.add(r.world);
    covers.push({ slug: r.world, title: r.title, by: [r.work?.author, r.work?.year].filter(Boolean).join(", "), drawn_by: r.author?.name ?? "", picture });
  }
  return covers;
}
