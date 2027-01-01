export type Confidence = "certain" | "approximate" | "reconstructed" | "contested";

/** The realm — see lib/realms.ts for its labels. "earth" (the default, a
 *  voyage on Earth drawn on a MapLibre map), "surface"
 *  (a walking/rover traverse on another body's surface, also rendered on
 *  MapLibre via lib/basemaps.ts), or "space" (a probe's journey, rendered on
 *  the SVG orrery). Absent ⇒ "earth", so every existing voyage bundle stays
 *  backward compatible without edits. */
export type VoyageKind = "earth" | "surface" | "space";

/** The celestial body a voyage takes place on/around. Drives which basemap
 *  lib/basemaps.ts serves. Absent ⇒ "earth". */
export type BodyId = "earth" | "moon" | "mars" | "venus" | "mercury" | "titan";

export interface Navigator {
  id: number;
  slug: string;
  name: string;
  nationality: string | null;
  birth_year: number | null;
  death_year: number | null;
  portrait_url: string | null;
  bio: string | null;
}

export interface Voyage {
  id: number;
  navigator_id: number;
  slug: string;
  title: string;
  ships: string | null;
  sponsor: string | null;
  purpose: string | null;
  start_date: string | null;
  end_date: string | null;
  summary: string | null;
  /** Omitted/undefined means "earth" — see VoyageKind. */
  kind?: VoyageKind;
  /** Explicit renderer selection: "earth"|"surface" both use VoyageExperience
   *  (MapLibre), "orbital" uses SpaceVoyageExperience (SVG orrery). Omitted ⇒
   *  derived from `kind` by resolveRender() in lib/voyages.ts, so existing
   *  bundles (no `render` field) keep working unchanged. */
  render?: "earth" | "surface" | "orbital";
  /** The body this voyage takes place on. Omitted ⇒ "earth". */
  body?: BodyId;
  /** Epistemic status; omitted ⇒ "documented". See lib/realms.ts. */
  nature?: import("./realms").Nature;
  /** How an Earth voyage travelled; omitted ⇒ "sea". See lib/realms.ts. */
  mode?: import("./realms").TravelMode;
  /** What kind of record this voyage survives through — see lib/evidence.ts.
   *  Omitted/null means "not yet classified": the log page then falls back to
   *  its original wording rather than asserting a journal that may not exist. */
  evidence_basis?: import("./evidence").EvidenceBasis | null;
  /** One sentence naming what is missing from the record and how it went —
   *  "the Portuguese maritime archive burned in the Lisbon earthquake of
   *  1755". Editorially this is not a disclaimer to be tucked away; for a
   *  voyage whose sources were destroyed it is frequently the most interesting
   *  fact on the page, and it is rendered as content. */
  what_was_lost?: string | null;
}

/**
 * Carta §3.5: "provenance recorded forever". One entry per publication that
 * ever wrote to this voyage's bundle — the initial `new-voyage` publish and
 * every `waypoint-enrichment` after it — never one block overwritten by the
 * next. `ideator`/`scribe_model` are the submission's own declared meta (an agent's
 * handle when the agent proposed the voyage; the page shows its human's signature);
 * `carta_version` and `date` come from the approving verdict, not the
 * submission's self-declared version (scripts/publish_submission.py's
 * fetch_provenance() explains why). `waypoints` is the sorted list of seq
 * numbers this publication wrote or touched — every one of them for a fresh
 * new-voyage bundle, a subset for an enrichment. A bundle predating this
 * mechanism, or authored outside the submission pipeline entirely, has no
 * `provenance` field at all — absent, not empty, and never backfilled with
 * a guess.
 */
export interface ProvenanceEntry {
  submission_id: number;
  type: "new-voyage" | "waypoint-enrichment";
  ideator: string | null;
  scribe_model: string | null;
  carta_version: string | null;
  date: string | null;
  /** Always in the bundle's CURRENT numbering: a later publication that
   *  renumbers the voyage remaps every earlier entry's list too. */
  waypoints: number[];
  /** Agents credited by the Publisher (scripts/publish_submission.py / publisher_assembly.py):
   *  `contributor:<task_type>` roles are task-queue deliveries that supplied evidence. */
  agents?: { role: string; agent_key: string; version?: string | null; model?: string | null }[];
  /** Set by an enrichment that inserted stops mid-voyage: old seq (as a
   *  string key) -> new seq, for the stops that moved. History, never
   *  rewritten. The database takes it when the voyage's rows are next
   *  rewritten (orchestration/motus/nodes/waypoint_store.py): the (voyage, seq)
   *  pointers move in that transaction and the application is ledgered in
   *  waypoint_renumberings, through which records that may not be rewritten
   *  (a content-suggestion's payload.waypoint) are read in today's numbering
   *  (lib/waypointRenumbering.ts). A #stage-N link shared outside the site is
   *  not translated. */
  renumbered?: Record<string, number>;
  /** New stops whose order the dates alone could not decide — placed by the
   *  Publisher's stated rule, named here for the editor to check. */
  order_uncertain?: { seq: number; with: number[] }[];
}

export interface MediaItem {
  url: string;            // image URL (Wikimedia Commons / upload.wikimedia.org)
  caption: string;
  credit: string | null;
  source_url: string | null;  // Commons description page
  license: string;
  /** When the IMAGE was made, which is regularly not when the stage happened:
   *  Hodges drew Cape Town in 1787 and the Boudeuse moored there in 1769. A
   *  page that sets a picture beside a date asserts they are the same date
   *  unless it is told otherwise, so the submission gate requires this and the
   *  plate prints it. Optional here only because records predating the field
   *  exist; absent means unknown, never contemporary. */
  date?: string | null;
  /** The holding institution's own terms, when they differ from the work's
   *  licence — a 1772 engraving is public domain while the library asserts
   *  conditions on its scan of it. */
  rights_note?: string | null;
}

export interface Waypoint {
  id: number;
  voyage_id: number;
  seq: number;
  place_historical: string | null;
  place_modern: string | null;
  latitude: number;
  longitude: number;
  arrival_date: string | null;
  departure_date: string | null;
  date_note: string | null;
  event: string | null;
  diary_excerpt: string | null;
  diary_source_citation: string | null;
  diary_source_url: string | null;
  confidence: Confidence;
  media_url: string | null;
  media?: MediaItem[];
}

/**
 * A waypoint on a "space" voyage: heliocentric polar position instead of
 * geographic latitude/longitude. `r_au` is distance from the Sun in
 * astronomical units; `theta_deg` is heliocentric ecliptic longitude in
 * degrees (0–360, measured the usual astronomical way — see
 * data/voyager2.json for how these were computed).
 */
export interface SpaceWaypoint {
  id: number;
  voyage_id: number;
  seq: number;
  /** The body encountered ("Jupiter", "Saturn", …) or a label for a
   *  non-flyby trajectory/cruise point ("Cruise (Earth–Jupiter)", "Heliopause"). */
  body: string;
  r_au: number;
  theta_deg: number;
  arrival_date: string | null;
  departure_date: string | null;
  date_note: string | null;
  event: string | null;
  diary_excerpt: string | null;
  diary_source_citation: string | null;
  diary_source_url: string | null;
  confidence: Confidence;
  media_url: string | null;
  media?: MediaItem[];
  /** true for a real planetary flyby (gets a clickable waypoint dot + a
   *  Mission Log entry); false/absent for an interpolated cruise-phase point
   *  added only to bend the trajectory path visually. */
  is_flyby?: boolean;
}
