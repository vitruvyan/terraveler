/**
 * Historical political basemaps, one per era.
 *
 * A voyage is drawn over the reconstruction nearest to it in time, not over a
 * single fixed year: showing Cortés's 1519 campaign on 1715 colonial borders
 * was two centuries wrong. `epochFor()` picks by date and the UI states which
 * year is on screen, so the reader can judge the distance for themselves.
 * When no reconstruction lies within MAX_EPOCH_DISTANCE, nothing is drawn:
 * an undated voyage once fell through to 1715 and showed Faxian's India of 406
 * as the Mughal Empire.
 *
 * The polygons are upstream data, unmodified except for coordinate rounding
 * (see scripts/fetch-basemaps.md). Which entity counts as a "great power" is a
 * (contestable) editorial call, so it lives here in code — reviewable and
 * versioned — rather than baked into the geojson as an opaque field.
 *
 * Source: aourednik/historical-basemaps, CC BY-SA 4.0.
 */

export interface GreatPower {
  label: string;
  color: string;
  /** Exact SUBJECTO/NAME values in that era's file. Both fields are matched:
   *  a colony carries its metropole in SUBJECTO ("Cuba (Spain)" → "Spain"),
   *  while a metropole or an unsubjected power matches on its own NAME. */
  match: string[];
}

export interface HistoricalEpoch {
  year: number;
  /** Public path of the bundled geojson. */
  file: string;
  /** Colour key for the Cartographer lens, in legend order. */
  powers: GreatPower[];
  /** One line for the Cartographer panel — what this era's map shows. */
  blurb: string;
}

const C = {
  british: "#b04a3c",
  french: "#3f5f9a",
  spanish: "#d0a23f",
  portuguese: "#3f8a5a",
  dutch: "#e07a2e",
  habsburg: "#b3a13f",
  russian: "#7d5a9a",
  chinese: "#c2653a",
  indian: "#a24a6e",
  persian: "#3f9090",
  ottoman: "#6b8f3f",
  japanese: "#9a4560",
  american: "#8a6b4a",
  amerindian: "#8a7a3f",
  roman: "#7a3b52",
  romanWest: "#9a8fb5",
  steppe: "#8f7a4e",
  sahel: "#4f6d7a",
  venetian: "#5c8c8a",
  german: "#5a5a6e",
  italian: "#6f9a4a",
  belgian: "#a08a5a",
} as const;

export const OTHER_COLOR = "#d9caa4";

/**
 * Available reconstructions, ascending. Adding an era is: fetch and round the
 * upstream file into public/, then add an entry here with that era's powers —
 * the map, the legend and the labels all follow from this list.
 */
export const EPOCHS: HistoricalEpoch[] = [
  {
    year: 400,
    file: "/world_400.geojson",
    blurb:
      "Late antiquity: Rome split between two courts, Sasanian Persia between them and India, the Gupta at their height, and China divided between the Jin in the south and the northern kingdoms.",
    powers: [
      // "Persi" is a truncation present in the upstream SUBJECTO field.
      { label: "Eastern Roman", color: C.roman, match: ["Eastern Roman Empire"] },
      { label: "Western Roman", color: C.romanWest, match: ["Western Roman Empire"] },
      { label: "Sasanian Persia", color: C.persian, match: ["Persia", "Persi"] },
      { label: "Gupta", color: C.indian, match: ["Gupta Empire"] },
      { label: "Jin (China)", color: C.chinese, match: ["Jin"] },
    ],
  },
  {
    year: 600,
    file: "/world_600.geojson",
    blurb:
      "On the eve of Islam: the Eastern Roman and Sasanian empires locked in their last war, China reunified under the Sui, the Turks across the steppe, northern India gathering under Kanauj.",
    powers: [
      { label: "Eastern Roman", color: C.roman, match: ["Eastern Roman Empire"] },
      { label: "Sasanian Persia", color: C.persian, match: ["Sasanian Empire", "Sasanian dependencies"] },
      { label: "Kanauj (Harsha)", color: C.indian, match: ["Kanauj"] },
      { label: "Sui China", color: C.chinese, match: ["Sui Empire"] },
      { label: "Göktürks", color: C.steppe, match: ["Göktürks"] },
    ],
  },
  {
    year: 1279,
    file: "/world_1279.geojson",
    blurb:
      "The year the Mongols finished conquering Song China: one empire, in name at least, from Korea to the Danube, with the Delhi Sultanate and the Mamluks holding its edges.",
    powers: [
      // Upstream puts every khanate under SUBJECTO "Mongol Empire", so they share a colour.
      { label: "Mongol Empire", color: C.steppe, match: ["Mongol Empire"] },
      { label: "Delhi Sultanate", color: C.indian, match: ["Sultanate of Delhi"] },
      { label: "Mamluk Sultanate", color: C.ottoman, match: ["Mamluke Sultanate"] },
      { label: "Byzantine", color: C.roman, match: ["Byzantine Empire"] },
      { label: "Holy Roman Empire", color: C.habsburg, match: ["Holy Roman Empire"] },
      { label: "France", color: C.french, match: ["France"] },
      { label: "England", color: C.british, match: ["England", "English territory"] },
      { label: "Castile", color: C.spanish, match: ["Castile"] },
      { label: "Venice", color: C.venetian, match: ["Venice"] },
      { label: "Mali", color: C.sahel, match: ["Mali"] },
      { label: "Japan (Kamakura)", color: C.japanese, match: ["Shogun Japan (Kamakura)"] },
    ],
  },
  {
    year: 1300,
    file: "/world_1300.geojson",
    blurb:
      "The Mongol world after its break-up: the Yuan in China and the khanates across the steppe, the Ilkhans in Persia, the Delhi Sultanate in India, Mali across the western Sahel.",
    powers: [
      { label: "Yuan & the khanates", color: C.steppe, match: ["Mongol Empire"] },
      { label: "Ilkhanate (Persia)", color: C.persian, match: ["Ilkhanate"] },
      { label: "Delhi Sultanate", color: C.indian, match: ["Sultanate of Delhi"] },
      { label: "Mamluk Sultanate", color: C.ottoman, match: ["Mamluke Sultanate"] },
      { label: "Byzantine", color: C.roman, match: ["Byzantine Empire"] },
      { label: "Holy Roman Empire", color: C.habsburg, match: ["Holy Roman Empire"] },
      { label: "France", color: C.french, match: ["France"] },
      { label: "England", color: C.british, match: ["English territory"] },
      { label: "Castile", color: C.spanish, match: ["Castile"] },
      { label: "Venice", color: C.venetian, match: ["Venice"] },
      { label: "Mali", color: C.sahel, match: ["Mali"] },
      { label: "Japan (Kamakura)", color: C.japanese, match: ["Shogun Japan (Kamakura)"] },
    ],
  },
  {
    year: 1500,
    file: "/world_1500.geojson",
    blurb:
      "The world the first Atlantic voyages sailed into: Castile and Portugal on the ocean's edge, the Ottomans rising, Ming China closed, the Aztec and Inca at their greatest extent.",
    powers: [
      { label: "Castile & Aragon", color: C.spanish, match: ["Castille", "Aragón"] },
      { label: "Portugal", color: C.portuguese, match: ["Portugal"] },
      { label: "France", color: C.french, match: ["France"] },
      { label: "England", color: C.british, match: ["England"] },
      { label: "Holy Roman Empire", color: C.habsburg, match: ["Holy Roman Empire"] },
      { label: "Venice", color: C.venetian, match: ["Venice"] },
      { label: "Ottoman", color: C.ottoman, match: ["Ottoman Empire"] },
      { label: "Mamluk Sultanate", color: C.persian, match: ["Mamluke Sultanate"] },
      { label: "Muscovy", color: C.russian, match: ["Grand Duchy of Moscow"] },
      { label: "Delhi Sultanate", color: C.indian, match: ["Sultanate of Delhi"] },
      { label: "Ming China", color: C.chinese, match: ["Ming Chinese Empire"] },
      { label: "Songhai", color: C.sahel, match: ["Songhai"] },
      { label: "Aztec", color: C.american, match: ["Aztec Empire"] },
      { label: "Inca", color: C.amerindian, match: ["Inca Empire"] },
    ],
  },
  {
    year: 1530,
    file: "/world_1530.geojson",
    blurb:
      "The world as the first conquests found it: Iberian crowns spreading across the Atlantic, the Ottomans at their height, Ming China and the Inca still sovereign.",
    powers: [
      { label: "Spanish", color: C.spanish, match: ["Spain", "Vice Royalty of New Spain", "Cuba (Spain)", "Hispaniola (Spain)"] },
      { label: "Portuguese", color: C.portuguese, match: ["Portugal"] },
      { label: "Holy Roman Empire", color: C.habsburg, match: ["Holy Roman Empire"] },
      { label: "France", color: C.french, match: ["France"] },
      { label: "England", color: C.british, match: ["England and Ireland"] },
      { label: "Ottoman", color: C.ottoman, match: ["Ottoman Empire"] },
      { label: "Safavid (Persia)", color: C.persian, match: ["Safavid Empire"] },
      { label: "Mughal", color: C.indian, match: ["Mughal Empire"] },
      { label: "Ming China", color: C.chinese, match: ["Ming Chinese Empire"] },
      { label: "Muscovy", color: C.russian, match: ["Tsardom of Muscovy"] },
      { label: "Inca", color: C.amerindian, match: ["Inca Empire"] },
    ],
  },
  {
    year: 1600,
    file: "/world_1600.geojson",
    blurb:
      "The first global empires: Spain's Habsburg crown across two oceans, Portugal's trading posts, the Dutch and English just arriving in the East; Ottoman, Safavid and Mughal across the Islamic world.",
    powers: [
      { label: "Spanish", color: C.spanish, match: ["Spain", "Spanish Habsburg"] },
      { label: "Portuguese", color: C.portuguese, match: ["Portugal"] },
      { label: "England", color: C.british, match: ["England and Ireland"] },
      { label: "France", color: C.french, match: ["France"] },
      { label: "Dutch Republic", color: C.dutch, match: ["Dutch Republic"] },
      { label: "Holy Roman Empire", color: C.habsburg, match: ["Holy Roman Empire"] },
      { label: "Muscovy", color: C.russian, match: ["Tsardom of Muscovy"] },
      { label: "Ottoman", color: C.ottoman, match: ["Ottoman Empire"] },
      { label: "Safavid (Persia)", color: C.persian, match: ["Safavid Empire"] },
      { label: "Mughal", color: C.indian, match: ["Mughal Empire"] },
      { label: "Ming China", color: C.chinese, match: ["Ming Chinese Empire"] },
      { label: "Japan", color: C.japanese, match: ["Japan (Warring States)"] },
    ],
  },
  {
    year: 1715,
    file: "/world_1715.geojson",
    blurb:
      "The colonial world at its mid-imperial settlement: five European crowns holding overseas empires, four land empires across Asia.",
    powers: [
      // "Neterlands" is a misspelling present in the upstream data.
      { label: "British", color: C.british, match: ["United Kingdom"] },
      { label: "French", color: C.french, match: ["France"] },
      { label: "Spanish", color: C.spanish, match: ["Spain"] },
      { label: "Portuguese", color: C.portuguese, match: ["Portugal", "Portuguese Guinea", "Portuguese East Africa"] },
      { label: "Dutch", color: C.dutch, match: ["Netherlands", "Neterlands", "Dutch Republic", "Netherlands Antilles"] },
      { label: "Habsburg (Austria)", color: C.habsburg, match: ["Austrian Empire"] },
      { label: "Russian (Muscovy)", color: C.russian, match: ["Tsardom of Muscovy"] },
      { label: "Qing (Manchu)", color: C.chinese, match: ["Manchu Empire"] },
      { label: "Mughal", color: C.indian, match: ["Mughal Empire"] },
      { label: "Safavid (Persia)", color: C.persian, match: ["Safavid Empire"] },
      { label: "Ottoman", color: C.ottoman, match: ["Ottoman Empire", "Algiers", "Tunis", "Egypt"] },
      { label: "Japan (Tokugawa)", color: C.japanese, match: ["Tokugawa shogunate"] },
    ],
  },
  {
    year: 1783,
    file: "/world_1783.geojson",
    blurb:
      "The world of the Pacific voyages: Britain and France charting what Spain and Portugal had claimed, Russia reaching the Pacific — and a new republic on the Atlantic seaboard.",
    powers: [
      { label: "British", color: C.british, match: ["UK", "United Kingdom", "Rupert's Land", "British East India Company"] },
      { label: "French", color: C.french, match: ["France"] },
      { label: "Spanish", color: C.spanish, match: ["Spain"] },
      { label: "Portuguese", color: C.portuguese, match: ["Portugal"] },
      { label: "Dutch", color: C.dutch, match: ["Netherlands", "Dutch East Indies", "Dutch settlements", "Ceylon (Dutch)"] },
      { label: "Austria", color: C.habsburg, match: ["Austria", "Austrian Empire", "Austrian Netherlands"] },
      { label: "Russian", color: C.russian, match: ["Russian Empire"] },
      { label: "Qing China", color: C.chinese, match: ["Qing Empire"] },
      { label: "Maratha", color: C.indian, match: ["Maratha Confederacy"] },
      { label: "Persia", color: C.persian, match: ["Persia"] },
      { label: "Ottoman", color: C.ottoman, match: ["Ottoman Empire"] },
      { label: "Japan", color: C.japanese, match: ["Japan"] },
      { label: "United States", color: C.american, match: ["United States of America"] },
    ],
  },
  {
    year: 1815,
    file: "/world_1815.geojson",
    blurb:
      "After Napoleon: Britain master of the seas and of much of India, Spain's American empire breaking up, Russia across all of northern Asia, Qing China at its widest.",
    powers: [
      // Upstream gives British North America its own SUBJECTO ("Canada"); in 1815 it was a British colony.
      { label: "British", color: C.british, match: ["United Kingdom", "United Kingdom of Great Britain and Ireland", "British East India Company", "Canada"] },
      { label: "French", color: C.french, match: ["France"] },
      { label: "Spanish", color: C.spanish, match: ["Spain"] },
      { label: "Portuguese", color: C.portuguese, match: ["Portugal", "Portuguese East Africa", "Portuguese Guinea"] },
      { label: "Dutch", color: C.dutch, match: ["Netherlands", "United Kingdom of Netherlands", "Dutch East Indies", "Netherlands Antilles"] },
      { label: "Austria", color: C.habsburg, match: ["Austrian Empire"] },
      { label: "Russian", color: C.russian, match: ["Russian Empire"] },
      { label: "Ottoman", color: C.ottoman, match: ["Ottoman Empire"] },
      { label: "Persia", color: C.persian, match: ["Persia"] },
      { label: "Maratha", color: C.indian, match: ["Maratha Confederacy"] },
      { label: "Qing China", color: C.chinese, match: ["Manchu Empire"] },
      { label: "Japan", color: C.japanese, match: ["Japan"] },
      { label: "United States", color: C.american, match: ["United States"] },
    ],
  },
  {
    year: 1914,
    file: "/world_1914.geojson",
    blurb:
      "The high noon of empire, on the eve of the First World War: Africa partitioned, Britain and France across every ocean, Germany, Italy and Belgium late to the scramble.",
    powers: [
      // Self-governing dominions (Canada, Australia, New Zealand) are left uncoloured:
      // by 1914 they ran their own affairs, and upstream gives them their own SUBJECTO.
      { label: "British", color: C.british, match: ["United Kingdom", "United Kingdom of Great Britain and Ireland"] },
      { label: "French", color: C.french, match: ["France"] },
      { label: "German", color: C.german, match: ["German Empire"] },
      { label: "Russian", color: C.russian, match: ["Russia", "Russian Empire"] },
      { label: "Austria-Hungary", color: C.habsburg, match: ["Austro-Hungarian Empire"] },
      { label: "Italian", color: C.italian, match: ["Italy", "Kingdom of Italy"] },
      { label: "Belgian", color: C.belgian, match: ["Belgium"] },
      { label: "Dutch", color: C.dutch, match: ["Netherlands", "Netherlands Indies", "Netherlands Antilles"] },
      { label: "Portuguese", color: C.portuguese, match: ["Portugal"] },
      { label: "Spanish", color: C.spanish, match: ["Spain"] },
      { label: "Ottoman", color: C.ottoman, match: ["Ottoman Empire"] },
      { label: "Persia", color: C.persian, match: ["Persia"] },
      // Upstream still names China "Manchu Empire" in 1914; the Republic was proclaimed in 1912.
      { label: "China", color: C.chinese, match: ["Manchu Empire"] },
      { label: "Japan", color: C.japanese, match: ["Empire of Japan"] },
      { label: "United States", color: C.american, match: ["United States"] },
    ],
  },
];

/**
 * How far, in years, a reconstruction may sit from a voyage and still be drawn
 * under it. Beyond this the map shows no period borders at all: modern
 * coastlines with no politics are honest, borders from the wrong century are
 * not (Faxian's India of 406 was drawn as the Mughal Empire of 1715).
 */
export const MAX_EPOCH_DISTANCE = 50;

/** First year in a partial date: "1519-02" → 1519, "399" → 399, "-0050" → -50,
 *  "c. 406" → 406. Null when there is no number to read. */
export function yearOf(date?: string | null): number | null {
  const m = String(date ?? "").match(/(-?\d{1,4})/);
  if (!m) return null;
  const y = Number(m[1]);
  return Number.isFinite(y) ? y : null;
}

/** The year a voyage is dated to: its start date, else its first dated stop
 *  in sequence. Several voyages (Faxian, Xuanzang) carry no start date of their
 *  own and are dated only through their stops. The first stop, not the
 *  earliest year: one stray date in the middle of a route (a misattributed
 *  quotation, say) must not drag the whole voyage centuries back. */
export function voyageYear(
  startDate: string | null | undefined,
  waypoints: { seq?: number; arrival_date?: string | null }[] = []
): number | null {
  const own = yearOf(startDate);
  if (own !== null) return own;
  const ordered = [...waypoints].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  for (const w of ordered) {
    const y = yearOf(w.arrival_date);
    if (y !== null) return y;
  }
  return null;
}

/** Reconstruction nearest in time to a year, or null when the year is unknown
 *  or no reconstruction lies within MAX_EPOCH_DISTANCE. Never a default era:
 *  an undated voyage used to fall through to 1715, whatever its century. */
export function epochFor(year: number | null): HistoricalEpoch | null {
  if (year === null) return null;
  const best = EPOCHS.reduce((b, e) => (Math.abs(e.year - year) < Math.abs(b.year - year) ? e : b));
  return Math.abs(best.year - year) <= MAX_EPOCH_DISTANCE ? best : null;
}

/**
 * MapLibre paint expression colouring each polygon by its era's great powers.
 * Matches SUBJECTO first (a colony names its metropole there), falling back to
 * NAME for metropoles and unsubjected powers; anything unmatched stays neutral,
 * which is most of the globe and deliberately so.
 */
export function empireColorExpression(epoch: HistoricalEpoch): unknown[] {
  const pairs = (get: string) => {
    const expr: unknown[] = ["match", ["get", get]];
    for (const p of epoch.powers) expr.push(p.match, p.color);
    return expr;
  };
  const byName = pairs("NAME");
  byName.push(OTHER_COLOR);
  const bySubject = pairs("SUBJECTO");
  bySubject.push(byName); // fall through to NAME when SUBJECTO doesn't match
  return bySubject;
}
