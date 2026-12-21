import cortes from "@/data/cortes.json";
import dias from "@/data/dias-1487.json";
import drake from "@/data/drake-1577.json";
import pizarro from "@/data/pizarro-1532.json";
import type { LogIdea, LogStage, LogTask, VoyageEntry, VoyageLog } from "./deskVoyage";

/* A typed stand-in for the backend's voyage read, used only behind
 * DESK_VOYAGE_VIEW until GET /api/desk/voyages/[slug] exists.
 *
 * What is online comes from the voyage records in data/, which are a snapshot
 * of the atlas and may lag production. What is on top of them is the Desk as
 * it stood on 17 Dec 2026: the open tasks and the ideas nobody has ruled on.
 * Who proposed an idea, and when, is given only where it was recorded; the
 * rest is null and printed as nothing.
 *
 * There are no placements and no ready drafts here: neither exists in the
 * backend yet, and a fixture that invented them would be read as real. The
 * specimen page shows those layers on records it labels illustrative.
 */

/** Whether the voyage pages are switched on. Server-side only. */
export const voyageViewOn = () => process.env.DESK_VOYAGE_VIEW === "1";

type Waypoint = {
  seq: number;
  place_historical: string | null;
  place_modern: string | null;
  arrival_date: string | null;
  event: string | null;
  diary_excerpt: string | null;
  diary_source_citation: string | null;
  confidence: string | null;
};
type VoyageRecord = { voyage: { slug: string; title: string; start_date: string | null; end_date: string | null }; waypoints: Waypoint[] };

type Overlay = {
  witness: string;
  ideas?: LogIdea[];
  stages?: Record<number, { tasks?: LogTask[]; ideas?: LogIdea[] }>;
};

function build(record: VoyageRecord, overlay: Overlay): VoyageLog {
  const stages: LogStage[] = record.waypoints.map((w) => ({
    seq: w.seq,
    place: w.place_historical ?? w.place_modern ?? `Stage ${w.seq}`,
    modern: w.place_modern,
    date: w.arrival_date,
    certainty: w.confidence ?? "unknown",
    online: {
      narration: w.event,
      quotation: w.diary_excerpt ? { text: w.diary_excerpt, citation: w.diary_source_citation ?? "" } : null,
      plate: null,
    },
    ready: [],
    tasks: overlay.stages?.[w.seq]?.tasks ?? [],
    placements: [],
    ideas: overlay.stages?.[w.seq]?.ideas ?? [],
  }));
  /* The year in the title repeats the mono line above it. */
  const title = record.voyage.title.replace(/\s*\([\d\s–-]+\)\s*$/, "");
  return { slug: record.voyage.slug, title, start: record.voyage.start_date, end: record.voyage.end_date, witness: overlay.witness, ideas: overlay.ideas ?? [], stages };
}

const passage = (id: number, place: string): LogTask =>
  ({ id, kind: "find_source", field: "quotation", summary: `A passage that names ${place}, to fill the empty quotation.`, holder: null });

const LOGS: VoyageLog[] = [
  build(cortes as VoyageRecord, {
    witness: "Bernal Díaz del Castillo",
    stages: {
      3: { tasks: [passage(49, "Tabasco")] },
      5: { tasks: [passage(50, "Quiahuitzlan")] },
      6: { tasks: [passage(51, "Cempoalá")] },
      11: { ideas: [{
        id: 115, field: "plate", by: "scribe-a1c8", at: "2026-12-09",
        proposal: "Show the 1594 Madrid woodcut portrait of Cortés at 63 here, captioned as posthumous.",
        note: "Public domain, Biblioteca Nacional de España, via Commons.",
      }] },
    },
  }),
  build(drake as VoyageRecord, {
    witness: "The World Encompassed",
    stages: { 12: { tasks: [passage(55, "Callao de Lima")] } },
  }),
  build(pizarro as VoyageRecord, {
    witness: "Xerez and Sancho",
    ideas: [
      { id: 108, field: null, by: null, at: null, proposal: "Pizarro and the Fall of Tawantinsuyu" },
      { id: 107, field: null, by: null, at: null, proposal: "Pizarro and the Fall of Tawantinsuyu" },
      { id: 105, field: null, by: null, at: null, proposal: "Profundización hispánica de Pizarro 1532" },
    ],
  }),
  build(dias as VoyageRecord, {
    witness: "João de Barros",
    ideas: [{ id: 104, field: null, by: null, at: null, proposal: "Bartolomeu Dias Rounds the Cape" }],
  }),
];

/** Ideas that belong to no voyage yet. */
const UNBOUND: LogIdea[] = [
  { id: 117, field: null, by: null, at: null, proposal: "The journey of Pioneer probe" },
  { id: 112, field: null, by: null, at: null, proposal: "tasman-1642" },
  { id: 111, field: null, by: null, at: null, proposal: "Cabeza de Vaca and Estebanico" },
];

export const fixtureVoyage = (slug: string): VoyageLog | null => LOGS.find((l) => l.slug === slug) ?? null;
export const fixtureVoyages = (): VoyageEntry[] => LOGS.map(({ slug, title }) => ({ slug, title }));
export const fixtureUnbound = (): LogIdea[] => UNBOUND;
