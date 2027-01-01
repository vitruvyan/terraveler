/* THE SOURCES, AS A READER WOULD NAME THEM.
 *
 * Source governance keeps hosts, trust modes and the editor's reasons, some of
 * them internal notes. A reader asked "where do you read?" needs the library's
 * name, what it holds and how far we trust it. The hosts come live from the
 * registry, so an archive approved this morning is on the page; the words are
 * ours, and an archive nobody has described yet still shows, by its own name. */

export type Trust = "domain_trusted" | "item_verified";
export type RegistryRow = { host_pattern: string; trust_mode: string | null; institution?: { name?: string | null } | null };
export type ShelfItem = { name: string; href: string; holds: string | null; hosts: string[] };
export type Shelf = { trust: Trust; title: string; told: string; items: ShelfItem[] };

const SHELVES: readonly Omit<Shelf, "items">[] = [
  { trust: "domain_trusted", title: "The whole library", told: "Everything in them is free to use, or says plainly when it is not." },
  { trust: "item_verified", title: "Item by item", told: "Rights differ from page to page, so each item is checked before we use it." },
];

/** In reading order. `hosts` are every address in the registry that means this library. */
const KNOWN: readonly { name: string; href: string; holds: string; hosts: readonly string[] }[] = [
  { name: "Project Gutenberg", href: "https://www.gutenberg.org", holds: "Books in many languages", hosts: ["gutenberg.org", "www.gutenberg.org", "gutendex.com"] },
  { name: "Wikisource", href: "https://wikisource.org", holds: "Historical texts", hosts: [".wikisource.org"] },
  { name: "Wikimedia Commons", href: "https://commons.wikimedia.org", holds: "Maps, prints, photographs", hosts: [".wikimedia.org"] },
  { name: "Wikipedia", href: "https://www.wikipedia.org", holds: "To find our bearings", hosts: [".wikipedia.org"] },
  { name: "Project Runeberg", href: "https://runeberg.org", holds: "Nordic literature", hosts: ["runeberg.org"] },
  { name: "Chinese Text Project", href: "https://ctext.org", holds: "Chinese classics and histories", hosts: ["ctext.org"] },
  { name: "GLOBALISE", href: "https://globalise.huygens.knaw.nl", holds: "Papers of the Dutch East India Company", hosts: ["globalise.huygens.knaw.nl"] },
  { name: "Portal de Archivos Españoles", href: "https://pares.cultura.gob.es", holds: "Among them, the Archive of the Indies", hosts: ["pares.mcu.es", "pares.cultura.gob.es"] },
  { name: "Internet Archive", href: "https://archive.org", holds: "Scanned books", hosts: ["archive.org", "www.archive.org"] },
  { name: "NASA Technical Reports", href: "https://ntrs.nasa.gov", holds: "Space missions", hosts: ["ntrs.nasa.gov"] },
  { name: "National Library of Portugal", href: "https://bndigital.bnportugal.gov.pt", holds: "Digital collections", hosts: ["bndigital.bnportugal.gov.pt"] },
  { name: "National Diet Library", href: "https://dl.ndl.go.jp", holds: "Japan", hosts: ["dl.ndl.go.jp"] },
  { name: "DBNL", href: "https://www.dbnl.org", holds: "Dutch literature", hosts: ["www.dbnl.org"] },
  { name: "Open Archives", href: "https://www.openarch.nl", holds: "Dutch records", hosts: ["www.openarch.nl"] },
];

/** The registry's hosts, one line per library, on the shelf of the widest trust any of its hosts has. */
export function shelvesOf(rows: readonly RegistryRow[]): Shelf[] {
  const placed = new Set<string>();
  // One trusted collection never vouches for its host: lib/source-governance.ts checks it item by item, and so do we here.
  const shelfFor = (mode: string | null) => (mode === "collection_trusted" ? "item_verified" : mode);
  const shelves = SHELVES.map((shelf) => {
    const items: ShelfItem[] = [];
    const here = rows.filter((r) => shelfFor(r.trust_mode) === shelf.trust);
    const has = (hosts: readonly string[]) => here.some((r) => hosts.includes(r.host_pattern));
    for (const k of KNOWN) {
      if (placed.has(k.name) || !has(k.hosts)) continue;
      placed.add(k.name);
      items.push({ name: k.name, href: k.href, holds: k.holds, hosts: [...k.hosts] });
    }
    for (const r of here) {
      if (KNOWN.some((k) => k.hosts.includes(r.host_pattern))) continue;
      const host = r.host_pattern.replace(/^\./, "");
      const name = r.institution?.name || host;
      const same = items.find((i) => i.name === name);
      if (same) same.hosts.push(r.host_pattern);
      else items.push({ name, href: `https://${host}`, holds: name === host ? null : host, hosts: [r.host_pattern] });
    }
    return { ...shelf, items };
  });
  return shelves.filter((s) => s.items.length > 0);
}

/** Whether the atlas reads this host already, wholesale or item by item. */
export function readsHost(host: string, shelves: readonly Shelf[]): boolean {
  return shelves.some(({ items }) => items.some(({ hosts }) => hosts.some((h) => (h.startsWith(".") ? host.endsWith(h) : host === h))));
}

/** The library somebody is naming, if the atlas reads it already. */
export function libraryIn(text: string, shelves: readonly Shelf[]): string | null {
  const said = text.toLowerCase();
  for (const { items } of shelves) for (const { name, hosts } of items) {
    if (said.includes(name.toLowerCase()) || hosts.some((h) => said.includes(h.replace(/^(\.|www\.)/, "")))) return name;
  }
  return null;
}
