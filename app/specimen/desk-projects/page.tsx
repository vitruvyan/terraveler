import type { Metadata } from "next";
import Chapters from "../Chapters";
import DeskRail from "@/components/desk/DeskRail";
import EditorialProjects, { type Project } from "@/components/desk/EditorialProjects";
import "../specimen.css";
import "../../desk/editorial.css";

export const metadata: Metadata = { title: "Desk projects specimen" };

/* Illustrative records for the list. Opening a project reads the gated desk
   API, so the detail is not shown here. */
const project = (id: number, title: string, state: string | null, next_step: string, objective: string, contributions = 1): Project => ({
  id, topic_key: title.toLowerCase().replace(/[^a-z]+/g, "-"), title, objective,
  contributions: Array.from({ length: contributions }, (_, i) => ({ submission_id: id * 10 + i, title: "", type: "idea", status: "approved" })),
  tasks: [], latest_draft: null,
  pipeline: state ? { id, state, revision: 1, next_step } : null,
});
const projects: Project[] = [
  project(25, "From conquest to survival", "awaiting-editor", "Read the draft and decide.", "Cabeza de Vaca's eight years from Florida to Mexico.", 3),
  project(26, "The first circumnavigation", "researching", "Check the primary account against Pigafetta.", "The fleet from Seville to the Moluccas and home.", 2),
  project(28, "The Endurance expedition", "researching", "Three source tasks are open in the queue.", "Shackleton's crossing and the open-boat journey."),
  project(29, "Ibn Battuta in Mali", "writing", "The writer combines the collected passages.", "The Sahara crossing and the court at Mali."),
  project(30, "Bougainville at Tahiti", "reviewing", "The fact checker reads the draft against its sources.", "Nine days at Tahiti in April 1768."),
  project(31, "The Manila galleon", null, "", ""),
];

export default function DeskProjectsSpecimen() {
  return <>
    <div className="dk-page"><Chapters current="/specimen/desk-projects" /><h1 className="dk-title">The projects</h1>
      <p>The projects page in the night register, with illustrative records. The figure is the projects that wait for the editor; each stage figure is the filter that shows the projects standing in it.</p></div>
    <div className="desk-night"><DeskRail active="content" current="/desk/projects"><section><EditorialProjects initial={{ projects, configured: true }} /></section></DeskRail></div>
  </>;
}
