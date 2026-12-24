import localFont from "next/font/local";
import CrewOrrery from "@/components/orrery/CrewOrrery";
import { CAST, type CrewStory } from "@/lib/crewStory";
import { orreryAtlas } from "@/lib/orreryAtlas";
import type { MediaItem, Waypoint } from "@/lib/types";
import "./story.css";

/* A story on the crew's table, and the same story in writing. Whoever shows the
 * scene shows the dialogue too: the scene is never the only way to read a line. */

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

export default function StoryScene({ story, stage, plate }: { story: CrewStory; stage: Waypoint; plate: MediaItem }) {
  return (
    <div className={balloon.variable}>
      <CrewOrrery
        story={story}
        atlas={orreryAtlas()}
        picture={plate.url}
        place={[stage.longitude, stage.latitude]}
        poster="/orrery/rio-still.webp"
        label="An engraved orrery: the crew stand round one lamp, and the sections of the atlas are worlds on brass arms. A visitor with a lantern for a head waits at the table."
      />
      <p className="story-credit">
        Globe: coasts simplified from{" "}
        <a href="https://github.com/aourednik/historical-basemaps" rel="noreferrer">historical-basemaps</a> by A. Ourednik,{" "}
        <a href="https://creativecommons.org/licenses/by-sa/4.0/" rel="license noreferrer">CC BY-SA 4.0</a>
      </p>
    </div>
  );
}

export function StoryLines({ story }: { story: CrewStory }) {
  return (
    <ol className="story-lines">
      {story.lines.map((line) => (
        <li key={line.words}>
          <p className="story-who">
            {CAST[line.speaker].name}
            {line.to && <span> to {CAST[line.to].name.replace(/^The/, "the")}</span>}
          </p>
          <p className="story-words">{line.words}</p>
          <p className="story-record">
            {line.record.split(" · ").map((part) => <span key={part}>{part} </span>)}
          </p>
        </li>
      ))}
    </ol>
  );
}
