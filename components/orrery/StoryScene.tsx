import BalloonFace from "@/components/orrery/BalloonFace";
import CrewOrrery from "@/components/orrery/CrewOrrery";
import type { CrewStory } from "@/lib/crewStory";
import { vesselFor } from "@/lib/crewSetting";
import { orreryAtlas } from "@/lib/orreryAtlas";
import type { MediaItem, Waypoint } from "@/lib/types";
import { ATLAS } from "@/lib/voyages";
import "./story.css";

/* A story on the crew's table. Whoever shows the scene shows the dialogue in
 * writing too (StoryLines.tsx): the scene is never the only way to read a line. */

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
