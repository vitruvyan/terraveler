"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import Icon from "@/components/Icon";
import { VESSEL_NAME, vesselNote, vesselOf, type VesselId } from "@/lib/crewSetting";
import { nameIn, type Storyboard, type StoryLine } from "@/lib/crewStory";
import type { OrreryAtlas } from "@/lib/orreryAtlas";
import type { Theatre, TheatreState } from "./theatre";
import { useFullScreen } from "./fullScreen";
import PaintedPage, { PageStrip } from "./PaintedPage";
import RouteStrip from "./RouteStrip";

/* The orrery, and the controls under it.
 *
 * The page arrives with a still of the scene and works without it. The scene
 * itself (three.js, the globes, the figures) is fetched only when the reader is
 * about to reach it, and only where the browser can draw it. Whatever happens,
 * the whole dialogue is on the page as text, so nothing here is the only way to
 * read anything. */

/** The still, until the scene is ready, and for good where it cannot be drawn. */
const POSTER = "/orrery/rio-still.webp";
/** What a reader who cannot see the scene is told it shows. */
const LABEL =
  "An engraved orrery: the crew stand round one lamp, and the sections of the atlas are worlds on brass arms. A visitor with a lantern for a head waits at the table. For its work the crew goes inside one of the worlds, aboard a vessel shown cut open.";

/** True while the page is still finding out which scene to show: the still stays up and nothing is fetched. */
export const SceneHeld = createContext(false);

/** A story that is still going on. */
export interface Live {
  /** The agent is at work right now. */
  busy: boolean;
  /** The crew has ruled on its last task and it has nothing in hand: after the last line it goes back to its place. */
  free: boolean;
  /** The line to begin at, for a reader who has seen the ones before it. */
  from: number;
  /** Called with each line as it is shown. */
  onLine(line: StoryLine): void;
}

const BEFORE: TheatreState = { line: -1, playing: false, finished: false, bound: null, page: false, frozen: false, still: false };

type Phase = "still" | "ready" | "failed";

export default function CrewOrrery({
  story,
  atlas,
  picture,
  place,
  vessel = null,
  live,
  poster = POSTER,
}: {
  story: Storyboard;
  atlas: OrreryAtlas;
  /** The real picture the story is about. */
  picture?: string;
  /** Where on Earth it belongs: longitude, latitude. */
  place?: readonly [lon: number, lat: number];
  /** What the crew works in while it tells this story, unless a line says otherwise. */
  vessel?: VesselId | null;
  live?: Live;
  /** Where the still is, for a page that is not on this site. */
  poster?: string;
}) {
  const held = useContext(SceneHeld);
  const figure = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const theatre = useRef<Theatre | null>(null);
  /** Playing by itself is for a reader who has not touched the controls yet. */
  const begun = useRef(false);
  const [phase, setPhase] = useState<Phase>("still");
  const [full, toggleFull] = useFullScreen(figure);
  const [state, setState] = useState(BEFORE);
  /** Said aloud only when the reader steps by hand: a running commentary would talk over them. */
  const [aloud, setAloud] = useState("");
  /** What the scene is built from. It is raised once per story, and a live one then grows by itself. */
  const latest = useRef({ story, live });

  useEffect(() => {
    latest.current = { story, live };
    if (live) theatre.current?.tell(story.lines, live.busy, live.free);
  }, [story, live]);

  useEffect(() => {
    if (held) return;
    const host = stage.current!, sheet = canvas.current!;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let gone = false, asked = false;
    let resized: ResizeObserver | undefined;

    const raise = async () => {
      asked = true;
      try {
        const { Theatre } = await import("./theatre");
        if (gone) return;
        const labels = new Map(
          [...host.querySelectorAll<HTMLElement>("[data-world]")].map((el) => [el.dataset.world!, el]),
        );
        const { story, live } = latest.current;
        theatre.current = new Theatre({
          canvas: sheet, stage: host, labels, story, atlas, picture, place, vessel, still, onChange: setState, live: !!live, from: live?.from,
        });
        if (live) theatre.current.tell(story.lines, live.busy, live.free);
        resized = new ResizeObserver(() => theatre.current?.resize());
        resized.observe(host);
        setPhase("ready");
        // The observer below only reports changes, so ask again now that there is something to start.
        seen.unobserve(host);
        seen.observe(host);
      } catch {
        if (!gone) setPhase("failed");
      }
    };

    const near = new IntersectionObserver((entries) => {
      if (entries.at(-1)!.isIntersecting && !asked) void raise();
    }, { rootMargin: "600px 0px" });
    const seen = new IntersectionObserver((entries) => {
      const t = theatre.current, e = entries.at(-1)!;
      if (!t) return;
      if (e.isIntersecting) t.start();
      else t.stop();
      // A replay waits to be looked at, and for a reader who asked for less motion it waits to be asked. A live scene
      // has news to give: it starts sooner, and for that reader it cuts from line to line.
      const { live } = latest.current;
      if (!begun.current && (live ? e.intersectionRatio >= 0.25 : e.intersectionRatio >= 0.5 && !still)) {
        begun.current = true;
        t.play();
      }
    }, { threshold: [0, 0.25, 0.5] });
    const lost = () => {
      theatre.current?.dispose();
      theatre.current = null;
      setPhase("failed");
    };
    near.observe(host);
    seen.observe(host);
    sheet.addEventListener("webglcontextlost", lost);
    return () => {
      gone = true;
      near.disconnect();
      seen.disconnect();
      resized?.disconnect();
      sheet.removeEventListener("webglcontextlost", lost);
      theatre.current?.dispose();
      theatre.current = null;
    };
  }, [story.id, atlas, picture, place, vessel, held]);

  // With the scene goes the button that leaves the full screen, and the dialogue in writing is on the page underneath.
  useEffect(() => {
    if (phase === "failed" && full) toggleFull();
  }, [phase, full, toggleFull]);

  const last = story.lines.length - 1;
  const line = story.lines[state.line];
  const shown = line?.id;
  // A live line is news, so it is also said aloud, once, when it comes up. Until the crew has got there, nobody has heard it.
  const travelling = !!state.bound;
  useEffect(() => {
    const { story, live } = latest.current, now = story.lines.find((l) => l.id === shown);
    if (!live || !now || travelling) return;
    live.onLine(now);
    setAloud(`${nameIn(story, now.speaker)}: ${now.words}`);
  }, [shown, travelling]);
  const go = useCallback((to: number) => {
    const next = story.lines[Math.min(last, Math.max(0, to))];
    begun.current = true;
    theatre.current?.go(to);
    setAloud(`${nameIn(story, next.speaker)}: ${next.words}`);
  }, [story, last]);
  /** While the crew is on its way, "next" means "get there": the line it is going to has not been heard yet. */
  const next = () => {
    if (!line || !theatre.current?.skip()) return go(state.line + 1);
    const words = `${nameIn(story, line.speaker)}: ${line.words}`;
    setAloud((before) => (before === words ? `${words}\u00a0` : words)); // the same words again are no news to a screen reader
  };
  const toggle = () => {
    begun.current = true;
    setAloud("");
    if (state.playing) theatre.current?.pause();
    else theatre.current?.play();
  };
  const idle = phase !== "ready";
  const painted = story.lines.some((l) => l.page);
  const aboard = line && vesselOf(line, vessel);
  const home = live && state.finished ? (state.bound ? "On the way back to its place" : "Back in its place at the table") : null;
  const going = state.bound === "out" ? "Back out to the orrery" : state.bound === "in" && line?.page ? "Into the scroll" : state.bound === "in" && aboard ? `Going aboard the ${VESSEL_NAME[aboard]}` : null;

  return (
    <figure className="orr" ref={figure} data-phase={phase} data-full={full ?? undefined} data-painted={painted || undefined}>
      <div className="orr-stage" ref={stage}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="orr-poster" src={poster} alt={LABEL} />
        <canvas ref={canvas} className="orr-sheet" role="img" aria-label={LABEL} />
        {atlas.realms.map((realm) => (
          <a key={realm.id} className="orr-world" data-world={realm.id} href={realm.href}>
            {realm.label} <span className="orr-count">{realm.count === 1 ? "1 voyage" : `${realm.count} voyages`}</span>
          </a>
        ))}
        <a className="orr-world" data-world="scroll" href={atlas.scroll}>Inferno <span className="orr-count">no voyage yet</span></a>
        <span className="orr-world is-free" data-world="free">The free arm</span>
        {painted && phase === "ready" && <PaintedPage story={story} at={state.line} open={state.page && !(state.bound === "out")} moving={!!state.bound} frozen={state.frozen} still={state.still} />}
      </div>

      {painted && phase !== "failed" && <PageStrip lines={story.lines} at={state.bound === "in" ? state.line - 1 : state.line} />}

      {phase !== "failed" && <RouteStrip lines={story.lines} at={state.bound === "in" ? state.line - 1 : state.line} go={go} />}

      <div className="orr-bar" role="group" aria-label="Play the dialogue">
        {phase !== "failed" && (<>
          <button type="button" onClick={() => go(state.line - 1)} disabled={idle || state.line <= 0} aria-label="Previous line">
            <Icon name="stage-prev" size={22} />
          </button>
          <button
            type="button"
            onClick={toggle}
            disabled={idle}
            aria-label={live ? (state.playing ? "Stop following" : "Follow this agent") : state.playing ? "Pause" : state.finished ? "Play again" : "Play"}
          >
            <Icon name={state.playing ? "pause" : "play"} size={22} />
          </button>
          <button type="button" onClick={next} disabled={idle || (state.line >= last && !state.bound)} aria-label="Next line">
            <Icon name="stage-next" size={22} />
          </button>
          <div className="orr-lines">
            <div className="orr-legs" aria-hidden="true">
              {story.lines.map((_, i) => (
                <span key={i} data-at={i === state.line ? "now" : i < state.line ? "past" : undefined} />
              ))}
            </div>
            <input
              type="range"
              min={Math.min(0, state.line)}
              max={last}
              step={1}
              value={state.line}
              disabled={idle}
              onChange={(e) => go(Number(e.target.value))}
              aria-label="Line of the dialogue"
              aria-valuetext={line ? `Line ${state.line + 1} of ${last + 1}, ${nameIn(story, line.speaker)}` : `Before line 1 of ${last + 1}`}
            />
          </div>
          <button type="button" className="orr-full" onClick={toggleFull} disabled={idle && !full} aria-label="Full screen" aria-pressed={!!full}>
            <Icon name={full ? "full-screen-leave" : "full-screen"} size={22} />
          </button>
        </>)}
        <p className="orr-record">
          {phase === "failed"
            ? "The scene cannot be drawn here. The whole dialogue is written out below."
            : (going ?? home ?? line?.record ?? (live ? "On the record" : `${last + 1} lines, each with its record`))}
        </p>
      </div>
      <p className="orr-aloud" aria-live="polite">{aloud}</p>
      <figcaption className="orr-note">{story.note} {vesselNote(story.lines, vessel)}</figcaption>
    </figure>
  );
}
