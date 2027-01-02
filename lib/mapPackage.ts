/**
 * The one format a map of an imaginary world is delivered in, and the check that reads it.
 *
 * A map is DATA: pictures, and one JSON file that says what they show and where a finger lands. No program ever
 * travels in a package, so an approved map is served without anyone rewriting or running it. The voyage written ON the
 * map (who a figure was, what a stop means) is not here either: agents write it later, as sourced stages.
 *
 * Pure on purpose: it takes the parsed manifest and a list of files with their measures, and returns what is wrong, in
 * words an author can act on. Fetching a repository, storing a delivery and judging the drawing are somebody else's work.
 * The guide an author reads is docs/DRAW_A_MAP.md; test/map-package.test.ts keeps its numbers equal to these.
 */

export const MAP_FORMAT = "terraveler-map/1";
export const MANIFEST = "terraveler-map.json";

export const MAP_LIMITS = Object.freeze({
  /** A voyage draft holds at most this many stages (Carta 0.12 drafting), so a map asks for no more. */
  stops: { min: 3, max: 40 },
  figures_total: 60,
  picture_bytes: 1_000_000,
  package_bytes: 20_000_000,
  manifest_bytes: 200_000,
  /** Real pixels across. Below the first a sharp phone shows it soft; above the second it is weight nobody sees. */
  picture_width: { min: 1200, max: 4096 },
  picture_height_max: 4500,
  alt: { min: 20, max: 600 },
  /** The name of a map, as supabase/map_deliveries.sql keeps it. */
  slug: 60,
  /** Any other single line of text. */
  line: 300,
  /** An answer names at most this many problems: a broken file can hold thousands, and nobody reads them. */
  problems: 60,
});

/** The narrow screen every map must work on, and the smallest thing a finger hits there, in CSS pixels. */
export const PHONE_WIDTH = 390;
export const TOUCH = 44;

export const MAP_LICENSES = ["CC0-1.0", "CC-BY-4.0", "CC-BY-SA-4.0"] as const;
/** Things drawn by others may also be simply out of copyright. */
const BORROWED_LICENSES: readonly string[] = [...MAP_LICENSES, "PD"];

export interface MapRect { x: number; y: number; w: number; h: number }
export interface MapPicture {
  file: string;
  /** The author's own drawing units. Every position is given in them; the file may be any whole enlargement. */
  width: number;
  height: number;
  /** The slice a phone shows, when the whole width would be too small to read. */
  phone_crop?: { x: number; w: number };
  alt: string;
}
export interface MapFigure {
  id: string;
  name: string;
  subtitle?: string;
  locus?: string;
  /** What lights up and answers a touch. One or more rectangles. */
  areas: MapRect[];
  /** Where the mark that says "touch here" sits. */
  pointer: { x: number; y: number };
  /** What stays lit while its page is open. Omitted: worked out from the areas. */
  centre?: { x: number; y: number; r: number };
}
export interface MapStop {
  /** Its place in the list, if stated. Left out, two people can add stops without renumbering each other's. */
  seq?: number;
  id: string;
  name: string;
  name_english?: string;
  where?: string;
  locus: string;
  /** layout "scroll": every stop has its own picture. */
  image?: MapPicture;
  /** layout "sheet": every stop is a place on the one picture. */
  areas?: MapRect[];
  pointer?: { x: number; y: number };
  quotation?: { locus: string; original: string[]; original_from: string; english?: string[]; english_from?: string };
  figures?: MapFigure[];
  /** Who drew this stop, and how, on a map several people draw. Omitted: the map's author and made_with. */
  drawn_by?: { name: string; url?: string; made_with: string };
}
export interface MapManifest {
  format: string;
  slug: string;
  title: string;
  work: { title: string; author: string; year?: string; nature: "imagined" };
  author: { name: string; url?: string };
  license: string;
  made_with: string;
  layout: "scroll" | "sheet";
  /** What the map had to make up because the work does not say it (Carta §3.7). Readers see it. */
  invented?: string;
  image?: MapPicture;
  texts: { id: string; title: string; language: string; license: string; source_url: string }[];
  borrowed?: { file: string; title: string; creator: string; date: string; license: string; source_url: string }[];
  stops: MapStop[];
}

/** One file as found in the delivery. `format` comes from the bytes (see webpSize), never from the name. */
export interface PackageFile { path: string; bytes: number; format: "webp" | "json" | "text" | "other"; width?: number; height?: number; /** The file ends before its own header says it does. */ cut?: boolean; /** Why the picture could not be opened, in words its author can act on. */ broken?: string }

export interface MapProblem {
  /** Where: "stops[2].image.file", or a file's path. */
  at: string;
  /** What is wrong and what would fix it. */
  say: string;
}
export interface MapCheck { ok: boolean; problems: MapProblem[]; counts: { stops: number; figures: number; pictures: number; bytes: number } }

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Relative, lower-case, inside the package: no "..", no leading slash, no backslash, no second scheme. */
const PICTURE_PATH = /^(?:[a-z0-9][a-z0-9_-]*\/)*[a-z0-9][a-z0-9_-]*\.webp$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** Read as it is written: a space around a name would make it another name further on. */
const isSlug = (v: unknown): v is string => typeof v === "string" && SLUG.test(v);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const httpsUrl = (v: unknown): boolean => { try { return new URL(text(v)).protocol === "https:"; } catch { return false; } };

/** Every key the format knows. Anything else is reported: a misspelt key would otherwise be lost in silence. */
const KEYS = {
  map: ["format", "slug", "title", "work", "author", "license", "made_with", "invented", "layout", "image", "texts", "borrowed", "stops"],
  work: ["title", "author", "year", "nature"], author: ["name", "url"],
  text: ["id", "title", "language", "license", "source_url"], borrowed: ["file", "title", "creator", "date", "license", "source_url"],
  picture: ["file", "width", "height", "phone_crop", "alt"],
  stop: ["seq", "id", "name", "name_english", "where", "locus", "image", "areas", "pointer", "quotation", "figures", "drawn_by"], drawn_by: ["name", "url", "made_with"],
  quotation: ["locus", "original", "original_from", "english", "english_from"],
  figure: ["id", "name", "subtitle", "locus", "areas", "pointer", "centre"],
} as const;
/** Checked by their own rules below, so the one-line rule leaves them alone. */
const NOT_LINES = new Set(["work", "image", "texts", "borrowed", "stops", "width", "height", "phone_crop", "alt", "seq", "areas", "pointer", "quotation", "figures", "centre", "original", "english", "drawn_by"]);

/** `sample`: the first stop or two, sent for a judgement on the hand before the rest is painted. */
export function checkMapPackage(raw: unknown, files: readonly PackageFile[], { sample = false } = {}): MapCheck {
  const problems: MapProblem[] = [];
  let more = 0;
  const no = (at: string, say: string) => {
    if (problems.length < MAP_LIMITS.problems) problems.push({ at: at.slice(0, 200), say: say.slice(0, 400) }); else more += 1;
  };
  /** Known keys only, and every plain text a single string of a sane length: what passes can be shown as it is. */
  const shape = (o: Record<string, unknown>, kind: keyof typeof KEYS, at: string) => {
    const dot = at ? `${at}.` : "";
    for (const k of Object.keys(o)) {
      if (!(KEYS[kind] as readonly string[]).includes(k)) { no(`${dot}${k}`, "is not part of the format. Check the spelling, or take it out."); continue; }
      if (NOT_LINES.has(k) || (kind === "map" && k === "author")) continue;
      if (typeof o[k] !== "string" || (o[k] as string).length > MAP_LIMITS.line) no(`${dot}${k}`, `must be a text of at most ${MAP_LIMITS.line} characters.`);
      // Compared as written further on: "it " would name no edition at all.
      else if (o[k] !== (o[k] as string).trim()) no(`${dot}${k}`, "must not begin or end with a space.");
    }
  };
  const byPath = new Map(files.map((f) => [f.path, f]));
  const bytes = files.reduce((n, f) => n + f.bytes, 0);
  const used = new Set<string>();
  let figures = 0;
  const done = (): MapCheck => ({ ok: problems.length === 0,
    problems: more ? [...problems, { at: "package", say: `has ${more} more problems. Fix these first, then check again.` }] : problems,
    counts: { stops: isObj(raw) && Array.isArray(raw.stops) ? raw.stops.length : 0, figures, pictures: used.size, bytes } });

  if (!isObj(raw)) { no(MANIFEST, "is not a JSON object."); return done(); }
  const need = (o: Record<string, unknown>, key: string, at: string, why: string) => {
    if (!text(o[key])) no(at ? `${at}.${key}` : key, `is missing: ${why}`);
  };

  shape(raw, "map", "");
  if (raw.format !== MAP_FORMAT) no("format", `must be "${MAP_FORMAT}".`);
  if (!isSlug(raw.slug) || raw.slug.length > MAP_LIMITS.slug) no("slug", `must be lower-case words joined by hyphens, like "inferno", in at most ${MAP_LIMITS.slug} characters.`);
  need(raw, "title", "", "the name a reader sees.");
  need(raw, "made_with", "", "say in a few words how the pictures were made, naming any AI model.");
  if (!(MAP_LICENSES as readonly string[]).includes(text(raw.license))) no("license", `must be one of ${MAP_LICENSES.join(", ")}.`);
  if (isObj(raw.author)) {
    shape(raw.author, "author", "author");
    need(raw.author, "name", "author", "the name your map is signed with.");
    if (raw.author.url !== undefined && !httpsUrl(raw.author.url)) no("author.url", "must be an https address.");
  } else no("author", "is missing: say who drew it.");
  if (isObj(raw.work)) {
    shape(raw.work, "work", "work");
    need(raw.work, "title", "work", "the book, poem or myth the world comes from.");
    need(raw.work, "author", "work", "who wrote it, or \"anonymous\".");
    if (raw.work.nature !== "imagined") no("work.nature", "must be \"imagined\": a reader must never take this world for a documented one.");
  } else no("work", "is missing: name the work this world comes from.");

  const textIds = new Set<string>();
  if (!Array.isArray(raw.texts) || raw.texts.length === 0) no("texts", "is empty: name the edition your quotations come from.");
  else raw.texts.forEach((t: unknown, i) => {
    const at = `texts[${i}]`;
    if (!isObj(t)) { no(at, "is not an object."); return; }
    shape(t, "text", at);
    for (const k of ["id", "title", "language"]) need(t, k, at, "every edition needs it.");
    if (text(t.language) && !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(text(t.language))) no(`${at}.language`, "must be a language code, like \"it\" or \"en\": a screen reader chooses its voice by it.");
    if (!BORROWED_LICENSES.includes(text(t.license))) no(`${at}.license`, `must be PD or one of ${MAP_LICENSES.join(", ")}: a text still in copyright cannot be quoted here.`);
    if (!httpsUrl(t.source_url)) no(`${at}.source_url`, "must be the https address where the edition can be read.");
    textIds.add(text(t.id));
  });

  const borrowed = new Set<string>();
  if (raw.borrowed !== undefined && !Array.isArray(raw.borrowed)) no("borrowed", "must be a list.");
  else (raw.borrowed as unknown[] | undefined ?? []).forEach((b, i) => {
    const at = `borrowed[${i}]`;
    if (!isObj(b)) { no(at, "is not an object."); return; }
    shape(b, "borrowed", at);
    for (const k of ["file", "title", "creator", "date"]) need(b, k, at, "whatever another hand made needs its full credit.");
    if (!BORROWED_LICENSES.includes(text(b.license))) no(`${at}.license`, `must be PD or one of ${MAP_LICENSES.join(", ")}.`);
    if (!httpsUrl(b.source_url)) no(`${at}.source_url`, "must be the https page that states the licence.");
    borrowed.add(text(b.file));
  });

  /** Checks one picture against its file. Returns it when positions can be checked on it. */
  const picture = (p: unknown, at: string): MapPicture | null => {
    if (!isObj(p)) { no(at, "is missing: every scene needs a picture."); return null; }
    shape(p, "picture", at);
    const file = text(p.file);
    if (p.file !== file || !PICTURE_PATH.test(file)) no(`${at}.file`, "must be a .webp inside the package, in lower case, like \"img/01-gate.webp\".");
    else {
      used.add(file);
      const f = byPath.get(file);
      if (!f) no(`${at}.file`, `${file} is not in the delivery.`);
      else if (f.format !== "webp" || !f.width || !f.height) no(file, "is not a WebP picture. If it is a Git LFS pointer, commit the picture itself.");
      else {
        if (f.cut) no(file, "ends too early: the file is damaged. Export it again.");
        else if (f.broken) no(file, f.broken);
        if (f.bytes > MAP_LIMITS.picture_bytes) no(file, `weighs ${(f.bytes / 1e6).toFixed(1)} MB; a phone gets at most ${MAP_LIMITS.picture_bytes / 1e6} MB a picture.`);
        if (f.width < MAP_LIMITS.picture_width.min || f.width > MAP_LIMITS.picture_width.max) no(file, `is ${f.width} pixels wide; between ${MAP_LIMITS.picture_width.min} and ${MAP_LIMITS.picture_width.max} is asked.`);
        if (f.height > MAP_LIMITS.picture_height_max) no(file, `is ${f.height} pixels tall; at most ${MAP_LIMITS.picture_height_max}. Split the scene into two stops.`);
        if (isNum(p.width) && isNum(p.height) && p.width > 0 && Math.abs(f.height / f.width - p.height / p.width) > 0.01) no(`${at}.height`, `does not match ${file}: every position would land in the wrong place.`);
      }
    }
    const alt = text(p.alt).length;
    if (alt < MAP_LIMITS.alt.min || alt > MAP_LIMITS.alt.max) no(`${at}.alt`, `must describe the scene in ${MAP_LIMITS.alt.min} to ${MAP_LIMITS.alt.max} characters, for someone who cannot see it.`);
    if (!isNum(p.width) || !isNum(p.height) || p.width <= 0 || p.height <= 0) { no(at, "needs width and height, in the units your positions use."); return null; }
    if (p.phone_crop !== undefined) {
      const c = p.phone_crop;
      only(c, ["x", "w"], `${at}.phone_crop`);
      if (!isObj(c) || !isNum(c.x) || !isNum(c.w) || c.x < 0 || c.w < p.width / 10 || c.x + c.w > p.width) { no(`${at}.phone_crop`, "must lie inside the picture, and be at least a tenth of its width."); return { ...p, phone_crop: undefined } as unknown as MapPicture; }
    }
    return p as unknown as MapPicture;
  };

  /** Numbers under known names and nothing else: these objects are drawn on the editor's page. */
  const only = (o: unknown, keys: readonly string[], at: string) => {
    if (isObj(o)) for (const k of Object.keys(o)) if (!keys.includes(k)) no(`${at}.${k}`, "is not part of the format. Check the spelling, or take it out.");
  };
  /** Anything a finger can touch: areas inside the picture, a pointer a phone can show and hit. */
  const touchable = (o: Record<string, unknown>, at: string, pic: MapPicture | null, taken: { x: number; y: number; at: string }[]) => {
    if (!Array.isArray(o.areas) || o.areas.length === 0) no(`${at}.areas`, "is empty: draw at least one rectangle that answers a touch.");
    else if (pic) o.areas.forEach((r: unknown, i) => {
      if (!isObj(r) || ![r.x, r.y, r.w, r.h].every(isNum) || (r.w as number) <= 0 || (r.h as number) <= 0 || (r.x as number) < 0 || (r.y as number) < 0 ||
          (r.x as number) + (r.w as number) > pic.width || (r.y as number) + (r.h as number) > pic.height) no(`${at}.areas[${i}]`, "must be a rectangle inside the picture.");
    });
    if (Array.isArray(o.areas)) o.areas.forEach((r: unknown, i) => only(r, ["x", "y", "w", "h"], `${at}.areas[${i}]`));
    const p = o.pointer;
    only(p, ["x", "y"], `${at}.pointer`);
    if (!isObj(p) || !isNum(p.x) || !isNum(p.y)) { no(`${at}.pointer`, "is missing: say where the touch mark sits."); return; }
    if (!pic) return;
    const crop = pic.phone_crop ?? { x: 0, w: pic.width };
    const unit = PHONE_WIDTH / crop.w;
    if (p.x < 0 || p.y < 0 || p.x > pic.width || p.y > pic.height) no(`${at}.pointer`, "falls outside the picture.");
    else if (p.x < crop.x || p.x > crop.x + crop.w) no(`${at}.pointer`, "falls outside phone_crop: nobody on a phone could touch it.");
    const near = taken.find((t) => Math.hypot(t.x - (p.x as number), t.y - (p.y as number)) * unit < TOUCH);
    if (near) no(`${at}.pointer`, `is too close to ${near.at} on a phone: leave ${Math.ceil(TOUCH / unit)} units between them.`);
    taken.push({ x: p.x, y: p.y, at });
  };

  if (raw.layout !== "scroll" && raw.layout !== "sheet") no("layout", "must be \"scroll\" (one picture a stop) or \"sheet\" (one picture for all).");
  const sheet = raw.layout === "sheet" ? picture(raw.image, "image") : null;
  if (raw.layout === "scroll" && raw.image !== undefined) no("image", "belongs to a sheet. In a scroll every stop has its own picture.");
  const onSheet: { x: number; y: number; at: string }[] = [];

  if (!Array.isArray(raw.stops)) no("stops", "is missing.");
  else {
    const least = sample ? 1 : MAP_LIMITS.stops.min;
    if (raw.stops.length < least || raw.stops.length > MAP_LIMITS.stops.max) no("stops", `holds ${raw.stops.length}; a map has ${MAP_LIMITS.stops.min} to ${MAP_LIMITS.stops.max}.`);
    const ids = new Set<string>(), figureIds = new Set<string>();
    // Past the limits nothing is read: the count above has already said so.
    raw.stops.slice(0, MAP_LIMITS.stops.max).forEach((s: unknown, i) => {
      const at = `stops[${i}]`;
      if (!isObj(s)) { no(at, "is not an object."); return; }
      shape(s, "stop", at);
      if (s.seq !== undefined && s.seq !== i + 1) no(`${at}.seq`, `must be ${i + 1}, or left out: stops are listed in the order they are met.`);
      if (!isSlug(s.id) || ids.has(text(s.id))) no(`${at}.id`, "must be a short lower-case word, different for every stop.");
      ids.add(text(s.id));
      need(s, "name", at, "use a name the work itself prints.");
      need(s, "locus", at, "where in the work this stop is, like \"Canto V\".");
      if (s.drawn_by !== undefined) {
        if (!isObj(s.drawn_by)) no(`${at}.drawn_by`, "must be { name, url, made_with }: who drew this stop, and how.");
        else {
          shape(s.drawn_by, "drawn_by", `${at}.drawn_by`);
          need(s.drawn_by, "made_with", `${at}.drawn_by`, "say how this stop was made, naming any AI model.");
          need(s.drawn_by, "name", `${at}.drawn_by`, "the name this stop is signed with.");
          if (s.drawn_by.url !== undefined && !httpsUrl(s.drawn_by.url)) no(`${at}.drawn_by.url`, "must be an https address.");
        }
      }
      const pic = raw.layout === "sheet" ? sheet : picture(s.image, `${at}.image`);
      if (raw.layout === "sheet" && s.image !== undefined) no(`${at}.image`, "belongs to a scroll. On a sheet every stop is a place on the one picture.");
      if (raw.layout === "scroll") for (const k of ["areas", "pointer"]) if (s[k] !== undefined) no(`${at}.${k}`, "belongs to a sheet. In a scroll give areas and a pointer to the figures.");
      const taken = raw.layout === "sheet" ? onSheet : [];
      // A first sketch may still have no touch areas.
      if (raw.layout === "sheet" && !(sample && s.areas === undefined && s.pointer === undefined)) touchable(s, at, pic, taken);
      if (s.quotation !== undefined) {
        const q = s.quotation, lines = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every((l) => text(l));
        if (!isObj(q)) no(`${at}.quotation`, "is not an object.");
        else {
          shape(q, "quotation", `${at}.quotation`);
          need(q, "locus", `${at}.quotation`, "a line nobody can look up is not a quotation.");
          if (!lines(q.original)) no(`${at}.quotation.original`, "must be the work's own lines, copied exactly.");
          if (!textIds.has(text(q.original_from))) no(`${at}.quotation.original_from`, "must be the id of one of your texts.");
          if (q.english !== undefined && (!lines(q.english) || !textIds.has(text(q.english_from)))) no(`${at}.quotation.english`, "must be lines from a published translation, with english_from naming it in texts.");
        }
      }
      if (s.figures !== undefined && !Array.isArray(s.figures)) no(`${at}.figures`, "must be a list.");
      (Array.isArray(s.figures) ? s.figures : []).forEach((f: unknown, j) => {
        const fat = `${at}.figures[${j}]`;
        figures += 1;
        if (figures > MAP_LIMITS.figures_total) return;
        if (!isObj(f)) { no(fat, "is not an object."); return; }
        if (!isSlug(f.id) || figureIds.has(text(f.id))) no(`${fat}.id`, "must be a short lower-case word, different for every figure.");
        figureIds.add(text(f.id));
        shape(f, "figure", fat);
        only(f.centre, ["x", "y", "r"], `${fat}.centre`);
        if (f.centre !== undefined && (!isObj(f.centre) || ![f.centre.x, f.centre.y, f.centre.r].every(isNum) || (f.centre.r as number) <= 0)) no(`${fat}.centre`, "must be { x, y, r } in the picture's units.");
        else if (pic && isObj(f.centre) && ((f.centre.x as number) < 0 || (f.centre.y as number) < 0 || (f.centre.x as number) > pic.width || (f.centre.y as number) > pic.height || (f.centre.r as number) > Math.max(pic.width, pic.height))) no(`${fat}.centre`, "falls outside the picture.");
        need(f, "name", fat, "use a name the work itself prints.");
        touchable(f, fat, pic, taken);
      });
    });
    if (figures > MAP_LIMITS.figures_total) no("stops", `hold ${figures} figures; at most ${MAP_LIMITS.figures_total}.`);
  }

  for (const b of borrowed) if (b && !used.has(b)) no("borrowed", `${b} is credited but no stop shows it.`);
  const manifest = byPath.get(MANIFEST);
  if (manifest && manifest.bytes > MAP_LIMITS.manifest_bytes) no(MANIFEST, "is too large: the voyage's text does not belong in it.");
  /* What is not a picture, the manifest or a plain note has no business here. This is what keeps programs out: they are
     refused by what a package may hold, not by a list of what is dangerous. */
  for (const f of files) {
    if (f.path === MANIFEST || used.has(f.path) || /^(readme\.md|licen[cs]e(\.md|\.txt)?)$/i.test(f.path)) continue;
    no(f.path, "is not used by any stop. A package holds its pictures, the manifest, a README and a LICENSE; leave the rest elsewhere in your repository.");
  }
  if (bytes > MAP_LIMITS.package_bytes) no("package", `weighs ${(bytes / 1e6).toFixed(1)} MB in all; at most ${MAP_LIMITS.package_bytes / 1e6} MB.`);
  return done();
}

/** Size of a WebP from its first 30 bytes, or null when the bytes are not one. */
export function webpSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 30) return null;
  const tag = (o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  if (tag(0) !== "RIFF" || tag(8) !== "WEBP") return null;
  const le24 = (o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
  switch (tag(12)) {
    case "VP8X": return { width: le24(24) + 1, height: le24(27) + 1 };
    case "VP8 ": return b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a
      ? { width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff } : null;
    case "VP8L": return b[20] === 0x2f
      ? { width: 1 + (b[21] | ((b[22] & 0x3f) << 8)), height: 1 + ((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10)) } : null;
    default: return null;
  }
}

/** True when a WebP holds fewer bytes than its own header declares: an upload that stopped halfway. */
export function webpCut(b: Uint8Array): boolean {
  return b.length >= 8 && ((b[4] | (b[5] << 8) | (b[6] << 16) | (b[7] << 24)) >>> 0) + 8 > b.length;
}

/**
 * Where a delivery is read from: one commit of a public repository on a host we know. The commit is the whole point: a
 * branch can change after we have looked, a commit cannot. Returns null for anything else, so no other host is contacted.
 */
export function rawFileUrl(d: { repo: string; commit: string; path?: string }, file: string): string | null {
  const m = /^https:\/\/(github\.com|gitlab\.com|codeberg\.org)\/([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+)\/?$/.exec(d.repo);
  if (!m || !/^[0-9a-f]{40}$/.test(d.commit)) return null;
  const host = m[1], name = m[2].replace(/\.git$/, "");
  const dir = (d.path ?? "").replace(/^\/+|\/+$/g, "");
  const parts = [...name.split("/"), ...dir.split("/"), ...file.split("/")].filter(Boolean);
  if (parts.some((p) => p === "." || p === ".." || !/^[A-Za-z0-9._ -]+$/.test(p))) return null;
  // GitLab keeps "-" for its own routes: "group/project/-/raw/main" would put a branch where the commit must be.
  if (name.split("/").includes("-")) return null;
  if (host !== "gitlab.com" && name.split("/").length !== 2) return null;
  const tail = [...dir.split("/"), ...file.split("/")].filter(Boolean).map(encodeURIComponent).join("/");
  if (host === "github.com") return `https://raw.githubusercontent.com/${name}/${d.commit}/${tail}`;
  if (host === "gitlab.com") return `https://gitlab.com/${name}/-/raw/${d.commit}/${tail}`;
  return `https://codeberg.org/${name}/raw/commit/${d.commit}/${tail}`;
}
