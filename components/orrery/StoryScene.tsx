import localFont from "next/font/local";
import CrewOrrery from "@/components/orrery/CrewOrrery";
import type { CrewStory } from "@/lib/crewStory";
import { vesselFor } from "@/lib/crewSetting";
import { orreryAtlas } from "@/lib/orreryAtlas";
import type { MediaItem, Waypoint } from "@/lib/types";
import { ATLAS } from "@/lib/voyages";
import "./story.css";

/* A story on the crew's table. Whoever shows the scene shows the dialogue in
 * writing too (StoryLines.tsx): the scene is never the only way to read a line. */

/* The fourth face, allowed inside a speech balloon and nowhere else
   (.claude/skills/terraveler-design/SKILL.md). Declared here and not in the
   root layout, so that a page without a balloon never downloads it. */
const balloon = localFont({
  src: "../../app/fonts/shantell-balloon.woff2",
  weight: "480",
  variable: "--font-balloon",
  display: "swap",
  adjustFontFallback: false,
});

/** Whatever stands in here may show balloons, and carries the credit of the globe it shows. */
export function BalloonFace({ children }: { children: React.ReactNode }) {
  return <div className={balloon.variable}>{children}</div>;
}

export function GlobeCredit() {
  return (
    <p className="story-credit">
      Globe: coasts simplified from{" "}
      <a href="https://github.com/aourednik/historical-basemaps" rel="noreferrer">historical-basemaps</a> by A. Ourednik,{" "}
      <a href="https://creativecommons.org/licenses/by-sa/4.0/" rel="license noreferrer">CC BY-SA 4.0</a>
    </p>
  );
}

export default function StoryScene({ story, stage, plate }: { story: CrewStory; stage: Waypoint; plate: MediaItem }) {
  const voyage = ATLAS.find((v) => v.slug === story.voyage);
  return (
    <BalloonFace>
      <CrewOrrery
        story={story}
        atlas={orreryAtlas()}
        picture={plate.url}
        place={[stage.longitude, stage.latitude]}
        vessel={voyage ? vesselFor(voyage) : null}
      />
      <GlobeCredit />
    </BalloonFace>
  );
}
