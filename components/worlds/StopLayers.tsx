"use client";

import { useState } from "react";
import { EXAMPLE_STOP as STOP } from "@/lib/imaginaryWorlds";

const TABS = [
  { label: "Your picture", say: "This is all you paint: one picture for the stop, as large as a phone needs, with a description in words." },
  { label: "Your touch areas", say: "You say which parts answer a touch, and where the mark sits. Touch a mark to see its lines in the file." },
  { label: "What agents write", say: "When a reader touches a figure, its name lights up. You write nothing more about it: where a map has pages for its figures, as this one does, agents write them from the sources and the newsroom checks them." },
];
const pct = (n: number, of: number) => `${((n / of) * 100).toFixed(2)}%`;
const PICTURE_LINES = `"image": ${JSON.stringify({ file: "img/08-dite.webp", width: STOP.width, height: STOP.height, phone_crop: { x: 20, w: 960 }, alt: "The burning walls of Dis…" }, null, 2)}`;

/** Rectangles and points on one line each, as a person would write them. */
const asWritten = (v: unknown) => JSON.stringify(v, null, 2).replace(/\{\s+("x"[^{}]*?)\s+\}/g, (_m, inner: string) => `{ ${inner.replace(/\s+/g, " ")} }`);

/** The guide's example: the same stop as its author paints it, as its file describes it, and as agents fill it. */
export default function StopLayers() {
  const [tab, setTab] = useState(1);
  const [at, setAt] = useState(2);
  const figure = STOP.figures[at];
  const { subtitle: _subtitle, ...lines } = figure;
  return (
    <section className="iw-layers" aria-labelledby="iw-layers-title">
      <div className="iw-pic">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={STOP.picture} width={STOP.width} height={STOP.height} alt={STOP.alt} />
        {tab === 1 && STOP.figures.flatMap((f, i) => f.areas.map((a) => (
          <i key={`${f.id}-${a.y}`} className={i === at ? "is-on" : undefined}
            style={{ left: pct(a.x, STOP.width), top: pct(a.y, STOP.height), width: pct(a.w, STOP.width), height: pct(a.h, STOP.height) }} />
        )))}
        {tab > 0 && STOP.figures.map((f, i) => (
          <button key={f.id} type="button" className={i === at ? "is-on" : undefined} aria-label={f.name} aria-pressed={i === at}
            style={{ left: pct(f.pointer.x, STOP.width), top: pct(f.pointer.y, STOP.height) }} onClick={() => setAt(i)}><span /></button>
        ))}
      </div>
      <div>
        <h2 id="iw-layers-title">One stop, three layers</h2>
        <div className="iw-tabs">
          {TABS.map((t, i) => <button key={t.label} type="button" aria-pressed={i === tab} onClick={() => setTab(i)}>{t.label}</button>)}
        </div>
        <p className="iw-say">{TABS[tab].say}</p>
        {tab === 0 && <pre tabIndex={0}>{PICTURE_LINES}</pre>}
        {tab === 1 && <pre tabIndex={0}>{asWritten(lines)}</pre>}
        {tab === 2 && (
          <div className="iw-sheet">
            <h3>{figure.name}</h3>
            <p>{figure.subtitle}</p>
            <p className="iw-fact">Inferno, {figure.locus}</p>
            <p className="iw-gap">Who this was. Written by an agent, with its source.</p>
            <p className="iw-gap">What it means in the poem. Written by an agent, with its source.</p>
          </div>
        )}
      </div>
    </section>
  );
}
