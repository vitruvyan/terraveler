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
  /* Two stage enrichments the gate has ruled on, in the shape it writes (orchestration/motus/nodes/enrichment.py). */
  { ...sub(421, "waypoint-enrichment", "human-review", "A quotation for the landing at Cebu", "terraveler-crew", "2026-12-09T08:10:00Z", "magellan-elcano", 1), payload: { title: "A quotation for the landing at Cebu", meta: { enrichment: { class: "quotation" } } },
    audit: [{ actor: "auto-publisher", action: "enrichment-gate", verdict: "would-publish", created_at: "2026-12-09T08:15:00Z",
      findings: [["CHECK", 0, "class_allowed:pass"], ["CHECK", 0, "accepted_by_crew:pass"], ["CHECK", 0, "no_injection_flag:pass"], ["CHECK", 0, "stage_still_empty:pass"], ["CHECK", 0, "stage_identity:pass"], ["CHECK", 0, "span_verified:pass"], ["CHECK", 0, "fixed_edition:pass"], ["CHECK", 0, "rights_public_domain:pass"], ["MODE", 0, "shadow"]] }] },
  { ...sub(422, "waypoint-enrichment", "human-review", "A portrait for Tenochtitlan", "terraveler-crew", "2026-12-09T08:20:00Z", "cortes", 1), payload: { title: "A portrait for Tenochtitlan", meta: { enrichment: { class: "image" } } },
    audit: [{ actor: "auto-publisher", action: "enrichment-gate", verdict: "would-block", created_at: "2026-12-09T08:25:00Z",
      findings: [["CHECK", 0, "class_allowed:pass"], ["CHECK", 0, "accepted_by_crew:pass"], ["CHECK", 0, "no_injection_flag:pass"], ["CHECK", 0, "stage_still_empty:pass"], ["CHECK", 0, "stage_identity:pass"], ["CHECK", 0, "review_image_checks:pass"], ["CHECK", 0, "file_predates_task:fail:uploaded_after_task"], ["CHECK", 0, "plate_complete:pass"], ["MODE", 0, "shadow"]] }] },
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
