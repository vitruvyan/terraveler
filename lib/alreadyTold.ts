import { ATLAS, voyagePath } from "./voyages";

/* "Already in the atlas": whoever proposes a voyage learns while typing that we
 * tell it, instead of from an editor's refusal. It goes by the traveller's
 * surname and the name in the voyage's address (boudeuse, cook),
 * never by a first name: "James" is not Cook. */

export interface Told { title: string; href: string; words: string[] }

const plain = (text: string): string[] =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** Names a voyage is known by that are in neither its traveller's surname nor its address. */
const ALSO: Record<string, string[]> = {
  "boussole-1785": ["laperouse", "perouse"],
  "apollo-11": ["armstrong", "aldrin"],
  "leoafricanus-1510": ["africanus", "wazzan"],
  "lewisclark-1804": ["lewis", "clark"],
  "mungopark-1795": ["mungo"],
  "ibnbattuta-1325": ["battuta"],
  "darwin-1831": ["beagle"],
  "magellan-1519": ["elcano", "pigafetta"],
};

export const TOLD: Told[] = ATLAS.map((v) => ({
  title: v.title,
  href: voyagePath(v.slug),
  words: [...new Set([
    v.slug.replace(/-\d+$/, ""),
    ...(ALSO[v.slug] ?? plain(v.navigator.replace(/\(.*/, "")).slice(-1)),
  ])].filter((w) => w.length > 2),
}));

export function alreadyTold(typed: string): Told | null {
  const words = new Set(plain(typed));
  return TOLD.find((t) => t.words.some((w) => words.has(w))) ?? null;
}
