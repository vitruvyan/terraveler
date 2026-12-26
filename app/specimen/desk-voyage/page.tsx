import type { Metadata } from "next";
import Chapters from "../Chapters";
import DeskRail from "@/components/desk/DeskRail";
import { NewVoyagesView } from "@/components/desk/VoyageLog";
import VoyageRoom from "@/components/desk/VoyageRoom";
import { NEW_VOYAGES } from "@/lib/deskPlaces";
import { logShow, type VoyageLog } from "@/lib/deskVoyage";
import { fixtureUnbound, fixtureVoyage, fixtureVoyages } from "@/lib/deskVoyageFixture";
import "../specimen.css";
import "../../desk/editorial.css";

export const metadata: Metadata = { title: "Desk voyage specimen" };
type Query = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/* The fixture carries open tasks and ideas only. The other layers are added
   here, on records that are illustrative and say so, to show every state a
   stage can be in. */
function withEveryLayer(log: VoyageLog): VoyageLog {
  const stages = log.stages.map((stage) => {
    if (stage.seq === 6) return { ...stage, ready: [{ id: 9001, field: "narration" as const, waits: "veto" as const, vetoEnds: "2026-12-22T09:00:00Z",
      summary: "Illustrative. A new narration for the landing at Cempoalá, complete and checked." }] };
    if (stage.seq === 12) return { ...stage, placements: [{ ideaId: 9002, field: "plate" as const, state: "task_open" as const, placedBy: "Davide", placedAt: "2026-12-17",
      summary: "Illustrative. A view of the causeway into Tenochtitlan.", task: { id: 9003, kind: "find_image", holder: "scribe-a1c8" } }] };
    if (stage.seq === 13) return { ...stage, online: { ...stage.online, plate: { url: null, caption: "Illustrative. The retreat along the Tacuba causeway.",
      credit: "Biblioteca Nacional de España", license: "Public domain", date: "1594", source: "via Wikimedia Commons" } },
      ideas: [{ id: 9006, field: "plate" as const, by: "quill-77e2", at: "2026-12-14", proposal: "Illustrative. Use a different view of the causeway here." }] };
    if (stage.seq === 19) return { ...stage, ideas: [
      { id: 9004, field: "quotation" as const, by: "scribe-a1c8", at: "2026-12-10", proposal: "Illustrative. Quote Díaz on the first day of the siege." },
      { id: 9005, field: "quotation" as const, by: "quill-77e2", at: "2026-12-12", proposal: "Illustrative. Quote Díaz on the launching of the brigantines." },
    ] };
    return stage;
  });
  return { ...log, stages };
}

export default async function DeskVoyageSpecimen({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const view = one(query.view);
  const show = logShow(one(query.show));
  const cortes = fixtureVoyage("cortes-1519")!;
  const log = view === "real" ? cortes : view === "pizarro" ? fixtureVoyage("pizarro-1532")! : withEveryLayer(cortes);
  return <>
    <div className="dk-page"><Chapters current="/specimen/desk-voyage" /><h1 className="dk-title">The voyage as a ship&apos;s log</h1>
      <p>A voyage page in the night register. Stages run down the column with their content in layers by state; an idea is a note in the margin.
        Place idea #115 in stage 11 to see it take its slot, then withdraw it; stage 13 already has a plate, so its idea can only replace, as a commission.
        Nothing here is sent or saved: this page has no backend, and works the outcome out by the rules of docs/DESK_PLACEMENTS.md. The Desk&apos;s own voyage
        pages read the backend. The stages, tasks #49 to #51 and idea #115 are as they stood on 17 Dec 2026; the records marked Illustrative show the other layers.</p>
      <p><a href="?view=real">The fixture alone</a> · <a href="?view=pizarro">Ideas for a whole voyage</a> · <a href="?view=new">New voyages</a> · <a href="?">Every layer</a></p></div>
    <div className="desk-night">
      {view === "new"
        ? <DeskRail active="voyages" voyages={{ list: fixtureVoyages(), current: NEW_VOYAGES }}><NewVoyagesView ideas={fixtureUnbound()} /></DeskRail>
        : <VoyageRoom key={`${log.slug}-${view ?? ""}`} log={log} show={show} voyages={{ list: fixtureVoyages(), current: log.slug }} placing="fixture" />}
    </div>
  </>;
}
