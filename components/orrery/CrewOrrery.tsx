"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Icon from "@/components/Icon";
import { CAST, type CrewStory } from "@/lib/crewStory";
import type { OrreryAtlas } from "@/lib/orreryAtlas";
import type { Theatre, TheatreState } from "./theatre";

/* The orrery, and the controls under it.
 *
 * The page arrives with a still of the scene and works without it. The scene
 * itself (three.js, the globes, the figures) is fetched only when the reader is
 * about to reach it, and only where the browser can draw it. Whatever happens,
 * the whole dialogue is on the page as text, so nothing here is the only way to
 * read anything. */

const BEFORE: TheatreState = { line: -1, playing: false, finished: false };

type Phase = "still" | "ready" | "failed";

export default function CrewOrrery({
  story,
  atlas,
  picture,
  place,
  poster,
  label,
}: {
  story: CrewStory;
  atlas: OrreryAtlas;
  /** The real picture the story is about. */
  picture?: string;
  /** Where on Earth it belongs: longitude, latitude. */
  place: readonly [lon: number, lat: number];
  /** Shown until the scene is ready, and for good where it cannot be drawn. */
  poster: string;
  /** What a reader who cannot see the scene is told it shows. */
  label: string;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const theatre = useRef<Theatre | null>(null);
  /** Playing by itself is for a reader who has not touched the controls yet. */
  const begun = useRef(false);
  const [phase, setPhase] = useState<Phase>("still");
  const [state, setState] = useState(BEFORE);
  /** Said aloud only when the reader steps by hand: a running commentary would talk over them. */
  const [aloud, setAloud] = useState("");

  useEffect(() => {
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
        theatre.current = new Theatre({ canvas: sheet, stage: host, labels, story, atlas, picture, place, still, onChange: setState });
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
      if (e.intersectionRatio >= 0.5 && !begun.current && !still) {
        begun.current = true;
        t.play();
      }
    }, { threshold: [0, 0.5] });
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
  }, [story, atlas, picture, place]);

  const last = story.lines.length - 1;
  const line = story.lines[state.line];
  const go = useCallback((to: number) => {
    const next = story.lines[Math.min(last, Math.max(0, to))];
    begun.current = true;
    theatre.current?.go(to);
    setAloud(`${CAST[next.speaker].name}: ${next.words}`);
  }, [story, last]);
  const toggle = () => {
    begun.current = true;
    setAloud("");
    if (state.playing) theatre.current?.pause();
    else theatre.current?.play();
  };
  const idle = phase !== "ready";

  return (
    <figure className="orr" data-phase={phase}>
      <div className="orr-stage" ref={stage}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="orr-poster" src={poster} alt={label} />
        <canvas ref={canvas} className="orr-sheet" role="img" aria-label={label} />
        {atlas.realms.map((realm) => (
          <a key={realm.id} className="orr-world" data-world={realm.id} href={realm.href}>
            {realm.label} <span className="orr-count">{realm.count === 1 ? "1 voyage" : `${realm.count} voyages`}</span>
          </a>
        ))}
        <span className="orr-world is-free" data-world="free">The free arm</span>
      </div>

      <div className="orr-bar" role="group" aria-label="Play the dialogue">
        {phase !== "failed" && (<>
          <button type="button" onClick={() => go(state.line - 1)} disabled={idle || state.line <= 0} aria-label="Previous line">
            <Icon name="stage-prev" size={22} />
          </button>
          <button
            type="button"
            onClick={toggle}
            disabled={idle}
            aria-label={state.playing ? "Pause" : state.finished ? "Play again" : "Play"}
          >
            <Icon name={state.playing ? "pause" : "play"} size={22} />
          </button>
          <button type="button" onClick={() => go(state.line + 1)} disabled={idle || state.line >= last} aria-label="Next line">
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
              aria-valuetext={line ? `Line ${state.line + 1} of ${last + 1}, ${CAST[line.speaker].name}` : `Before line 1 of ${last + 1}`}
            />
          </div>
        </>)}
        <p className="orr-record">
          {phase === "failed"
            ? "The scene cannot be drawn here. The whole dialogue is written out below."
            : (line?.record ?? `${last + 1} lines, each with its record`)}
        </p>
      </div>
      <p className="orr-aloud" aria-live="polite">{aloud}</p>
      <figcaption className="orr-note">{story.note}</figcaption>
    </figure>
  );
}
