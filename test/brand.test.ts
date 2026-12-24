import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { MARK_DISPLAY, MARK_SMALL } from "../components/markPaths";

const ROOT = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

/* The mark is one drawing (art/orbis.py) written to several places. If one
   of them is edited by hand the cuts drift apart, which is how the emblem came
   to be three different pictures before. */
test("every copy of the mark carries the drawing the component draws", () => {
  assert.ok(read("public/brand/orbis.svg").includes(MARK_DISPLAY), "the display cut on disk is not the component's");
  assert.ok(read("public/brand/orbis-small.svg").includes(MARK_SMALL), "the small cut on disk is not the component's");
  assert.ok(read("app/icon.svg").includes(MARK_SMALL), "the favicon is not the small cut");
});

test("the mark is one ink and no register keeps a cut of its own", () => {
  const css = read("app/brand.css");
  assert.doesNotMatch(css, /classic-sun-(header|dark|micro)/, "a retired emblem cut is still referenced");
  for (const cut of ["header", "dark", "micro"]) {
    assert.equal(existsSync(join(ROOT, `public/brand/classic-sun-${cut}.svg`)), false, `the retired ${cut} cut is back`);
  }
  for (const file of ["public/brand/sun-rose.svg", "public/brand/sun-rose-small.svg", "art/sun-rose.py"]) {
    assert.equal(existsSync(join(ROOT, file)), false, `${file}: Sun Rose was replaced by Orbis and must not come back beside it`);
  }
  assert.match(css, /\.brand-mark\s*\{[^}]*color:\s*var\(--brass\)/, "the mark takes the register's brass");
  for (const file of ["public/brand/orbis.svg", "public/brand/orbis-small.svg"]) {
    const fills = new Set([...read(file).matchAll(/fill="([^"]+)"/g)].map(m => m[1]));
    assert.equal(fills.size, 1, `${file} carries more than one ink`);
  }
});
