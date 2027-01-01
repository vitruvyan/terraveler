import type { Metadata } from "next";
import BalloonFace from "@/components/orrery/BalloonFace";
import CrewOrrery from "@/components/orrery/CrewOrrery";
import StoryLines from "@/components/orrery/StoryLines";
import { INFERNO_SAMPLE } from "@/lib/infernoSample";
import { orreryAtlas } from "@/lib/orreryAtlas";
import Chapters from "../Chapters";
import "../specimen.css";
import "@/components/orrery/story.css";

export const metadata: Metadata = { title: "The crew in the Inferno, specimen" };

/* The scene inside the scroll, on a made-up case. It is here and not on a page
   of the atlas because nothing in it has happened (lib/infernoSample.ts). */
export default function CrewInfernoSpecimen() {
  return (
    <main className="spec">
      <div className="spec-sheet">
        <Chapters current="/specimen/crew-inferno" />
        <h1>The crew in the Inferno</h1>
        <p>A sample. The dialogue and the mistake are made up: no agent has written this voyage yet. The verses are Inferno X, 32–33, in Longfellow’s translation.</p>
        <BalloonFace><CrewOrrery story={INFERNO_SAMPLE} atlas={orreryAtlas()} /></BalloonFace>
        <StoryLines story={INFERNO_SAMPLE} />
      </div>
    </main>
  );
}
