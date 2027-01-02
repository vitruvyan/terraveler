import test from "node:test";
import assert from "node:assert/strict";
import { acceptedCovers, acceptedMap, folderUrl, openingLine, readerMap } from "../lib/readerMap";

const sha = (c: string) => c.repeat(64);
const image = (file: string) => ({ file, width: 1000, height: 1500, alt: "A hill" });
const manifest = (over: object = {}): any => ({
  slug: "orlando", title: "Orlando", layout: "scroll", license: "CC-BY-4.0", made_with: "Ink",
  work: { title: "Orlando furioso", author: "Ludovico Ariosto", year: "1516" }, author: { name: "Ada" },
  texts: [{ id: "it", title: "Orlando furioso", language: "it", source_url: "https://example.org/it" }, { id: "en", title: "Rose", language: "en", source_url: "https://example.org/en" }],
  stops: [{ id: "moon", name: "Luna", where: "The Moon", locus: "XXXIV 70", image: image("img/1.webp"),
    quotation: { original: ["Tutta la sfera varcano del fuoco"], original_from: "it", english: ["They cross"], english_from: "en", locus: "XXXIV 70" },
    figures: [{ id: "astolfo", name: "Astolfo", subtitle: "Paladin", locus: "XXXIV 68", areas: [{ x: 1, y: 2, w: 3, h: 4 }], pointer: { x: 5, y: 6 } }] }],
  ...over,
});
const row = (over: object = {}) => ({ manifest: manifest(), files: [{ path: "img/1.webp", sha256: sha("a") }], repo: "https://github.com/ada/orlando", commit_sha: "b".repeat(40), folder: "map", ...over });

test("a map is read from the pictures we kept, never from its author's repository", () => {
  const m = readerMap(row())!;
  assert.equal(m.stops[0].picture!.src, `/api/worlds/picture/${sha("a")}`);
  assert.deepEqual(m.stops[0].picture!.crop, { x: 0, w: 1000 });
  assert.deepEqual(m.stops[0].quotation, { original: ["Tutta la sfera varcano del fuoco"], lang: "it", english: ["They cross"], source: "XXXIV 70. Orlando furioso. Rose" });
  assert.equal(m.stops[0].marks[0].id, "moon/astolfo");
  assert.equal(m.stops[0].marks[0].note, "Paladin, XXXIV 68");
  assert.equal(m.original, `https://github.com/ada/orlando/tree/${"b".repeat(40)}/map`);
  assert.equal(readerMap(row({ files: [] })), null, "a picture we do not hold is not guessed");
});

test("every licence is named, and what several hands made keeps its own", () => {
  const m = readerMap(row({ manifest: manifest({ texts: [{ id: "it", title: "T", language: "it", license: "PD", source_url: "https://example.org" }],
    borrowed: [{ file: "img/1.webp", title: "Ship", creator: "B", date: "1900", license: "CC-BY-SA-4.0", source_url: "https://example.org/s" }] }) }))!;
  assert.deepEqual(m.texts[0].licence, { name: "public domain" });
  assert.ok(m.borrowed[0].licence!.url);
});

test("on a sheet the stop itself is what is touched", () => {
  const stops = [{ id: "moon", name: "Luna", pointer: { x: 10, y: 20 } }];
  const m = readerMap(row({ manifest: manifest({ layout: "sheet", image: image("img/1.webp"), stops }) }))!;
  assert.equal(m.sheet!.width, 1000); assert.equal(m.stops[0].picture, undefined);
  assert.deepEqual(m.stops[0].place_mark!.pointer, { x: 10, y: 20 });
});

test("the page says first that nobody made the journey", () => {
  const say = (author: string, year?: string) => openingLine({ work: { title: "x", author, year } as any, author: { name: "Ada" } });
  assert.equal(say("Ariosto", "1516"), "Nobody made this journey. Ariosto wrote it in 1516 and Ada drew it.");
  assert.equal(say("Ariosto", "about 1516"), "Nobody made this journey. Ariosto wrote it, about 1516, and Ada drew it.");
  assert.equal(say("Anonymous"), "Nobody made this journey. Somebody whose name is lost wrote it and Ada drew it.");
});

test("the original files are linked at the version we looked at", () => {
  const c = "c".repeat(40);
  assert.equal(folderUrl("https://gitlab.com/a/b/c/", c, ""), `https://gitlab.com/a/b/c/-/tree/${c}`);
  assert.equal(folderUrl("https://codeberg.org/a/b", c, "my map/x"), `https://codeberg.org/a/b/src/commit/${c}/my%20map/x`);
  assert.equal(folderUrl("https://evil.example/a/b", c, ""), null);
});

test("only an accepted whole map from its author's repository is asked for, and our own worlds never", async () => {
  const asked: string[] = [], read = async (_m: string, p: string) => { asked.push(p); return [row()]; };
  assert.equal((await acceptedMap("orlando", read))!.title, "Orlando");
  for (const want of ["status=eq.accepted", "kind=eq.whole", "tree_sha=is.null", "withdrawn_at=is.null", "world=eq.orlando"]) assert.ok(asked[0].includes(want), want);
  assert.equal(await acceptedMap("inferno", read), null);
  assert.equal(await acceptedMap("a&status=eq.waiting", read), null);
  assert.equal(asked.length, 1);
});

test("the list has one line a world, the newest", async () => {
  const r = (world: string, title: string) => ({ world, title, files: [{ path: "img/1.webp", sha256: sha("a") }], work: { author: "Ariosto", year: "1516" }, author: { name: "Ada" }, sheet: null, first: image("img/1.webp") });
  const covers = await acceptedCovers(async () => [r("orlando", "New"), r("orlando", "Old"), r("inferno", "Ours")]);
  assert.deepEqual(covers.map((c) => [c.title, c.by, c.drawn_by]), [["New", "Ariosto, 1516", "Ada"]]);
  const many = [...Array(100).fill(r("orlando", "New")), r("utopia", "Utopia")];
  const paged = await acceptedCovers(async (_m, p) => { const at = Number(/offset=(\d+)/.exec(p)![1]); return many.slice(at, at + 100); });
  assert.deepEqual(paged.map((c) => c.slug), ["orlando", "utopia"], "a hundred versions of one world hide no other");
});
