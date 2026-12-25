import { nameIn, type Storyboard } from "@/lib/crewStory";

/** The dialogue in writing, with the record behind each line. */
export default function StoryLines({ story }: { story: Pick<Storyboard, "lines" | "guest"> }) {
  return (
    <ol className="story-lines">
      {story.lines.map((line) => (
        <li key={line.id ?? line.words}>
          <p className="story-who">
            {nameIn(story, line.speaker)}
            {line.to && <span> to {nameIn(story, line.to).replace(/^(The|Your)/, (word) => word.toLowerCase())}</span>}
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
