import type { VoyageKind } from "./types";
import type { Nature, TravelMode } from "./realms";
import type { VisualProfile } from "./voyageIllustrations";

/**
 * Resolves which renderer a voyage uses. Explicit `render` wins; otherwise
 * derived from the legacy `kind` field so every voyage bundle written before
 * `render` existed (no field at all) keeps behaving exactly as before:
 * `kind:"space"` ⇒ the SVG orrery ("orbital"), anything else ⇒ MapLibre
 * ("earth"). `kind:"surface"` bundles that predate this field would also
 * fall through to "earth" here, which is why new surface voyages should set
 * `render:"surface"` explicitly (see data/apollo-11.json).
 */
export function resolveRender(v: {
  render?: string;
  kind?: string;
}): "earth" | "surface" | "orbital" {
  return (v.render as any) ?? (v.kind === "space" ? "orbital" : "earth");
}

/** The atlas index — one entry per published voyage. Used by the map's
 *  voyage picker, the cartouche, and the /voyages page. */
export interface AtlasEntry {
  slug: string;
  /** Required editorial context: publication cannot omit image eligibility. */
  visualProfile: VisualProfile;
  href: string;
  title: string;
  navigator: string;
  years: string;
  blurb: string;
  /** The realm. Omitted means "earth" — see lib/realms.ts. */
  kind?: VoyageKind;
  /** Epistemic status. Omitted means "documented" — see lib/realms.ts. */
  nature?: Nature;
  /** How an Earth voyage travelled; picks the instruments' vocabulary.
   *  Omitted means "sea" — see lib/realms.ts. */
  mode?: TravelMode;
}

/** `as const satisfies` (not a plain annotation) so each slug keeps its
 *  literal type: VoyageSlug below is derived from it, and lib/data.ts keys
 *  its bundle registry by that type — so a voyage added to one place and
 *  forgotten in the other fails the build instead of shipping half-visible.
 *  Consumers read the widened ATLAS export below, which keeps `kind` optional
 *  as before. */
const ATLAS_ENTRIES = [
  {
    slug: "boudeuse-1766",
    visualProfile: "mariner",
    href: "/voyage/boudeuse-1766",
    title: "The First French Circumnavigation of the Globe",
    navigator: "Louis-Antoine de Bougainville",
    years: "1766–1769",
    blurb:
      "Around the world for France: fifty-two days in Magellan's strait, Tahiti named New Cythera, hunger in the Louisiades — and home with only seven men lost.",
  },
  {
    slug: "boussole-1785",
    visualProfile: "mariner",
    href: "/voyage/boussole-1785",
    title: "The Voyage of La Pérouse",
    navigator: "Jean-François de Galaup, comte de La Pérouse",
    years: "1785–1788",
    blurb:
      "France's answer to Cook: Alaska to Kamchatka to Botany Bay — then silence, and the secret of the sea solved at Vanikoro forty years on.",
  },
  {
    slug: "cook-1768",
    visualProfile: "marine-chart",
    href: "/voyage/cook-1768",
    title: "The First Voyage of Captain Cook",
    navigator: "Lieutenant James Cook",
    years: "1768–1771",
    blurb:
      "The Endeavour to Tahiti for the Transit of Venus, then south under sealed orders: the charting of New Zealand and the east coast of New Holland — the first voyage auto-extracted by Terraveler from Cook's own journal.",
  },
  {
    slug: "cortes-1519",
    mode: "land",
    visualProfile: "mesoamerica",
    href: "/voyage/cortes-1519",
    title: "The Conquest of Mexico by Hernán Cortés",
    navigator: "Hernán Cortés",
    years: "1519–1521",
    blurb:
      "From the Veracruz sands to the causeways of Tenochtitlan: the alliance with Tlaxcala, the massacre at Cholula, the seizure of Moctezuma, the flight of the Noche Triste, and the siege that ended the Aztec empire — extracted from Bernal Díaz's eyewitness memoir.",
  },
  {
    slug: "voyager-2",
    visualProfile: "unillustrated",
    href: "/voyage/voyager-2",
    title: "Voyager 2: The Grand Tour of the Giant Planets",
    navigator: "Voyager 2 (NASA / JPL)",
    years: "1977–",
    blurb:
      "The only probe to fly all four giant planets: Jupiter, Saturn, Uranus, Neptune — then on past the heliopause into interstellar space, still transmitting.",
    kind: "space",
  },
  {
    slug: "apollo-11",
    visualProfile: "unillustrated",
    href: "/voyage/apollo-11",
    title: "Apollo 11: The First Moonwalk",
    navigator: "Apollo 11 (NASA)",
    years: "1969",
    blurb:
      "Two and a half hours on the Sea of Tranquility: the Eagle's landing, the first bootprint, the flag, the seismometer left running, and a walk out to Little West Crater before the climb back up the ladder.",
    kind: "surface",
  },
  {
    slug: "darwin-1831",
    visualProfile: "unillustrated",
    href: "/voyage/darwin-1831",
    title: "The Second Voyage of HMS Beagle (1831-1836)",
    navigator: "Charles Darwin",
    years: "1831–1836",
    blurb:
      "A survey of South America that turned into something else: the fossil beds of Patagonia, the earthquake at Concepci\u00f3n, the Gal\u00e1pagos, and the coral atolls of the Keeling Islands.",
  },
  {
    slug: "magellan-1519",
    visualProfile: "mariner",
    href: "/voyage/magellan-1519",
    title: "The First Circumnavigation: Magellan and Elcano (1519-1522)",
    navigator: "Ferdinand Magellan",
    years: "1519–1522",
    blurb:
      "The first voyage to circle the world: the strait that took Magellan's name, ninety-eight days of open Pacific on rotten stores, his death at Mactan, and one ship of five coming home under Elcano.",
  },
  {
    slug: "pizarro-1532",
    mode: "mixed",
    visualProfile: "andes",
    href: "/voyage/pizarro-1532",
    title: "Pizarro and the Fall of Tawantinsuyu (1532-1533)",
    navigator: "Francisco Pizarro",
    years: "1532–1533",
    blurb:
      "Xerez was Pizarro's own secretary and stood in the square at Cajamarca. The march from Tumbez, the ambush, the room filled with the gold of Cusco, and a conquest recorded by the men who made it.",
  },
  {
    slug: "columbus-1492",
    visualProfile: "mariner",
    href: "/voyage/columbus-1492",
    title: "The Voyages of Christopher Columbus (1492-1504)",
    navigator: "Christopher Columbus",
    years: "1492–1504",
    blurb:
      "The crossing of 1492 and the voyages that followed \u2014 reaching us not through Columbus's lost log but through Las Casas's abstract of it, quoting in places and summarising in others.",
  },
  {
    slug: "shackleton-1914",
    visualProfile: "unillustrated",
    href: "/voyage/shackleton-1914",
    title: "The Imperial Trans-Antarctic Expedition (1914-1917)",
    navigator: "Ernest Shackleton",
    years: "1914–1917",
    blurb:
      "A crossing that never began: Endurance crushed in the Weddell Sea, the drift on the floes, eight hundred miles in an open boat, and every man brought home.",
  },
  {
    slug: "xuanzang-629",
    mode: "land",
    visualProfile: "unillustrated",
    href: "/voyage/xuanzang-629",
    title: "Xuanzang's Journey to the Western Regions (629-645)",
    navigator: "Xuanzang",
    years: "629–645",
    blurb:
      "Sixteen years on foot and by camel, out of Tang China against an imperial ban: the northern Silk Road, Samarkand, Bamiyan, and the years of study at Nalanda.",
  },
  {
    slug: "cartier-1534",
    visualProfile: "marine-chart",
    href: "/voyage/cartier-1534",
    title: "Jacques Cartier and the St Lawrence (1534-1542)",
    navigator: "Jacques Cartier",
    years: "1534–1541",
    blurb:
      "Three voyages into the Gulf of St Lawrence: the cross raised at Gasp\u00e9, a winter at Stadacona cured by an Iroquoian remedy, and the journey to Hochelaga beneath the mountain he named Mont Royal.",
  },
  {
    slug: "dias-1487",
    visualProfile: "marine-chart",
    href: "/voyage/dias-1487",
    title: "Bartolomeu Dias Rounds the Cape (1487-1488)",
    navigator: "Bartolomeu Dias",
    years: "1487–1488",
    blurb:
      "The voyage that proved the Atlantic and the Indian Ocean were one sea \u2014 and whose every record burned in the Lisbon earthquake of 1755.",
  },
  {
    slug: "gama-1497",
    visualProfile: "marine-chart",
    href: "/voyage/gama-1497",
    title: "Vasco da Gama and the Sea Road to India (1497-1499)",
    navigator: "Vasco da Gama",
    years: "1497–1499",
    blurb:
      "The voyage that joined Europe to the Indian Ocean: a long arc into the open Atlantic to catch the westerlies, the Cape rounded ten years after Dias, up the Swahili coast past\u2026",
  },
  {
    slug: "drake-1577",
    visualProfile: "mariner",
    href: "/voyage/drake-1577",
    title: "Drake's Circumnavigation (1577-1580)",
    navigator: "Francis Drake",
    years: "1577–1580",
    blurb:
      "The second circumnavigation and the first by a captain who survived it: south to Port San Juli\u00e1n and the execution of Thomas Doughty, through the Strait, up the Pacific coast\u2026",
  },
  {
    slug: "leoafricanus-1510",
    mode: "land",
    visualProfile: "unillustrated",
    href: "/voyage/leoafricanus-1510",
    title: "Leo Africanus in Africa (c. 1510-1520)",
    navigator: "al-Hasan ibn Muhammad al-Wazzan (Leo Africanus)",
    years: "1514–1518",
    blurb:
      "North and West Africa described from inside it: Fez and Morocco, the Atlas passes, the Saharan crossings, Timbuktu and Gao under Songhai, the Niger, and eastward to Egypt \u2014 the\u2026",
  },
  {
    slug: "faxian-399",
    mode: "mixed",
    visualProfile: "unillustrated",
    href: "/voyage/faxian-399",
    title: "Faxian's Journey to the Buddhist Kingdoms (399-414)",
    navigator: "Faxian",
    years: "399–414",
    blurb:
      "Overland through Dunhuang and the desert to Khotan, over the Pamirs to Gandhara and the Ganges plain, years at Pataliputra copying texts, then Ceylon, and home by merchant ship\u2026",
  },
  {
    slug: "polo-1271",
    mode: "mixed",
    visualProfile: "unillustrated",
    href: "/voyage/polo-1271",
    title: "The Travels of Marco Polo (1271-1295)",
    navigator: "Marco Polo",
    years: "1271–1295",
    blurb:
      "Twenty-four years out of Venice: through Persia and the Pamirs to Kublai Khan's court at Khanbaliq, years in the Khan's service across Cathay and the south, then home by sea\u2026",
  },
  {
    slug: "lewisclark-1804",
    mode: "land",
    visualProfile: "unillustrated",
    href: "/voyage/lewisclark-1804",
    title: "Lewis and Clark: the Corps of Discovery (1804-1806)",
    navigator: "Meriwether Lewis and William Clark",
    years: "1804–1806",
    blurb:
      "Up the Missouri from St Louis, a winter among the Mandan, over the Bitterroots with Shoshone horses and Nez Perce guidance, down the Snake and Columbia to the Pacific, a wet\u2026",
  },
  {
    slug: "mungopark-1795",
    mode: "land",
    visualProfile: "unillustrated",
    href: "/voyage/mungopark-1795",
    title: "Mungo Park on the Niger (1795-1797)",
    navigator: "Mungo Park",
    years: "1795–1797",
    blurb:
      "Inland from the Gambia with two companions and a horse: imprisoned for four months by a Moorish chief, escaping alone across the Sahel, reaching the Niger at Segou to find it\u2026",
  },
  {
    slug: "ibnbattuta-1325",
    mode: "mixed",
    visualProfile: "unillustrated",
    href: "/voyage/ibnbattuta-1325",
    title: "The Rihla of Ibn Battuta (1325-1354)",
    navigator: "Ibn Battuta",
    years: "1325–1352",
    blurb:
      "Perhaps 120,000 kilometres: Mecca by way of Egypt and Syria, then Persia, the Swahili coast, Anatolia, the Golden Horde, India and eight years in the service of the Sultan of\u2026",
  },
  {
    slug: "cabot-1497",
    visualProfile: "mariner",
    href: "/voyage/cabot-1497",
    title: "John Cabot's Atlantic Landfall (1497)",
    navigator: "John Cabot",
    years: "1497–1497",
    blurb:
      "Thirty-five days west from Bristol to a landfall in North America, a single going-ashore to plant a flag and take on water, and a fast run home \u2014 the voyage that gave England its\u2026",
  },
  {
    slug: "verrazzano-1524",
    visualProfile: "marine-chart",
    href: "/voyage/verrazzano-1524",
    title: "Verrazzano's Survey of the North American Coast (1524)",
    navigator: "Giovanni da Verrazzano",
    years: "1524–1524",
    blurb:
      "A single-ship reconnaissance of the North American coast from about 34 degrees North latitude to the approach to Newfoundland, commissioned by Francis I to find a passage to\u2026",
  },
] as const satisfies readonly AtlasEntry[];

/** The atlas index as the rest of the app sees it. */
export const ATLAS: readonly AtlasEntry[] = ATLAS_ENTRIES;

/** Every published voyage's slug, as a union — the atlas is the one list. */
export type VoyageSlug = (typeof ATLAS_ENTRIES)[number]["slug"];

export function isVoyageSlug(slug: string): slug is VoyageSlug {
  return ATLAS.some((v) => v.slug === slug);
}

/* Every voyage has one address, Bougainville's included. It used to be "/",
 * from when the home page always showed him; once the home page began to
 * choose its voyage, "/" stopped meaning Bougainville and every link that
 * still said so — the atlas card, search, his own log's "back to the map" —
 * opened whichever voyage the home page happened to pick. */
export function voyagePath(slug: string): string {
  return `/voyage/${slug}`;
}

/** Kept as a name for callers that predate voyagePath meaning the same. */
export const voyageMapPath = voyagePath;

export function voyageLogPath(slug: string): string {
  return `/voyage/${slug}/log`;
}
