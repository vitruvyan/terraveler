import type { AtlasEntry } from "./voyages";
import { DEFAULT_REALM, realmOf } from "./realms";

/* The atlas grouped for reading: Earth by century, every other realm under
 * its own name. Shared by the /voyages page and the map's voyage switcher, so
 * the two lists a reader meets are one list in two sizes.
 *
 * At six voyages grouping is cosmetic; at a hundred it is the difference
 * between an index and a scroll. The heading comes from each voyage's own
 * dates, so it grows with the atlas and needs no upkeep. */

/** 1st, 2nd, 3rd, 4th — and 11th through 13th, which break the pattern. The
 *  old code printed "th" onto every number, so a correct grouping still came
 *  out as "21th century". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

const BEYOND_EARTH_KEY = 9000;

export function eraOf(v: AtlasEntry): { key: number; label: string } {
  const realm = realmOf(v);
  // Voyages off Earth group by realm, not by century — and each realm gets its
  // own key, or a Moon traverse lands under Space.
  if (realm.id !== DEFAULT_REALM) {
    return { key: BEYOND_EARTH_KEY + realm.order, label: realm.label };
  }
  /* `years` reads "629–645", and slice(0, 4) took "629–" — Number() of that is
     NaN, NaN + 1 is NaN, and every voyage whose start year has three digits
     landed in one bogus bucket that rendered as "1th century". Xuanzang and
     Faxian were in it. Match the first run of digits instead of counting
     characters, and treat a year we cannot read as unknown rather than as
     century one. */
  const year = Number(v.years.match(/\d{3,4}/)?.[0]);
  if (!Number.isFinite(year)) return { key: BEYOND_EARTH_KEY - 1, label: "Undated" };
  const century = Math.floor((year - 1) / 100) + 1;
  return { key: century, label: `${ordinal(century)} century` };
}

function startYear(v: AtlasEntry): number {
  const y = Number(v.years.match(/\d{3,4}/)?.[0]);
  return Number.isFinite(y) ? y : Infinity;
}

/** A title as a list prints it beside a column of years: without the years it
 *  repeats at its end. "The Rihla of Ibn Battuta (1325-1354)" keeps its dates
 *  everywhere the title stands alone. */
export function listTitle(title: string): string {
  return title.replace(/\s*\((?:c\.\s*)?\d{3,4}(?:\s*[-–]\s*\d{0,4})?\s*\)$/, "");
}

/** The years as a column prints them: one year when both ends are the same, and
 *  "since 1977" rather than a dash with nothing after it. */
export function listYears(years: string): string {
  const m = years.match(/^(\d{3,4})\s*[-–]\s*(\d{3,4})?$/);
  if (!m) return years;
  if (!m[2]) return `since ${m[1]}`;
  return m[1] === m[2] ? m[1] : years;
}

/** Groups in reading order; voyages inside a group by their start year. */
export function groupByEra(entries: readonly AtlasEntry[]): { key: number; label: string; items: AtlasEntry[] }[] {
  const groups = new Map<number, { key: number; label: string; items: AtlasEntry[] }>();
  for (const v of entries) {
    const { key, label } = eraOf(v);
    if (!groups.has(key)) groups.set(key, { key, label, items: [] });
    groups.get(key)!.items.push(v);
  }
  return [...groups.values()]
    .sort((a, b) => a.key - b.key)
    .map((g) => ({ ...g, items: [...g.items].sort((a, b) => startYear(a) - startYear(b)) }));
}
