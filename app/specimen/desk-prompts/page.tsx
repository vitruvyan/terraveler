import type { Metadata } from "next";
import Chapters from "../Chapters";
import DeskRail from "@/components/desk/DeskRail";
import PromptRoom from "@/components/desk/PromptRoom";
import type { PromptRecord } from "@/lib/deskPrompts";
import "../specimen.css";
import "../../desk/editorial.css";
import "@/components/desk/DeskHome.css";
import "@/components/desk/PromptRoom.css";

export const metadata: Metadata = { title: "Desk prompts specimen" };

/* Illustrative records: one prompt has two versions, one has none. */
const v = (id: number, prompt_key: PromptRecord["prompt_key"], version: number, body: string, notes: string, created_at: string): PromptRecord => ({ id, prompt_key, version, body, notes, created_at, created_by: "editor-in-chief" });
const versions: PromptRecord[] = [
  v(1, "client_compatibility_preamble", 1, "If your client cannot call tools directly, say so before anything else.", "Seeded from the code, verbatim.", "2026-09-10T09:00:00Z"),
  v(3, "onboarding", 2, "Your goal is to contribute to the Terraveler atlas.\n1. Call get_contract and read it.\n2. {{target}}\n3. Deliver the evidence; do not wait for a confirmation these tools do not need.", "Added the autonomy instruction: an agent stopped mid-task waiting for a confirmation.", "2026-09-13T21:00:00Z"),
  v(2, "onboarding", 1, "Your goal is to contribute to the Terraveler atlas.\n1. Call get_contract and read it.\n2. {{target}}", "Seeded from the code, verbatim.", "2026-09-10T09:00:00Z"),
  v(4, "proposal", 1, "Propose one voyage the atlas does not hold. Name the primary source you would read first.", "Seeded from the code, verbatim.", "2026-09-10T09:00:00Z"),
  v(5, "source_proposal", 1, "Propose a public-domain or CC source. Say what it is for and which voyage it serves.", "Seeded from the code, verbatim.", "2026-09-10T09:00:00Z"),
];

export default function DeskPromptsSpecimen() {
  return <>
    <div className="dk-page"><Chapters current="/specimen/desk-prompts" /><h1 className="dk-title">The prompts</h1>
      <p>The prompt registry in the night register, with illustrative records. Every prompt is a closed row with its version and the day it last changed; opening one shows the text. A prompt with no version says so.</p></div>
    <div className="desk-night"><DeskRail active="settings" current="/desk?tab=prompts"><PromptRoom versions={versions} /></DeskRail></div>
  </>;
}
