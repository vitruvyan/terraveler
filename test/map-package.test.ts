import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { checkMapPackage, MAP_FORMAT, MAP_LIMITS, MANIFEST, rawFileUrl, TOUCH, webpSize, type PackageFile } from "@/lib/mapPackage";

const alt = "A dark wood under a gold sky, with two men meeting.";
const base = () => ({
  format: MAP_FORMAT, slug: "a-world", title: "A world", license: "CC-BY-4.0", made_with: "ink", layout: "scroll",
  work: { title: "W", author: "A", nature: "imagined" }, author: { name: "N" },
  texts: [{ id: "ed", title: "T", language: "it", license: "PD", source_url: "https://it.wikisource.org/wiki/X" }],
  stops: [1, 2, 3].map((n) => ({ seq: n, id: `s${n}`, name: `S${n}`, locus: `Canto ${n}`,
    image: { file: `img/${n}.webp`, width: 1000, height: 1000, alt } as Record<string, unknown>,
    quotation: { locus: "I 1", original: ["Nel mezzo"], original_from: "ed" },
    figures: [{ id: `f${n}`, name: "F", areas: [{ x: 10, y: 10, w: 100, h: 100 }], pointer: { x: 200, y: 200 } }] as Record<string, unknown>[] })),
});
const files = (): PackageFile[] => [{ path: MANIFEST, bytes: 900, format: "json" },
  ...[1, 2, 3].map((n) => ({ path: `img/${n}.webp`, bytes: 5e5, format: "webp" as const, width: 1500, height: 1500 }))];
const problems = (edit: (m: any, f: PackageFile[]) => void) => { const m = base(), f = files(); edit(m, f); return checkMapPackage(m, f).problems.map((p) => `${p.at}: ${p.say}`).join("\n"); };

test("a sound package passes, as a scroll and as a sheet", () => {
  assert.equal(problems(() => {}), "");
  assert.equal(problems((m, f) => {
    m.layout = "sheet"; m.image = m.stops[0].image; f.splice(2);
    m.stops.forEach((s: any, i: number) => { delete s.image; delete s.figures; s.areas = [{ x: 1, y: 1, w: 9, h: 9 }]; s.pointer = { x: 100 + 300 * i, y: 100 }; });
  }), "");
});

test("no program travels in a package, whatever it is called", () => {
  for (const p of ["main.js", "img/scene.svg", "index.html", "world.wasm", "img/4.webp"]) assert.match(problems((_m, f) => f.push({ path: p, bytes: 9, format: "other" })), /not used by any stop/, p);
  assert.match(problems((m, f) => { m.stops[0].image.file = "../secret.webp"; f.push({ path: "../secret.webp", bytes: 9, format: "webp", width: 1500, height: 1500 }); }), /inside the package/);
  assert.match(problems((_m, f) => { f[1] = { path: "img/1.webp", bytes: 130, format: "other" }; }), /not a WebP/);
});

test("the author hears everything at once, and where", () => {
  const said = problems((m, f) => {
    m.work.nature = "documented"; m.license = "CC-BY-NC-4.0"; m.stops[1].image.alt = ""; m.stops[2].image.height = 1200;
    m.stops[0].figures[0].areas[0].w = 5000; m.stops[0].quotation.original_from = "nobody"; f[2].bytes = 2e6;
  });
  for (const w of [/work\.nature/, /^license/m, /stops\[1\]\.image\.alt/, /stops\[2\]\.image\.height/, /stops\[0\]\.figures\[0\]\.areas\[0\]/, /original_from/, /img\/2\.webp: weighs 2\.0 MB/]) assert.match(said, w);
});

test("what passes reads the same further on", () => {
  assert.match(problems((m) => { m.license = " CC-BY-4.0"; m.stops[0].quotation.original_from = "ed "; m.texts[0].language = "Italian"; m.stops[0].figures[0].centre = { x: -9, y: 5, r: 1 }; }),
    /license: must not begin[^]*language: must be a language code[^]*original_from: must not begin[^]*centre: falls outside/);
  assert.equal(problems((m) => { m.invented = "The bridge."; }), "");
});

test("marks must be reachable and apart on a phone", () => {
  assert.match(problems((m) => { m.stops[0].figures.push({ id: "g", name: "G", areas: [{ x: 1, y: 1, w: 5, h: 5 }], pointer: { x: 250, y: 200 } }); }), /too close to stops\[0\]\.figures\[0\]/);
  assert.match(problems((m) => { m.stops[0].image.phone_crop = { x: 400, w: 500 }; }), /outside phone_crop/);
});

test("what passes can be shown as it is: no unknown key, no odd type, no script address", () => {
  const said = problems((m) => { m.author.url = "javascript:alert(1)"; m.stops[0].name_english = { a: 1 }; m.stops[0].figures[0].centre = "junk"; m.stops[1].pointr = 1; });
  for (const w of [/author\.url/, /stops\[0\]\.name_english/, /figures\[0\]\.centre/, /stops\[1\]\.pointr: is not part/]) assert.match(said, w);
});

test("nothing unchecked rides along to the editor's page", () => {
  const said = problems((m) => { m.image = m.stops[0].image; m.stops[0].pointer = { x: 1, y: 1 }; m.stops[0].figures[0].pointer.name = { a: 1 }; m.stops[1].image.phone_crop = { x: 0, w: 1 }; m.slug = " a-world "; });
  for (const w of [/^image: belongs to a sheet/m, /stops\[0\]\.pointer: belongs to a sheet/, /figures\[0\]\.pointer\.name: is not part/, /phone_crop: must lie/, /^slug/m]) assert.match(said, w);
  assert.match(problems((m) => { m.layout = "sheet"; m.image = { ...m.stops[0].image }; }), /stops\[0\]\.image: belongs to a scroll/);
});

test("a name the archive could not keep is refused here", () => {
  assert.equal(problems((m) => { m.slug = "a".repeat(MAP_LIMITS.slug); }), "");
  assert.match(problems((m) => { m.slug = "a".repeat(MAP_LIMITS.slug + 1); }), /^slug: .*at most 60/m);
  assert.match(fs.readFileSync("supabase/map_deliveries.sql", "utf8"), new RegExp(`length\\(world\\) <= ${MAP_LIMITS.slug} `));
});

test("rubbish is refused, never thrown on", () => {
  for (const v of [null, [], "x", 3, {}, { stops: [null, 1] }, { ...base(), stops: [{ figures: [null], image: 4, quotation: 2 }] }]) assert.equal(checkMapPackage(v, []).ok, false);
});

test("a delivery is one commit on a known host", () => {
  const c = "a".repeat(40);
  assert.equal(rawFileUrl({ repo: "https://github.com/o/r", commit: c, path: "maps/x" }, MANIFEST), `https://raw.githubusercontent.com/o/r/${c}/maps/x/${MANIFEST}`);
  assert.equal(rawFileUrl({ repo: "https://gitlab.com/g/sub/r.git", commit: c }, "img/1.webp"), `https://gitlab.com/g/sub/r/-/raw/${c}/img/1.webp`);
  assert.equal(rawFileUrl({ repo: "https://codeberg.org/o/r/", commit: c }, "a.webp"), `https://codeberg.org/o/r/raw/commit/${c}/a.webp`);
  for (const [repo, commit, path] of [["https://evil.example/o/r", c], ["http://github.com/o/r", c], ["https://github.com@evil.example/o/r", c], ["https://github.com/o/r", "main"], ["https://github.com/o/r", c, "../x"], ["https://github.com/o/../r", c], ["https://github.com/o/r?x", c], ["https://gitlab.com/g/p/-/raw/main", c]] as string[][])
    assert.equal(rawFileUrl({ repo, commit, path }, MANIFEST), null, repo);
});

test("WebP sizes are read from the bytes", () => {
  const b = new Uint8Array(30); const put = (o: number, s: string) => [...s].forEach((ch, i) => { b[o + i] = ch.charCodeAt(0); });
  put(0, "RIFF"); put(8, "WEBP"); put(12, "VP8 "); b.set([0x9d, 0x01, 0x2a, 0x48, 0x06, 0xcb, 0x07], 23);
  assert.deepEqual(webpSize(b), { width: 1608, height: 1995 });
  assert.equal(webpSize(new TextEncoder().encode("version https://git-lfs.github.com/spec/v1\n")), null);
});

test("the guide states the numbers the check applies", () => {
  const g = fs.readFileSync("docs/DRAW_A_MAP.md", "utf8"), L = MAP_LIMITS;
  for (const s of [`${L.picture_width.min} to ${L.picture_width.max} pixels`, `at most ${L.picture_height_max} pixels`, `${L.picture_bytes / 1e6} MB a picture, ${L.package_bytes / 1e6} MB in all`,
    `${L.stops.min} to ${L.stops.max}`, `${L.alt.min} to ${L.alt.max} characters`, `at least ${TOUCH} pixels`, MANIFEST]) assert.ok(g.includes(s), s);
});
