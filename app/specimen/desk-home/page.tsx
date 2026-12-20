import type { Metadata } from "next";
import Chapters from "../Chapters";
import SiteHeader from "@/components/SiteHeader";
import DeskRail from "@/components/desk/DeskRail";
import { DeskHomeView } from "@/components/desk/DeskHome";
import type { DeskHomeData } from "@/lib/deskHome";
import "../specimen.css";
import "../../desk/editorial.css";

export const metadata: Metadata = { title: "Desk home specimen" };

/* Illustrative records. The view is the one the desk would render; the
   figures are not live. Row links go to the section a decision lives in
   today, never to an invented record. */
const NOW = "2026-12-05T09:12:00Z";
const morning: DeskHomeData = {
  checked_at: NOW,
  decisions: [
    { kind: "source", id: "source-14", title: "archive.org", waiting_since: "2026-12-05T04:05:00Z", href: "/desk/sources?show=proposals", action: "Review the scope",
      question: "A proposal to trust this host. Approving it rules on the whole of archive.org, not on the one book that was proposed.",
      record: "proposal #14 · .archive.org · suggested by tupaia" },
    { kind: "verdict", id: "submission-111", title: "Cabeza de Vaca and Estebanico", waiting_since: "2026-12-03T08:40:00Z", href: "/desk/voyages", action: "Read and rule",
      question: "An idea for a new voyage. Triage passed it; it becomes a project only if you approve it.",
      record: "#111 · idea · example-contributor" },
    { kind: "draft", id: "draft-44", title: "From conquest to survival", waiting_since: "2026-12-04T07:30:00Z", href: "/desk/voyages?show=under-way#projects", action: "Read the draft",
      question: "The crew wrote this draft and reviewed it. Nothing is public until you authorize it.",
      record: "project #25 · saved version #44 · fact check recorded" },
    { kind: "delivery", id: "task-212", title: "Find the primary account of the landing at Mactan", waiting_since: "2026-12-04T22:15:00Z", href: "/desk/voyages?show=under-way#projects", action: "Read the delivery",
      question: "Three crew reviews could not verify this delivery against its source. It waits for a human reading.",
      record: "task #212 · find_source · magellan · stop 14 · in_review · delivered by example-scribe (guest)" },
  ],
  works: [
    { id: 26, title: "The first circumnavigation", stage: "research", next_step: "Check the primary account against Pigafetta.", running: 1, href: "/desk/voyages?show=under-way#projects" },
    { id: 28, title: "The Endurance expedition", stage: "research", next_step: "Three source tasks are open in the queue.", running: 0, href: "/desk/voyages?show=under-way#projects" },
    { id: 29, title: "Ibn Battuta in Mali", stage: "draft", next_step: "The writer combines the collected passages.", running: 0, href: "/desk/voyages?show=under-way#projects" },
    { id: 30, title: "Bougainville at Tahiti", stage: "review", next_step: "The fact checker reads the draft against its sources.", running: 0, href: "/desk/voyages?show=under-way#projects" },
  ],
  proposed: 4, published: 18,
  crew: [
    { key: "managing-editor", name: "Managing editor", role: "coordinator", model: "editorial-judge", version: 3, enabled: true, running: 0, last: { at: "2026-12-05T08:31:00Z", what: "plan for The Endurance expedition" } },
    { key: "history", name: "Historical reporter", role: "research", model: "editorial-writer", version: 2, enabled: true, running: 1, last: { at: "2026-12-05T08:40:00Z", what: "The first circumnavigation" } },
    { key: "diary", name: "Diary writer", role: "writer", model: "local-default", version: 1, enabled: false, running: 0, last: null },
    { key: "factcheck", name: "Fact checker", role: "reviewer", model: "editorial-judge", version: 4, enabled: true, running: 0, last: { at: "2026-12-05T07:58:00Z", what: "Bougainville at Tahiti" } },
  ],
  gateway: { status: "ready", models: 3 }, execution_configured: true, errors: [],
  workers: [
    { worker_id: "editorial-research", roles: ["research"], last_seen_at: "2026-12-05T09:11:20Z", code_sha: "c9c98fb" },
    { worker_id: "editorial-desk", roles: ["coordinator", "reviewer", "writer"], last_seen_at: "2026-12-05T06:02:00Z", code_sha: "c9c98fb" },
  ],
};
const quiet: DeskHomeData = {
  ...morning, decisions: [], proposed: 0,
  works: [{ ...morning.works![0], running: 0 }],
  crew: morning.crew!.map(member => ({ ...member, running: 0 })),
};
const partial: DeskHomeData = {
  ...morning, works: null, crew: null, proposed: null, errors: ["Projects", "Agent registry"],
  gateway: { status: "unavailable", models: 0 }, workers: null,
  decisions: [{ kind: "appeal", id: "appeal-97", title: "The wreck of the Batavia", waiting_since: "2026-12-04T19:00:00Z", href: "/desk/voyages", action: "Read the appeal",
    question: "A contributor appeals a rejection. Under the Carta an appeal is settled by the Editor-in-chief alone.",
    record: "#97 · new-voyage · appealed by example-contributor" }],
};

export default function DeskHomeSpecimen() {
  return <>
    <div className="dk-page"><Chapters current="/specimen/desk-home" /><h1 className="dk-title">The desk, at a glance</h1>
      <p>The desk&rsquo;s first page, with illustrative records, in the night register. It opens with the one figure that matters and a numbered queue for every kind of decision; then what moves without the editor, by stage; then who is doing it. The rail is five places, and the one figure on it stands beside Today, where a decision waits. The Desk has its own thin bar: the wordmark leads back to the atlas, &ldquo;Desk&rdquo; to this page, and the account closes the line.</p></div>
    <div className="desk-night desk-room"><DeskRail active="today" waiting={{ today: 4 }}><section><DeskHomeView data={morning} now={NOW} /></section></DeskRail></div>
    <div className="dk-page"><h2>A quiet day</h2><p>A zero is a finding and is said out loud. The queue does not disappear; it says that nothing waits.</p>
      <DeskHomeView data={quiet} now={NOW} idPrefix="specimen-quiet" /></div>
    <div className="dk-page"><h2>A partial read</h2><p>A record that could not be read is unknown, never an empty queue. An appeal is the one alarm and goes first.</p>
      <DeskHomeView data={partial} now={NOW} idPrefix="specimen-partial" /></div>
  </>;
}
