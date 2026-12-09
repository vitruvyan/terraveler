import type { Metadata } from "next";
import Chapters from "../Chapters";
import DeskRail from "@/components/desk/DeskRail";
import AgentTeam, { type AgentTeamData } from "@/components/desk/AgentTeam";
import "../specimen.css";
import "../../desk/editorial.css";

export const metadata: Metadata = { title: "Desk crew specimen" };

/* Illustrative configurations. The component is the one the desk renders; the
   records are not live, and saving from here reaches the gated desk API. */
const agent = (agent_key: string, name: string, role: "coordinator" | "research" | "writer" | "reviewer", model: string, version: number, enabled: boolean, specialty: string | null) =>
  ({ agent_key, name, role, model, version, enabled, specialty, instructions: "Illustrative instructions.", created_at: "2026-12-01T09:00:00Z" });
const team: AgentTeamData = {
  agents: [
    agent("managing-editor", "Managing editor", "coordinator", "editorial-judge", 3, true, "managing-editor"),
    agent("history", "Historical reporter", "research", "editorial-writer", 2, true, "history"),
    agent("diary", "Diary writer", "writer", "local-default", 1, false, null),
    agent("factcheck", "Fact checker", "reviewer", "editorial-judge", 4, true, null),
    agent("photo", "Photo editor", "research", "editorial-vision-old", 1, true, null),
  ],
  models: [{ id: "editorial-judge" }, { id: "editorial-writer" }, { id: "editorial-vision" }, { id: "local-default" }],
  gateway: { status: "ready" }, execution: "not-observed",
};

export default function DeskCrewSpecimen() {
  return <>
    <div className="dk-page"><Chapters current="/specimen/desk-crew" /><h1 className="dk-title">The crew, and what Limen lists</h1>
      <p>The crew page in the night register, with illustrative configurations. One enabled agent names a model Limen does not list, which is said on its card and in the catalogue.</p></div>
    <div className="desk-night"><DeskRail active="crew" current="/desk/team"><section><AgentTeam initialData={team} /></section></DeskRail></div>
  </>;
}
