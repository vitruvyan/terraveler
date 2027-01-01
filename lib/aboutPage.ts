import type { EvidenceBasis } from "./evidence";
import type { Shelf } from "./worlds";

/* WHAT THE ABOUT PAGE SAYS THAT COULD STOP BEING TRUE.
 *
 * Its counts come from the atlas. The words below are ours, and
 * test/about.test.ts holds them to the voyages they speak of. */

/** One real stop, taken apart. */
export const STOP = {
  voyage: "boudeuse-1766",
  seq: 6,
  /** The beginning of the passage the stop carries, letter for letter. */
  words: "I thought I was transported into the garden of Eden",
} as const;

export type Rest = { tab: string; slug: string; who: string; what: string; left: string; lost: string };

/** Each kind of evidence, told through a voyage that rests on it. */
export const RESTS: Record<EvidenceBasis, Rest> = {
  "contemporary-journal": {
    tab: "A journal survives",
    slug: "cook-1768",
    who: "James Cook",
    what: "The Endeavour, 1768 to 1771",
    left: "His journal, complete, written during the voyage.",
    lost: "The other side of every meeting in it. The Māori, Aboriginal Australian and Pacific Islander peoples he met kept no written records, and their accounts were collected long afterwards, if at all.",
  },
  "contemporary-testimony": {
    tab: "A witness tells it",
    slug: "columbus-1492",
    who: "Christopher Columbus",
    what: "Four voyages, 1492 to 1504",
    left: "A summary of his log by Bartolomé de las Casas, made half a century later.",
    lost: "The log itself, and the copy made for him. Even the most famous sentences reach us at one remove. The Taíno who met the ships left no written record.",
  },
  "later-chronicle": {
    tab: "Told long after",
    slug: "dias-1487",
    who: "Bartolomeu Dias",
    what: "Round the Cape, 1487 to 1488",
    left: "A chronicle by João de Barros, written about 1552 from papers that no longer exist.",
    lost: "Everything Dias wrote. The archive that held the Portuguese logs and charts was destroyed in the Lisbon earthquake of 1755.",
  },
  reconstructed: {
    tab: "Pieced together",
    slug: "cabot-1497",
    who: "John Cabot",
    what: "Across the Atlantic, 1497",
    left: "Four documents, by people who were not there: a letter, two despatches and a payment in the king’s household book.",
    lost: "Any word of his own. Where he landed has been argued over for four centuries, so the route we draw is one we cannot prove.",
  },
};

/** What each shelf of the atlas holds. The shelf itself, and its count, come from lib/worlds.ts. */
export const WORLDS: Record<Shelf["id"], { unit: string; told: string; img: string; credit: string; source?: string }> = {
  earth: {
    unit: "voyage", told: "By sea, river and road, from Faxian in 399 to Shackleton in 1917.",
    img: "/about/w-earth.avif", credit: "Ortelius, 1570", source: "https://commons.wikimedia.org/wiki/File:OrteliusWorldMap1570.jpg",
  },
  surface: {
    unit: "voyage", told: "The first walk on the Moon, step by step.",
    img: "/about/w-moon.avif", credit: "NASA, 1969", source: "https://commons.wikimedia.org/wiki/File:Aldrin_Apollo_11_original.jpg",
  },
  space: {
    unit: "voyage", told: "Voyager 2, past four giant planets.",
    img: "/about/w-space.avif", credit: "Cellarius, 1660", source: "https://commons.wikimedia.org/wiki/File:Cellarius_Harmonia_Macrocosmica_-_Planisphaerium_Copernicanum.jpg",
  },
  imagined: {
    unit: "painted map", told: "Dante’s Inferno. Here the book is the evidence, and we say so.",
    img: "/about/w-inferno.avif", credit: "Terraveler, 2026",
  },
};
