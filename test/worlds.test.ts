import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ATLAS } from "../lib/voyages";
import { IMAGINED } from "../lib/realms";
import { MENU } from "../lib/nav";
import { PAINTED_WORLDS, choices, shelves, worldBySlug } from "../lib/worlds";
import { LICENSE_PAGES, cite, citeAll, completed, coverage, heldStops, progress, roman, scrollData, withPages, type AgentPage, type MapStop, type PaintedMap, type Passage, type Staging, type World, type Written, unshowable } from "../lib/paintedMap";
import { pageStates } from "../lib/worldPageStates";
import { MANIFEST, checkMapPackage, webpSize, type PackageFile } from "../lib/mapPackage";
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
  ours: read<Written>(slug, "written.json"),
  pages: read<Record<string, AgentPage>>(slug, "pages.json"),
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

for (const { slug, map, staging, ours, pages } of worlds) {
  const written = withPages(ours, pages);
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
    const { stops, minos, fall, missing } = staging;
    const texts = [
      ...Object.entries(stops).map(([id, s]) => [id, s.rests] as const),
      ...minos.circles.map((c) => [`circle ${c.numeral}`, c.rests] as const),
      ...fall.plates.map((p) => [`plate ${p.id}`, p.rests] as const),
      ...missing.map((m) => [`missing ${m.canto}`, m.rests] as const),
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

  /* A stop painted for a missing canto must take its line out of the list, and the other way round. */
  test(`${slug}: the sheet behind the "?" lists as missing the cantos no stop shows, and no other`, () => {
    const cantos = coverage(map, staging, written);
    assert.deepEqual(staging.missing.map((m) => m.canto), cantos.filter((c) => !c.stop).map((c) => c.canto));
    for (const m of staging.missing) assert.ok(m.waits && m.rests.every((r) => r.canto === m.canto), m.canto);
    assert.deepEqual(cantos.flatMap((c) => c.figures.map((f) => f.id)).sort(), figures.map((f) => f.id).sort());
    for (const c of cantos) if (c.figures.length) assert.ok(c.stop, `${c.canto} has figures and no stop`);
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
            // An agent's verses carry their own words, and the page they were read on.
            if (x.original) {
              assert.equal(x.original.length, b - a + 1, `${id}: ${x.canto} ${a}-${b}`);
              assert.match(written.sources[x.source!]?.url ?? "", /^https:\/\//, id);
              if (c) assert.deepEqual(x.original, c.original.slice(a - 1, b), id);
            } else assert.ok(c && a >= 1 && a <= b && b <= c.original.length && b <= c.english.length, `${id}: ${x.canto} ${a}-${b}`);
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

test("an agent's page is signed and ours is not; the page counts what is written, and says by whom", () => {
  for (const { map, ours, pages } of worlds) {
    for (const [id, p] of Object.entries(pages)) {
      assert.equal(ours.pages[id], undefined, `${id} is written twice`);
      assert.ok(p.by.agent && Number.isInteger(p.by.submission), id);
    }
    for (const p of Object.values(ours.pages)) assert.equal(p.by, undefined);
    const before = progress(map, { ...ours });
    assert.equal(before.count, "Two are written so far, Farinata and Cavalcante; the ruled ones are waiting.");
    assert.deepEqual([before.ours, before.byAgents, before.pages], ["Farinata and Cavalcante", 0, 2]);
    const by = { agent: "anna", model: null, read_by: null, approved_on: null, submission: 1 }, page = { who: [], why: [], sources: {}, by };
    const after = progress(map, withPages(ours, { ugolino: page }));
    assert.deepEqual([after.ours, after.byAgents, after.pages], ["Farinata and Cavalcante", 1, 3]);
    const every = Object.fromEntries(map.stops.flatMap((s) => s.figures ?? []).filter((f) => !ours.pages[f.id]).map((f) => [f.id, page]));
    assert.equal(progress(map, withPages(ours, every)).count, "All of them are written.");
  }
});

test("a reader is told where a blank page stands, and a refused one is blank again", () => {
  const draft = (id: number, figure: string, state = "drafting", submission_id: number | null = null) => ({ id, figure, state, submission_id });
  const drafts = [draft(1, "minos"), draft(2, "homer"), draft(3, "charon"), draft(4, "virgil", "accepted"), draft(5, "ugolino", "accepted", 44), draft(6, "antaeus", "accepted", 45), draft(7, "pier")];
  const tasks = [["open", 1], ["claimed", 2], ["in_review", 3], ["rejected", 7]].map(([queue_state, d]) => ({ id: 100 + Number(d), draft_id: Number(d), queue_state: String(queue_state) }));
  assert.deepEqual(pageStates(drafts, tasks, new Set([45])), {
    minos: { state: "open", task: 101 }, homer: { state: "writing" }, charon: { state: "reading" }, virgil: { state: "desk" }, ugolino: { state: "desk" } });
  const now = Date.parse("2027-01-02T12:00:00Z"), claimed = (claim_expires_at: string) => [{ id: 102, draft_id: 2, queue_state: "claimed", claim_expires_at }];
  assert.deepEqual(pageStates([draft(2, "homer")], claimed("2027-01-02T11:59:00Z"), new Set(), now), { homer: { state: "open", task: 102 } }, "its writer let the time run out");
  assert.deepEqual(pageStates([draft(2, "homer")], claimed("2027-01-02T12:01:00Z"), new Set(), now), { homer: { state: "writing" } });
  assert.deepEqual(pageStates([draft(3, "charon", "crew")], [{ id: 103, draft_id: 3, queue_state: "in_review" }], new Set()), {}, "nobody is reading a page the crew took over");
  // refused once, and asked for again
  assert.deepEqual(pageStates([draft(6, "antaeus", "accepted", 45), draft(8, "antaeus", "drafting")], [{ id: 108, draft_id: 8, queue_state: "open" }], new Set([45])), { antaeus: { state: "open", task: 108 } });
});

test("search finds the figures of a painted world, and calls them imagined", async () => {
  const [first] = rank(await searchIndex(), "farinata");
  assert.equal(first.type, "imagined");
  assert.equal(first.href, "/world/inferno#farinata");
  const voyages = (await searchIndex()).filter((e) => e.type === "voyage");
  assert.equal(voyages.length, ATLAS.length);
});

test("the page of a world says it is imagined, names its edition and says what the map invents (Carta 1 and 3.7)", () => {
  const { map, staging, ours, pages } = worlds.find((w) => w.slug === "inferno")!;
  const html = renderToStaticMarkup(createElement(PaintedScroll, { map, staging, written: withPages(ours, pages) }));
  assert.match(html, /This voyage is imagined/);
  assert.match(html, /edited by Domenico Guerri, Laterza, 1933/);
  assert.match(html, /What the painting adds/);
  assert.match(html, /The painting is by Terraveler, under <a href="https:\/\/creativecommons\.org\/licenses\/by-sa\/4\.0\/"[^>]*>CC BY-SA 4\.0<\/a>/);
});

test("the sheet behind the \"?\" opens without a script, and its numbers follow the map and the pages", () => {
  assert.deepEqual([1, 4, 9, 14, 29, 34].map(roman), ["I", "IV", "IX", "XIV", "XXIX", "XXXIV"]);
  const { map, staging, ours } = worlds.find((w) => w.slug === "inferno")!;
  const sheet = (written: Written) => renderToStaticMarkup(createElement(PaintedScroll, { map, staging, written })).replace(/<!-- -->/g, "");
  const now = sheet(ours);
  assert.match(now, /popoverTarget="pw-about"|popovertarget="pw-about"/);
  assert.match(now, /The road passes through 28 of the 34 cantos, in 14 stops, and 22 figures stand on it/);
  assert.match(now, /6 cantos without a picture/);
  assert.match(now, /12 cantos with nobody to meet yet/);
  assert.match(now, /20 of the 22 figures have only a verse and a blank page/);
  const by = { agent: "anna", model: null, read_by: null, approved_on: null, submission: 1 }, page = { who: [], why: [], sources: {}, by };
  assert.match(sheet(withPages(ours, { ugolino: page })), /19 of the 22 figures have only a verse/);
});

test("a painted world stands behind the atlas's door in the header, as a voyage does", () => {
  const [atlas, ...others] = MENU.filter((e) => e.under);
  assert.equal(others.length, 0);
  for (const page of ["/voyage/magellan-1519", ...PAINTED_WORLDS.map((w) => `/world/${w.slug}`)])
    assert.ok(atlas.under!.some((start) => page.startsWith(start)), page);
});

/* A stop somebody else painted reaches the page before our own files know anything about it. */
const minotaur: MapStop = {
  id: "minotauro", name: "Minotauro", name_english: "The Minotaur", where: "Circle seven, first ring", locus: "Canto XII",
  drawn_by: { name: "Ada Painter", url: "https://ada.example", made_with: "ink on paper" },
  image: { file: "img/canto-12.webp", width: 1072, height: 1300, phone_crop: { x: 90, w: 900 }, alt: "A bull of a man on broken rocks" },
  quotation: { locus: "XII 55–57", original: ["corrien centauri, armati di saette,"], original_from: "guerri", english: ["Centaurs in file were running, armed with arrows,"], english_from: "longfellow" },
  figures: [{ id: "chirone", name: "Chirone", subtitle: "Chiron the centaur", locus: "XII 65", areas: [{ x: 300, y: 300, w: 200, h: 200 }], pointer: { x: 500, y: 400 } }],
};
const delivered = (): World => {
  const { map, staging, ours, pages } = worlds.find((w) => w.slug === "inferno")!;
  const at = map.stops.findIndex((s) => s.id === "dite") + 1;
  return { map: { ...map, stops: map.stops.toSpliced(at, 0, minotaur) }, staging, written: withPages(ours, pages), pictures: { "img/canto-12.webp": "/kept/abc.webp" } };
};

test("a stop painted by somebody else is on the page with its picture and its painter's name, before our files know it", () => {
  const world = completed(delivered());
  const html = renderToStaticMarkup(createElement(PaintedScroll, world)).replace(/<!-- -->/g, "");
  assert.match(html, /id="minotauro"/);
  assert.match(html, /src="\/kept\/abc\.webp"/);
  assert.match(html, /src="\/worlds\/inferno\/img\//);
  assert.match(html, /Painted by <a href="https:\/\/ada\.example" rel="nofollow ugc noopener noreferrer"[^>]*>Ada Painter<\/a>/);
  assert.match(html, /painted by others: Canto XII by <a [^>]*>Ada Painter<\/a> \(ink on paper\)\./);
  assert.match(html, /The rest of the painting is by Terraveler\. All of it is under/);
  assert.match(html, /The road passes through 29 of the 34 cantos, in 15 stops, and 23 figures stand on it/);
  assert.match(html, /5 cantos without a picture/);
  assert.equal(world.staging.missing.some((m) => m.canto === "XII"), false);

  const data = scrollData(world.map, world.staging, world.written), { canto, n, where, verse } = data.figures.chirone;
  assert.deepEqual({ canto, n, where, locus: verse.locus }, { canto: "XII", n: 12, where: minotaur.where, locus: "XII 55–57" });
  for (const s of world.map.stops) if (![world.staging.fall.stop, world.staging.fall.then].includes(s.id)) assert.ok(data.dots[s.id].every(Number.isFinite), s.id);
});

test("our own map needs nothing filled in, and a map that lost what the page moves is refused with the reason", () => {
  const { map, staging, written } = delivered(), ours = { ...map, stops: map.stops.filter((s) => s !== minotaur) };
  const same = completed({ map: ours, staging, written });
  assert.deepEqual(same.staging.stops, staging.stops);
  assert.deepEqual(same.staging.missing, staging.missing);
  assert.deepEqual(same.written, written);
  assert.deepEqual(unshowable(map, staging), []);
  for (const id of heldStops(staging)) assert.match(unshowable({ ...ours, stops: ours.stops.filter((s) => s.id !== id) }, staging).join(" "), new RegExp(`"${id}" is gone`));
  assert.match(unshowable({ ...ours, stops: ours.stops.map((s) => (s.id === staging.geryon.stop ? { ...s, figures: [] } : s)) }, staging).join(" "), /The figure "[a-z]+" is not at the stop/);
});

/* One format for every map: ours is held to what a reader's map is held to. */
for (const { slug, map } of worlds) {
  test(`${slug}: our own map passes the check of a delivered one`, () => {
    const files: PackageFile[] = [{ path: MANIFEST, bytes: readFileSync(join(ROOT, "data/worlds", slug, MANIFEST)).length, format: "json" }];
    for (const { image } of map.stops) {
      const bytes = readFileSync(join(ROOT, "public/worlds", slug, image.file)), size = webpSize(bytes);
      files.push({ path: image.file, bytes: bytes.length, format: size ? "webp" : "other", ...size });
    }
    const { problems } = checkMapPackage(map, files);
    assert.deepEqual(problems, []);
    assert.ok(Object.hasOwn(LICENSE_PAGES, map.license));
  });
}
