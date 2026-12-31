import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ATLAS } from "../lib/voyages";
import { IMAGINED } from "../lib/realms";
import { MENU } from "../lib/nav";
import { PAINTED_WORLDS, choices, shelves, worldBySlug } from "../lib/worlds";
import { cite, citeAll, scrollData, type PaintedMap, type Passage, type Staging, type Written } from "../lib/paintedMap";
import { rank, searchIndex } from "../lib/search-index";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import PaintedScroll from "../components/world/PaintedScroll";

const ROOT = join(import.meta.dirname, "..");
const read = <T>(slug: string, file: string): T => JSON.parse(readFileSync(join(ROOT, "data/worlds", slug, file), "utf8"));
const worlds = PAINTED_WORLDS.map(({ slug }) => ({
  slug,
  map: read<PaintedMap>(slug, "terraveler-map.json"),
  staging: read<Staging>(slug, "staging.json"),
  written: read<Written>(slug, "written.json"),
}));

test("a painted world is listed beside the realms and never among the voyages", () => {
  const last = shelves().at(-1)!;
  assert.equal(last.id, IMAGINED.id);
  assert.equal(last.count, PAINTED_WORLDS.length);
  assert.equal(shelves().filter((s) => s.id !== IMAGINED.id).reduce((n, s) => n + s.count, 0), ATLAS.length);
  for (const w of PAINTED_WORLDS) {
    assert.equal(ATLAS.some((v) => v.slug === w.slug), false);
    assert.equal(w.href, `/world/${w.slug}`);
    assert.equal(worldBySlug(w.slug), w);
  }
  assert.deepEqual(choices(ATLAS, IMAGINED.id).flatMap((g) => g.items.map((i) => i.href)), PAINTED_WORLDS.map((w) => w.href));
  assert.equal(choices(ATLAS, "earth").flatMap((g) => g.items).length, ATLAS.length);
});

for (const { slug, map, staging, written } of worlds) {
  const figures = map.stops.flatMap((s) => (s.figures ?? []).map((f) => ({ ...f, stop: s })));

  test(`${slug}: every picture the map and its staging name is on disk`, () => {
    const files = [
      ...map.stops.map((s) => s.image.file), staging.opening, staging.initial, "stage/lozenges.webp",
      staging.minos.tail, staging.geryon.pit, staging.geryon.sprite, staging.fall.globe, ...staging.fall.sides,
    ];
    for (const f of files) assert.ok(existsSync(join(ROOT, "public/worlds", slug, f)), `${f} is missing`);
    assert.ok(existsSync(join(ROOT, "public", worldBySlug(slug)!.card.url)));
  });

  test(`${slug}: stops are in order, and every place to touch is inside its picture`, () => {
    assert.equal(map.slug, slug);
    assert.deepEqual(map.stops.map((s) => s.seq), map.stops.map((_, i) => i + 1));
    assert.equal(new Set(map.stops.map((s) => s.id)).size, map.stops.length);
    assert.equal(new Set(figures.map((f) => f.id)).size, figures.length);
    for (const f of figures) {
      const { width, height } = f.stop.image;
      assert.ok(f.pointer.x >= 0 && f.pointer.x <= width && f.pointer.y >= 0 && f.pointer.y <= height, `${f.id}: pointer`);
      for (const a of f.areas) assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= width && a.y + a.h <= height, `${f.id}: area`);
    }
  });

  test(`${slug}: every stop has its caption, and what the script moves is on the map`, () => {
    const { minos, geryon, fall } = staging, ids = new Set(map.stops.map((s) => s.id));
    for (const s of map.stops) {
      if (s.id === fall.stop || s.id === fall.then) continue;
      assert.ok(staging.stops[s.id]?.caption, `${s.id} has no caption`);
    }
    for (const id of [minos.stop, geryon.stop, fall.stop, fall.then]) assert.ok(ids.has(id), `${id} is not a stop`);
    for (const id of [geryon.figure, fall.figure]) assert.ok(figures.some((f) => f.id === id), `${id} is not a figure`);
    assert.equal(minos.circles.length, 9);
    for (const c of minos.circles) if (c.stop) assert.ok(ids.has(c.stop), `circle ${c.numeral} leads nowhere`);
  });

  /* The words beside the road are ours, and an agent's rule is ours too. */
  test(`${slug}: every short text of ours names the verses it rests on`, () => {
    const { stops, minos, fall } = staging;
    const texts = [
      ...Object.entries(stops).map(([id, s]) => [id, s.rests] as const),
      ...minos.circles.map((c) => [`circle ${c.numeral}`, c.rests] as const),
      ...fall.plates.map((p) => [`plate ${p.id}`, p.rests] as const),
    ];
    for (const [id, rests] of texts) {
      assert.ok(rests?.length, `${id} rests on nothing`);
      for (const { canto, lines: [a, b] } of rests) {
        assert.match(canto, /^[IVXLC]+$/, id);
        assert.ok(Number.isInteger(a) && a >= 1 && a <= b && b <= (written.cantos[canto]?.original.length ?? Infinity), `${id}: ${canto} ${a}-${b}`);
      }
      assert.match(citeAll(rests), /^Canto [IVXLC]+, \d/, id);
    }
  });

  test(`${slug}: every figure says who it is with a verse, in both tongues`, () => {
    assert.deepEqual(Object.keys(written.figures).sort(), figures.map((f) => f.id).sort());
    for (const [id, f] of Object.entries(written.figures)) {
      assert.ok(f.question && f.verse.original.length && f.verse.english.length, id);
      assert.ok(cite(f.verse.locus).startsWith("Canto "), id);
    }
    const data = scrollData(map, staging, written);
    assert.equal(Object.keys(data.figures).length, figures.length);
  });

  /* The rule agents are held to, applied to our own examples first. */
  test(`${slug}: every written paragraph rests on a passage that exists`, () => {
    for (const [id, page] of Object.entries(written.pages)) {
      assert.ok(written.figures[id], `${id} has a page and is not on the map`);
      for (const p of [...page.who, ...page.why]) {
        assert.ok(p.passages.length, `${id}: a paragraph without a source: ${p.text.slice(0, 60)}`);
        for (const x of p.passages as Passage[]) {
          if ("canto" in x) {
            const c = written.cantos[x.canto], [a, b] = x.lines;
            assert.ok(c && a >= 1 && a <= b && b <= c.original.length && b <= c.english.length, `${id}: ${x.canto} ${a}-${b}`);
          } else {
            assert.ok(x.text.trim().length > 0, id);
            assert.match(written.sources[x.source]?.url ?? "", /^https:\/\//, `${id}: ${x.source}`);
          }
        }
      }
    }
    for (const [n, c] of Object.entries(written.cantos)) {
      assert.equal(c.original.length, c.english.length, `Canto ${n}: the two texts do not run together`);
      for (const [who, spans] of Object.entries(c.speakers)) {
        assert.ok(written.figures[who], who);
        for (const [a, b] of spans) assert.ok(a >= 1 && a <= b && b <= c.original.length, `${who} ${a}-${b}`);
      }
    }
  });

  /* A verse on a figure's page and the same verse inside a whole canto must be one text. */
  test(`${slug}: a verse quoted alone is the verse of its canto`, () => {
    let checked = 0;
    for (const [id, f] of Object.entries(written.figures)) {
      const c = written.cantos[f.canto], m = f.verse.locus.match(/ (\d+)(?:–(\d+))?$/);
      if (!c || !m) continue;
      const a = Number(m[1]), b = Number(m[2] ?? m[1]);
      assert.deepEqual(f.verse.original, c.original.slice(a - 1, b), id);
      assert.deepEqual(f.verse.english, c.english.slice(a - 1, b), id);
      checked++;
    }
    assert.ok(checked > 0);
  });
}

test("search finds the figures of a painted world, and calls them imagined", async () => {
  const [first] = rank(await searchIndex(), "farinata");
  assert.equal(first.type, "imagined");
  assert.equal(first.href, "/world/inferno#farinata");
  const voyages = (await searchIndex()).filter((e) => e.type === "voyage");
  assert.equal(voyages.length, ATLAS.length);
});

test("the page of a world says it is imagined, names its edition and says what the map invents (Carta 1 and 3.7)", () => {
  const { map, staging, written } = worlds.find((w) => w.slug === "inferno")!;
  const html = renderToStaticMarkup(createElement(PaintedScroll, { map, staging, written }));
  assert.match(html, /This voyage is imagined/);
  assert.match(html, /edited by Domenico Guerri, Laterza, 1933/);
  assert.match(html, /What the painting adds/);
});

test("a painted world stands behind the atlas's door in the header, as a voyage does", () => {
  const [atlas, ...others] = MENU.filter((e) => e.under);
  assert.equal(others.length, 0);
  for (const page of ["/voyage/magellan-1519", ...PAINTED_WORLDS.map((w) => `/world/${w.slug}`)])
    assert.ok(atlas.under!.some((start) => page.startsWith(start)), page);
});
