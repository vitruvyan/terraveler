"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { nameIn, type CastId, type Storyboard, type StoryLine } from "@/lib/crewStory";
import { INFERNO, pagesAt, standingOf, type PageMark, type PageStanding } from "@/lib/paintedPage";
import "./painted.css";

/* INSIDE THE SCROLL.
 *
 * The engraved crew cannot stand in a painted world, so it is painted too: the
 * same people as figures in the margin, on a plank let down beside the page.
 * They never stand on the painting. The page is a window on a long strip, one
 * painting and one sheet of bare parchment for every stop the story visits.
 *
 * It is drawn at one size (a wide one or a tall one) and scaled to the stage. On
 * a tall stage it is as wide as the screen, and a short screen shows less of the
 * painting: the parchment and the crew are always there. It is a picture of the story:
 * the words are on the page in writing and are said aloud by CrewOrrery. */

const AT = "/orrery/inferno";
const WIDE = { w: 1180, h: 730, sheet: 730, across: 725, text: 257, figure: 115, from: -6, crew: 427, tall: 213 };
const TALL = { w: 390, h: 760, sheet: 481, across: 390, text: 226, figure: 78, from: 6, crew: 92, tall: 149 };

/** The least height a tall page can be drawn in, with a strip of painting still over the parchment. */
const LEAST = 590;

/** Left to right on the plank, and how far down from the top of its drawing each head begins. */
const FIGURES: readonly { id: CastId; head: number }[] = [
  { id: "editor", head: 0.15 },
  { id: "publisher", head: 0.04 },
  { id: "reviewer", head: 0.1 },
  { id: "gate", head: 0.04 },
  { id: "guest", head: 0.04 },
];
const POSES = ["rest", "speak", "write"] as const;
/** Initials that have been painted, bare and gilded. Any other one is written with the pen. */
const PAINTED_INITIALS = ["V"];

/** Words that write themselves when they are new, and simply stand there when the reader comes back to them. */
function Ink({ children, fresh, after = 0, black }: { children: React.ReactNode; fresh: boolean; after?: number; black: boolean }) {
  const [wet] = useState(fresh);
  return <span className="pp-ink" data-wet={wet || undefined} data-black={black || undefined} style={{ animationDelay: `${after}s` }}>{children}</span>;
}

function Verse({ verse, gold, fresh }: { verse: NonNullable<PageMark["verse"]>; gold: boolean; fresh: boolean }) {
  const [first, ...rest] = verse.original, initial = PAINTED_INITIALS.includes(first[0]);
  return (
    <div className="pp-verse" data-initial={initial || undefined}>
      {initial && (
        <span className="pp-cap">
          <img src={`${AT}/bare.webp`} alt="" />
          <img className="pp-gilt" data-gold={gold || undefined} src={`${AT}/gilt.webp`} alt="" />
        </span>
      )}
      <p className="pp-original">
        {[initial ? first.slice(1) : first, ...rest].map((words, i) => (
          <Ink key={i} fresh={fresh} after={i * 1.4} black={verse.checked}>{words}</Ink>
        ))}
      </p>
      <p className="pp-english">
        {verse.english.map((words, i) => <Ink key={i} fresh={fresh} after={2.6 + i * 0.8} black={verse.checked}>{words}</Ink>)}
      </p>
    </div>
  );
}

function Gloss({ gloss, fresh }: { gloss: NonNullable<PageMark["gloss"]>; fresh: boolean }) {
  const [before, after] = gloss.struck ? gloss.words.split(gloss.struck) : [gloss.words, ""];
  return (
    <p className="pp-gloss">
      <Ink fresh={fresh} black={gloss.checked}>{before}{gloss.struck && <s>{gloss.struck}</s>}{after}</Ink>
    </p>
  );
}

export default function PaintedPage({ story, at, open, moving, frozen, still }: {
  story: Storyboard; at: number; open: boolean; moving: boolean; frozen: boolean; still: boolean;
}) {
  const box = useRef<HTMLDivElement>(null), margin = useRef<HTMLDivElement>(null), band = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ tall: false, scale: 1, height: WIDE.h, x: 0, y: 0 });
  const [tail, setTail] = useState("");
  /** The line the page was last seen at, to tell a step forward from a jump. */
  const [seen, setSeen] = useState({ at, step: false });
  if (seen.at !== at) setSeen({ at, step: at === seen.at + 1 });
  /** Being let down to another stop: nobody speaks until the plank has stopped swinging. */
  const [sinking, setSinking] = useState(false);

  const visited = [...new Set(story.lines.flatMap((l) => (l.page ? [l.page.stop] : [])))];
  const stops = visited.flatMap((id) => INFERNO.stops.filter((s) => s.id === id));
  // While the scroll rolls up behind them the page keeps what was on it.
  const upTo = Math.max(0, at), line: StoryLine | undefined = story.lines.slice(0, upTo + 1).findLast((l) => l.page) ?? story.lines.find((l) => l.page);
  const pages = pagesAt(story.lines, upTo), page = line?.page, stop = page?.stop;

  useLayoutEffect(() => {
    const el = box.current!;
    const fit = () => {
      const { clientWidth: w, clientHeight: h } = el, tall = w < h * 1.05, d = tall ? TALL : WIDE;
      const scale = tall ? Math.min(w / d.w, h / LEAST) : Math.min(w / d.w, h / d.h);
      const height = tall ? h / scale : d.h; // in the drawing's own pixels
      setSize({ tall, scale, height, x: (w - d.w * scale) / 2, y: (h - height * scale) / 2 });
    };
    const watch = new ResizeObserver(fit);
    fit();
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const was = useRef(stop);
  useEffect(() => {
    const from = was.current;
    was.current = stop;
    if (!open || from === stop || !seen.step || still) return;
    setSinking(true);
    const settled = setTimeout(() => setSinking(false), 2400);
    return () => {
      clearTimeout(settled);
      setSinking(false);
    };
  }, [stop, open, seen.step, still]);

  const d = size.tall ? TALL : WIDE, cut = d.h - size.height, sheet = d.sheet - cut, speaker = line?.speaker, talking = open && !moving && !sinking;
  // The tail goes from the band to the speaker's head, wherever the words have made the band end.
  useLayoutEffect(() => {
    const seat = FIGURES.findIndex((f) => f.id === speaker), b = band.current, m = margin.current;
    if (!b || !m || seat < 0) return setTail("");
    const x = d.from + seat * 73 + d.figure * 0.425, y1 = d.crew + FIGURES[seat].head * d.figure * 1.85 + 3;
    const y0 = b.offsetTop + b.offsetHeight - 3, mid = (y1 - y0) / 2, c = Math.max(46, Math.min(m.offsetWidth - 60, x));
    setTail(`M${c - 9} ${y0}C${c - 15} ${y0 + mid} ${x + 8} ${y0 + mid} ${x} ${y1}C${x + 14} ${y0 + mid * 1.1} ${c + 5} ${y0 + mid} ${c + 9} ${y0}Z`);
  }, [speaker, line?.words, d, talking]);

  if (!line || !page) return null;
  let above = 0;
  const offsets = stops.map((s) => (above += (s.painting?.ratio ?? 0) * d.across + d.text) - sheet);
  const now = stops.find((s) => s.id === stop);

  return (
    <div className="pp" ref={box} aria-hidden="true" data-open={open || undefined} data-moving={(moving && !still) || undefined} data-frozen={frozen || undefined} data-still={still || undefined} data-tall={size.tall || undefined} data-sinking={sinking || undefined}>
      <div className="pp-page" style={{ width: d.w, height: size.height, transform: `translate(${size.x}px,${size.y}px) scale(${size.scale})` }}>
        <div className="pp-sheet" style={size.tall ? { height: sheet } : undefined}>
          <div className="pp-strip" data-step={seen.step || undefined} style={{ transform: `translateY(${-Math.max(0, offsets[stops.indexOf(now!)] ?? 0)}px)` }}>
            {stops.map((s) => {
              const left = pages.get(s.id), here = s.id === stop;
              return (
                <div key={s.id}>
                  {s.painting && <img className="pp-painting" src={s.painting.url} alt="" style={{ height: s.painting.ratio * d.across }} />}
                  <div className="pp-text" style={{ height: d.text }}>
                    {!left?.verse && !left?.gloss && <p className="pp-blank">{s.canto}</p>}
                    {left?.verse && <Verse key={left.verse.original.join()} verse={left.verse} gold={!!left.gold} fresh={seen.step} />}
                    {left?.gloss && <Gloss key={left.gloss.words} gloss={left.gloss} fresh={seen.step} />}
                    {here && page.glass && talking && <i key={at} className="pp-glass" data-on={page.glass} />}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="pp-border" />
        <div className="pp-margin" ref={margin} style={size.tall ? { top: sheet + 2 } : undefined}>
          <p className="pp-folio"><b>{now?.canto}</b>{now?.circle}</p>
          <i className="pp-rope" /><i className="pp-rope is-right" /><i className="pp-plank" />
          <div className="pp-crew">
            {FIGURES.map(({ id }, i) => {
              const pose = !talking ? "rest" : page.hand === id ? "write" : speaker === id ? "speak" : "rest";
              return (
                <span key={id} className="pp-figure" data-on={(talking && speaker === id) || undefined} style={{ left: d.from + i * 73 }}>
                  {POSES.map((p) => <img key={p} src={`${AT}/${id}-${p}.webp`} alt="" hidden={p !== pose} />)}
                </span>
              );
            })}
          </div>
          <svg className="pp-tail" data-on={talking || undefined}><path d={tail} /></svg>
          <div className="pp-band" ref={band} data-on={talking || undefined}><b>{nameIn(story, line.speaker)}</b><span>{line.words}</span></div>
        </div>
      </div>
      <img className="pp-roll" src={`${AT}/roll.webp`} alt="" />
    </div>
  );
}

const STANDING: Record<PageStanding, string> = { blank: "blank", draft: "being written", checked: "checked", gold: "in the atlas" };
const SAYS: Record<PageStanding, string> = {
  blank: "A blank page.",
  draft: "Pale ink: a draft.",
  checked: "Black ink: checked.",
  gold: "A gilded initial: in the atlas.",
};

/** The whole scroll under the scene: how far each stop has got. */
export function PageStrip({ lines, at }: { lines: readonly StoryLine[]; at: number }) {
  const pages = pagesAt(lines, at), here = lines[at]?.page;
  const written = INFERNO.stops.filter((s) => standingOf(pages.get(s.id)) === "gold").length;
  return (
    <section className="pp-stops" aria-label={`${INFERNO.title}, stop by stop`}>
      <header>
        <h2>{INFERNO.title}</h2>
        <p>{here ? SAYS[standingOf(here)] : `${INFERNO.stops.length} stops, ${written ? `${written} in the atlas` : "all of them blank"}.`}</p>
      </header>
      <ol>
        {INFERNO.stops.map((s) => {
          const standing = standingOf(pages.get(s.id));
          return (
            <li key={s.id} data-standing={standing} aria-current={here?.stop === s.id ? "step" : undefined}>
              <i /><b>{s.name}</b><span className="pp-said">, {STANDING[standing]}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
