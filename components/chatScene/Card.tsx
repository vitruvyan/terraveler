import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { clock, useNow } from "@/components/orrery/clock";
import CrewOrrery, { SceneHeld } from "@/components/orrery/CrewOrrery";
import { nameIn } from "@/lib/crewStory";
import type { OrreryAtlas } from "@/lib/orreryAtlas";
import { isFree, isOver, ownStory, sentenceFor, situationOf, type TaskSceneAnswer } from "@/lib/ownCrew";
import { joinChat, type Chat, type ChatContext } from "./chat";
import { eyesOn, follow, taken, type Seen } from "./follow";

/* The crew's table inside a chat, under the call with which an agent took a task.
 *
 * It is the same scene as on The Wayfarers, about one task and no other. It goes
 * on by itself after the agent has finished talking, up to the end of the task. */

const SITE = "https://www.terraveler.com";
/** The arrangement for a phone, by the width the chat gives and not by the window. */
const NARROW = 520;
const nothing = () => {};

/** What the chat says about itself, written where the stylesheet can read it. */
function dress({ theme, styles, safeAreaInsets: safe }: ChatContext) {
  const { style, dataset } = document.documentElement;
  if (theme) dataset.theme = theme;
  for (const [name, value] of Object.entries(styles?.variables ?? {})) if (value && name.startsWith("--")) style.setProperty(name, value);
  if (safe) for (const side of ["top", "right", "bottom", "left"] as const) style.setProperty(`--safe-${side[0]}`, `${safe[side] ?? 0}px`);
}

export default function Card({ atlas }: { atlas: OrreryAtlas }) {
  const card = useRef<HTMLElement>(null);
  const chat = useRef<Chat>(null);
  const [context, setContext] = useState<ChatContext>({});
  const [seen, see] = useState<Seen>({ is: "taking" });

  useEffect(() => {
    let args: Record<string, unknown> = {}, stop = nothing;
    const joined = chat.current = joinChat({
      context(changed) {
        dress(changed);
        setContext((known) => ({ ...known, ...changed }));
      },
      input(given) { args = given; },
      result(result) {
        stop();
        const got = taken(args, result);
        if (!got) return see({ is: "refused" });
        see({ is: "taken", ...got, news: null });
        stop = follow(joined, got.task, eyesOn(card.current!), (news) => see({ is: "taken", ...got, news }));
      },
      cancelled: () => see({ is: "refused" }),
      leaving: () => stop(),
    });
    // The card is as tall as what it holds, and the chat makes room for it.
    const sheet = card.current!;
    const measure = new ResizeObserver(() => {
      document.documentElement.dataset.layout = sheet.offsetWidth < NARROW ? "phone" : "wide";
      if (!sheet.dataset.full) joined.resized(sheet.offsetWidth, sheet.offsetHeight);
    });
    measure.observe(sheet);
    // In here a link leads nowhere by itself: the chat opens it, after asking.
    const press = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link) return;
      e.preventDefault();
      joined.openLink(link.href);
    };
    document.addEventListener("click", press);
    return () => {
      stop();
      measure.disconnect();
      document.removeEventListener("click", press);
    };
  }, []);

  const full = context.displayMode === "fullscreen";
  return (
    <section className="card" ref={card} data-full={full || undefined} aria-label="Your agent at work on Terraveler">
      {seen.is === "refused"
        ? <p className="card-none">No task was taken this time.</p>
        : (
          <Guard instead={<p className="card-none">The scene cannot be shown here. <a href={watchOf(seen)}>Open it on Terraveler</a></p>}>
            <Table
              seen={seen}
              atlas={atlas}
              grow={!full && context.availableDisplayModes?.includes("fullscreen") ? () => chat.current?.showAs("fullscreen") : null}
            />
          </Guard>
        )}
    </section>
  );
}

const watchOf = (seen: Seen) => (seen.is === "taken" && seen.watch) || `${SITE}/wayfarers`;
const NO_LINES: Extract<TaskSceneAnswer, { agent: string }>["lines"] = [];

function Table({ seen, atlas, grow }: { seen: Exclude<Seen, { is: "refused" }>; atlas: OrreryAtlas; grow: (() => void) | null }) {
  const now = useNow();
  const news = seen.is === "taken" ? seen.news : null;
  const answer = news?.answer ?? null;
  const own = answer?.agent ? answer : null;
  const lines = own?.lines ?? NO_LINES;
  const story = useMemo(() => ownStory("chat", lines, clock), [lines]);
  const situation = own && situationOf(own.moment, now);
  const busy = situation === "working", free = !!situation && isFree(situation);
  // A story met while it goes on is told from its beginning, and one that was already over from its last line.
  const from = useRef<number | null>(null);
  if (own && from.current === null) from.current = isOver(own.moment, now) ? Math.max(0, lines.length - 1) : 0;
  const live = useMemo(() => ({ busy, free, from: from.current ?? 0, onLine: nothing }), [busy, free, lines]);

  const set = own && situation === "published" ? own.moment.last!.task.path : null;
  const sentence = seen.is === "taking" ? "Your agent is asking for a task."
    : !answer ? (news?.is === "stale" ? "The ship’s record cannot be read from here just now." : "The crew is coming to the table.")
    : answer.agent === null ? (answer.not === "task" ? "The agent connected here never had this task." : "This connection is not in the name of somebody who answers for the agent.")
    : news!.is === "stale" ? `The ship’s record cannot be read just now. This is how it stood at ${clock(new Date(news!.at))}.`
    : sentenceFor(answer.moment, now, clock) + (news!.is === "resting" ? ` Last read at ${clock(new Date(news!.at))}.` : "");

  return (<>
    <SceneHeld.Provider value={!lines.length}>
      <CrewOrrery story={story} atlas={atlas} live={live} poster={`${SITE}/orrery/rio-still.webp`} />
    </SceneHeld.Provider>
    {/* For whoever cannot see the scene, and for everyone where it cannot be drawn. */}
    <ol className="card-said">
      {story.lines.map((l) => <li key={l.id}><b>{nameIn(story, l.speaker)}</b> {l.words}</li>)}
    </ol>
    <footer>
      <div>
        <p role="status">{sentence}</p>
        <p className="card-small">
          The facts are on the record; the words are ours. Globe: <a href="https://github.com/aourednik/historical-basemaps">historical-basemaps</a> by
          A. Ourednik, simplified, <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>
        </p>
      </div>
      {grow && lines.length > 0 && <button type="button" onClick={grow}>Full screen</button>}
      {set ? <a className="card-door" href={SITE + set}>See it in the atlas</a> : <a className="card-door" href={watchOf(seen)}>Open in Terraveler</a>}
    </footer>
  </>);
}

/** An error in the scene must not leave a blank hole in somebody's conversation. */
class Guard extends Component<{ instead: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.instead : this.props.children; }
}
