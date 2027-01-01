import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { alreadyTold, TOLD } from "../lib/alreadyTold";
import { libraryIn, shelvesOf } from "../lib/sourceShelf";
import { addressOf, missingIn, noteOf, readSuggestion, reasonOf } from "../lib/sourceSuggestion";
import { ATLAS } from "../lib/voyages";

const told = (typed: string) => alreadyTold(typed)?.title ?? null;

test("whoever proposes a voyage we tell learns it while typing", () => {
  assert.match(told("Darwin in Chile")!, /Beagle/);
  assert.match(told("La Pérouse in the Pacific")!, /La Pérouse/);
  assert.match(told("the boudeuse")!, /French Circumnavigation/);
  assert.match(told("Ibn Battuta")!, /Battuta/);
  assert.match(told("COOK, again")!, /Cook/);
  for (const free of ["Zheng He, across the Indian Ocean, from 1405", "John Franklin", "Charles Wilkes", "Marco", ""])
    assert.equal(told(free), null, free);
  assert.equal(TOLD.length, ATLAS.length);
  for (const t of TOLD) assert.ok(t.words.length > 0, t.title);
});

test("the sources are shown by name, one line a library, and never with the editor's notes", () => {
  const row = (host_pattern: string, trust_mode: string, name?: string) => ({ host_pattern, trust_mode, institution: name ? { name } : null, policy: { reason: "nota interna" } });
  const shelves = shelvesOf([
    row("gutenberg.org", "domain_trusted"), row("www.gutenberg.org", "domain_trusted"), row("gutendex.com", "domain_trusted"),
    row("pares.cultura.gob.es", "item_verified"), row("pares.mcu.es", "collection_trusted"),
    row("archive.org", "item_verified"), row("www.example-archive.org", "item_verified"), row("new.example.org", "item_verified", "A New Archive"),
  ]);
  assert.deepEqual(shelves.map((s) => s.items.map((i) => i.name)), [
    ["Project Gutenberg"], ["Portal de Archivos Españoles", "Internet Archive", "www.example-archive.org", "A New Archive"],
  ]);
  assert.doesNotMatch(JSON.stringify(shelves), /nota interna/);
  assert.equal(libraryIn("a herbal on Project Gutenberg", shelves), "Project Gutenberg");
  assert.equal(libraryIn("x https://archive.org/details/y", shelves), "Internet Archive");
  assert.equal(libraryIn("Biblioteca Ambrosiana", shelves), null);
  assert.deepEqual(shelvesOf([]), []);
});

test("an address is told from a shelf mark, and carries no secrets", () => {
  assert.deepEqual(addressOf("https://Digi.Vatlib.it/view/MSS?token=abc#p"), { url: "https://digi.vatlib.it/view/MSS", host: "digi.vatlib.it" });
  assert.equal(addressOf("digi.vatlib.it/view")!.url, "https://digi.vatlib.it/view");
  for (const mark of ["Vat. lat. 3225", "Reg.lat.1283", "Cod.Pal.germ", "http://example.org:8080/a", "https://user:pw@example.org/", "http://127.0.0.1/", "http://localhost:3000/", "ftp://example.org", "javascript:alert(1)", "see www.example.org please"])
    assert.equal(addressOf(mark), null, mark);
});

test("the editor reads everything that was written", () => {
  const s = readSuggestion({ name: " Codex ", where: "Vat. lat. 3225", language: "Latin", why: "For Virgil.", extra: 1 });
  assert.equal(missingIn(s), null);
  assert.ok(missingIn(readSuggestion({ name: "Codex" })));
  assert.ok(missingIn(readSuggestion(null)));
  assert.equal(reasonOf({ ...s, where: "https://example.org/a" }), "Codex\nLanguage: Latin\nFor Virgil.");
  assert.match(reasonOf({ ...s, where: "https://example.org/a?id=12" }), /^Where: https:\/\/example\.org\/a\?id=12$/m, "governance keeps no query, the editor needs it");
  assert.equal(noteOf(s).payload.kind, "source");
  assert.match(noteOf(s).payload.description, /For Virgil\.\nWhere: Vat\. lat\. 3225\nLanguage: Latin/);
});

test("what was written waits while its author signs in, and only then", () => {
  const kept = readFileSync(new URL("../components/contribute/useKept.ts", import.meta.url), "utf8");
  assert.match(kept, /removeItem[\s\S]*restore\(draft\)/, "taken out of the browser as it is given back");
  assert.match(kept, /\/login\?next=[\s\S]*safeReturnPath/);
  for (const form of ["ProposeForm", "SourceForm"]) {
    const source = readFileSync(new URL(`../components/contribute/${form}.tsx`, import.meta.url), "utf8");
    assert.match(source, /"signin"\) return keep\(draft\)/, form);
  }
});
