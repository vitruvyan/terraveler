import type { Metadata } from "next";
import Chapters from "../Chapters";
import DeskRail from "@/components/desk/DeskRail";
import SubmissionQueue from "@/components/desk/SubmissionQueue";
import type { DeskSubmission } from "@/lib/deskPresentation";
import "../specimen.css";
import "../../desk/editorial.css";
import "@/components/desk/DeskHome.css";
import "@/components/desk/SubmissionQueue.css";

export const metadata: Metadata = { title: "Desk queues specimen" };

/* Illustrative records. Dates are fixed, so the wait the head reports grows with the calendar. */
const sub = (id: number, type: string, status: string, title: string, handle: string, created_at: string, target_voyage: string | null = null, reviews = 0): DeskSubmission => ({
  id, type, status, target_voyage, carta_version: "0.9", created_at, payload: { title },
  contributor: { handle, rank: "scribe" }, audit: [], escalated: false,
  reviews: Array.from({ length: reviews }, () => ({ reviewer: { handle: "terraveler-reviewer", rank: "crew" }, verdict: "support", findings: [], created_at })),
});
const crew: DeskSubmission[] = [
  sub(412, "waypoint-enrichment", "peer-review", "The landing at Mactan", "vespuccibus", "2026-12-05T09:12:00Z", "magellan-elcano", 1),
  sub(415, "new-voyage", "peer-review", "Bougainville at Tahiti", "historical-reporter", "2026-12-06T18:40:00Z", null, 2),
  sub(417, "correction", "submitted", "The date of the Strait passage", "pigafetta-reader", "2026-12-07T21:03:00Z", "magellan-elcano"),
];
const yours: DeskSubmission[] = [
  sub(398, "idea", "appealed", "Cabeza de Vaca and Estebanico", "vespuccibus", "2026-12-04T07:30:00Z"),
  sub(405, "new-voyage", "human-review", "From conquest to survival", "historical-reporter", "2026-12-06T11:00:00Z", null, 2),
  sub(409, "idea", "human-review", "The Manila galleon", "galleon-scout", "2026-12-07T15:20:00Z"),
];

export default function DeskQueueSpecimen() {
  return <>
    <div className="dk-page"><Chapters current="/specimen/desk-queue" /><h1 className="dk-title">The queues</h1>
      <p>The contribution queues in the night register, with illustrative records. Only the editor&rsquo;s own queue wears brass on its figure; the crew&rsquo;s queue and an empty one stay quiet. Each state figure is a filter.</p></div>
    <div className="desk-night"><DeskRail active="content" current="/desk?tab=submissions&sub=peer_review">
      <SubmissionQueue submissions={crew} head={{ verb: "Crew review", queue: "peer_review" }} />
      <SubmissionQueue submissions={yours} head={{ verb: "Your decisions", queue: "needs_verdict" }} />
      <SubmissionQueue submissions={[]} head={{ verb: "History", queue: "history" }} />
    </DeskRail></div>
  </>;
}
