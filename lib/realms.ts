import type { VoyageKind } from "./types";

/* REALMS AND NATURES, WRITTEN ONCE.
 *
 * Two independent questions, which a flat list of categories would conflate:
 *
 *   REALM  — which canvas: Earth, other Worlds, Space. It decides the basemap,
 *            the register and which instruments make sense. First level of
 *            navigation.
 *   NATURE — epistemic status: what happened (documented), what was imagined,
 *            what is unfolding now. A filter, and a mark on every voyage:
 *            documented and imagined must never be visually confusable.
 *
 * "Fantasy" is not a realm and neither is "OSINT": Middle-earth would be its
 * own realm AND imagined; the Odyssey is Earth AND imagined; a live report is
 * Earth AND unfolding. Two axes survive the first extension; one list breaks.
 *
 * The labels used to be spelled in three places — the switcher panel ("Age of
 * Sail"), the /voyages page ("Other worlds", "Space voyages") and nowhere at
 * all in search — and the three had already disagreed. They live here now.
 *
 * Adding a realm is one entry below plus the `kind` on its voyages. Nothing in
 * the interface counts realms or assumes there are three: test/realms.test.ts
 * runs the derived lists against six.
 */

export type RealmId = VoyageKind;

export interface Realm {
  id: RealmId;
  /** The name on the tab and the switcher: "Earth". */
  label: string;
  /** One line for the reader, beside the name. It has to fit on one line of the
   *  switcher's panel (about 32 characters), and stay true as the realm grows. */
  descriptor: string;
  /** Reading order of the tabs. */
  order: number;
  /** Register class on the experience, where the realm has its own. Declared
   *  here so the hook exists; the stylesheet owns what the class does. */
  register?: string;
}

export const REALMS: readonly Realm[] = [
  {
    id: "earth",
    label: "Earth",
    descriptor: "Journeys by sea, river and road",
    order: 0,
  },
  {
    id: "surface",
    label: "Other worlds",
    descriptor: "Landings, from the Moon onward",
    order: 1,
    register: "worlds",
  },
  {
    id: "space",
    label: "Space",
    descriptor: "Probes across the solar system",
    order: 2,
    register: "space",
  },
];

/** The fourth choice beside the realms. It holds painted worlds (lib/worlds.ts),
 *  which have no globe under them and no voyage yet, so it is not a realm of any
 *  voyage and the lists above do not carry it. */
export const IMAGINED = {
  id: "imagined",
  label: "Imaginary worlds",
  descriptor: "Painted maps of worlds in books",
} as const;

export const DEFAULT_REALM: RealmId = "earth";

export function realmOf(entry: { kind?: string | null }, realms: readonly Realm[] = REALMS): Realm {
  const id = entry.kind ?? DEFAULT_REALM;
  return realms.find((r) => r.id === id) ?? realms.find((r) => r.id === DEFAULT_REALM) ?? realms[0];
}

/** The realms that hold at least one voyage, in reading order, with counts.
 *  A realm with nothing in it is not offered: an empty tab tells the reader
 *  the atlas is emptier than it is. */
export function realmsWithCounts<T extends { kind?: string | null }>(
  entries: readonly T[],
  realms: readonly Realm[] = REALMS,
): { realm: Realm; count: number }[] {
  return [...realms]
    .sort((a, b) => a.order - b.order)
    .map((realm) => ({ realm, count: entries.filter((e) => realmOf(e, realms).id === realm.id).length }))
    .filter((r) => r.count > 0);
}

/* ------------------------------------------------------------------ nature */

export type Nature = "documented" | "imagined" | "unfolding";

export interface NatureInfo {
  id: Nature;
  label: string;
  /** Mirrors the welcome's promise: what happened, what was imagined, what is
   *  unfolding now. */
  descriptor: string;
}

export const NATURES: readonly NatureInfo[] = [
  { id: "documented", label: "Documented", descriptor: "What happened, from the record." },
  { id: "imagined", label: "Imagined", descriptor: "What was imagined: literature, myth, invention." },
  { id: "unfolding", label: "Unfolding", descriptor: "What is happening now." },
];

/** Absent means documented: every voyage published so far rests on a record,
 *  and none of them needs editing to say so. */
export function natureOf(entry: { nature?: string | null }): Nature {
  const n = entry.nature;
  return n === "imagined" || n === "unfolding" ? n : "documented";
}

/** The nature filter is offered only once a second nature has content. With
 *  everything documented, a filter whose other two options are empty says
 *  only that the atlas is missing things. The mark on each voyage is shown
 *  regardless — that is where the distinction protects the reader. */
export function naturesOnOffer(entries: readonly { nature?: string | null }[]): NatureInfo[] {
  const present = new Set(entries.map(natureOf));
  const offered = NATURES.filter((n) => present.has(n.id));
  return offered.length > 1 ? offered : [];
}

/* -------------------------------------------------------------------- mode */

/** How an Earth voyage travelled. It decides the instruments' vocabulary —
 *  a Ship's Log and landfalls at sea, a travel journal and stages on land —
 *  so Xuanzang is no longer "at sea" crossing the Pamirs. Absent means sea,
 *  which is what every label said before this field existed. */
export type TravelMode = "sea" | "land" | "mixed";

export function modeOf(entry: { mode?: string | null }): TravelMode {
  const m = entry.mode;
  return m === "land" || m === "mixed" ? m : "sea";
}
