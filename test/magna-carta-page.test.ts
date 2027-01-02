import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { marked } from "marked";
import { cartaParts, CONTENTS, RULES } from "../lib/cartaGuide";

/* The page opens with a guide of ours. The Carta under it is signed: it may be cut
 * between articles, and not one letter of it may be lost, added or moved. */

const ROOT = join(import.meta.dirname, "..");
const md = readFileSync(join(ROOT, "MAGNA_CARTA.md"), "utf8");
const carta = cartaParts(md);
const letters = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, "");

test("the page carries the whole Carta, letter for letter and in its order", () => {
  const [title, ...rest] = md.split("\n");
  assert.equal(title, "# The Magna Carta of the Seas");
  const page = [carta.opening, ...carta.articles.map((a) => a.html), carta.signed].map(letters).join("");
  assert.equal(page, letters(String(marked.parse(rest.join("\n")))));
});

test("the contents name every article, in order", () => {
  const plain = (s: string) => s.replace(/’/g, "'");
  assert.equal(carta.articles.length, CONTENTS.length);
  CONTENTS.forEach(([name], i) => assert.ok(carta.articles[i].name.startsWith(plain(name)), name));
});

test("every rule in the guide quotes the article it names", () => {
  for (const { words, article, img } of RULES) {
    const text = carta.articles[article - 1].html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
    assert.ok(text.includes(words), words);
    assert.ok(existsSync(join(ROOT, "public", img)), img);
  }
});
