import type { Metadata } from "next";
import Chapters from "../Chapters";
import DeskRail from "@/components/desk/DeskRail";
import ContentCatalogue from "@/components/desk/ContentCatalogue";
import "@/components/desk/DeskHome.css";
import "@/components/desk/ContentCatalogue.css";
import type { DeskContent } from "@/lib/deskContent";
import "../specimen.css";
import "../../desk/editorial.css";

export const metadata: Metadata = { title: "Desk content specimen" };

/* Illustrative records. The component is the one the desk renders. */
const project = (id: number, title: string, status: string, claimed_by: string | null, description: string | null) =>
  ({ id, title, description, kind: "voyage", status, claimed_by, claimed_at: null, created_at: "2026-12-01T09:00:00Z", source_submission_id: id === 26 ? 111 : null });
const voyage = (slug: string, title: string, navigator: string, years: string) => ({ slug, title, navigator, years, href: `/voyage/${slug}` });
const data: DeskContent = {
  proposalLinksAvailable: true,
  projects: [
    project(26, "The first circumnavigation", "claimed", "historical-reporter", "Follow the fleet from Seville to the Moluccas and home, from Pigafetta's account."),
    project(28, "The Endurance expedition", "open", null, null),
    project(29, "Ibn Battuta in Mali", "claimed", "diary-writer", "The crossing of the Sahara and the court at Mali."),
    project(30, "Bougainville at Tahiti", "done", "fact-checker", "The nine days at Tahiti in April 1768."),
    project(31, "The Manila galleon", "open", null, null),
  ],
  voyages: [
    voyage("magellan", "The first circumnavigation", "Ferdinand Magellan", "1519–1522"),
    voyage("bougainville", "Voyage autour du monde", "Louis-Antoine de Bougainville", "1766–1769"),
    voyage("la-perouse", "The La Pérouse expedition", "Jean-François de La Pérouse", "1785–1788"),
    voyage("xuanzang", "Journey to the West", "Xuanzang", "629–645"),
    voyage("ibn-battuta", "The Rihla", "Ibn Battuta", "1325–1354"),
  ],
};

export default function DeskContentSpecimen() {
  return <>
    <div className="dk-page"><Chapters current="/specimen/desk-content" /><h1 className="dk-title">The catalogue</h1>
      <p>The content catalogue in the night register, with illustrative records. The three figures on the right are the projects by state, and each is the filter that shows them.</p></div>
    <div className="desk-night"><DeskRail active="content" current="/desk?tab=content"><section><ContentCatalogue data={data} loading={false} error="" /></section></DeskRail></div>
  </>;
}
