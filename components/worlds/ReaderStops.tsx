"use client";

import { useRef, useState, type CSSProperties } from "react";
import type { ReaderMark, ReaderPicture, ReaderStop } from "@/lib/readerMap";

/** The drawing and its margin. Touching a figure on the picture or its name in the margin lights the same thing. */
export default function ReaderStops({ stops, sheet }: { stops: ReaderStop[]; sheet?: ReaderPicture }) {
  const [on, setOn] = useState("");
  const all = useRef<HTMLDivElement>(null);
  const pick = (id: string) => setOn((was) => was === id ? "" : id);
  /** From the margin the picture may be off the screen, on a sheet above all. */
  const show = (id: string) => {
    pick(id);
    const mark = on === id ? null : all.current?.querySelector(`[data-mark="${id}"]`), at = mark?.getBoundingClientRect();
    if (at && (at.top < 120 || at.bottom > innerHeight - 40)) mark!.scrollIntoView({ block: "center" });
  };

  if (sheet) return (
    <div className="rm-sheet" ref={all} data-wide={sheet.width > sheet.height * 1.2 || undefined}>
      <div className="rm-board">
        <Picture picture={sheet} marks={stops.flatMap((s) => [...(s.place_mark ? [{ ...s.place_mark, n: s.n }] : []), ...s.marks])} on={on} pick={pick} eager />
      </div>
      <div className="rm-list">{stops.map((s) => <section key={s.id} id={s.id} aria-label={s.name}><Margin stop={s} of={stops.length} on={on} pick={show} /></section>)}</div>
    </div>
  );
  return (
    <div className="rm-scroll" ref={all}>
      {stops.map((s, i) => (
        <section key={s.id} id={s.id} aria-label={s.name}>
          <Picture picture={s.picture!} marks={s.marks} on={on} pick={pick} eager={i === 0} />
          <div><div className="rm-stay"><Margin stop={s} of={stops.length} on={on} pick={show} /></div></div>
        </section>
      ))}
    </div>
  );
}

function Margin({ stop: s, of, on, pick }: { stop: ReaderStop; of: number; on: string; pick: (id: string) => void }) {
  const q = s.quotation, touch = [...(s.place_mark ? [{ ...s.place_mark, name: "Show it on the map", note: "" }] : []), ...s.marks];
  return (
    <>
      <p className="rm-fact">{s.n} of {of}</p>
      <h2>{s.name}</h2>
      {s.english && s.english !== s.name && <p className="rm-soft">{s.english}</p>}
      {s.place && <p className="rm-soft">{s.place}</p>}
      {q && <figure>
        <blockquote>
          <p lang={q.lang}>{q.original.map((l, i) => <span key={i}>{l}</span>)}</p>
          {q.english && <p className="rm-soft">{q.english.map((l, i) => <span key={i}>{l}</span>)}</p>}
        </blockquote>
        <figcaption className="rm-fact">{q.source}</figcaption>
      </figure>}
      {touch.length > 0 && <ul>{touch.map((m) => <li key={m.id}><button type="button" aria-pressed={on === m.id} onClick={() => pick(m.id)}><b>{m.name}</b>{m.note && <span>{m.note}</span>}</button></li>)}</ul>}
      {s.by && <p className="rm-fact">Drawn by {s.by.url ? <a href={s.by.url} target="_blank" rel="noopener noreferrer nofollow ugc">{s.by.name}</a> : s.by.name}. {s.by.made_with}</p>}
    </>
  );
}

const pc = (n: number, of: number) => `${(n / of) * 100}%`;
function Picture({ picture: p, marks, on, pick, eager }: { picture: ReaderPicture; marks: (ReaderMark & { n?: number })[]; on: string; pick: (id: string) => void; eager?: boolean }) {
  const lit = marks.find((m) => m.id === on);
  return (
    <div className="rm-frame" style={{ "--wide": pc(p.width, p.crop.w), "--left": `-${pc(p.crop.x, p.crop.w)}` } as CSSProperties}>
      <div className="rm-plane" style={{ aspectRatio: `${p.width} / ${p.height}` }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={p.src} alt={p.alt} width={p.width} height={p.height} loading={eager ? "eager" : "lazy"} />
        {/* A hand on the figure itself does what its mark does; the mark is what the keyboard reaches. */}
        {marks.flatMap((m) => m.areas.map((a, i) => <i key={`${m.id}-${i}`} className="rm-area" data-on={on === m.id && !m.centre || undefined} onClick={() => pick(m.id)} style={{ left: pc(a.x, p.width), top: pc(a.y, p.height), width: pc(a.w, p.width), height: pc(a.h, p.height) }} />))}
        {lit?.centre && <i className="rm-ring" style={{ left: pc(lit.centre.x, p.width), top: pc(lit.centre.y, p.height), width: pc(lit.centre.r * 2, p.width) }} />}
        {marks.map((m) => <button key={m.id} type="button" className="rm-mark" data-mark={m.id} aria-pressed={on === m.id} aria-label={m.name} onClick={() => pick(m.id)} style={{ left: pc(m.pointer.x, p.width), top: pc(m.pointer.y, p.height) }}><span>{m.n}</span></button>)}
      </div>
      <p className="rm-said" aria-live="polite">{lit && <><b>{lit.name}</b>{lit.note && ` ${lit.note}`}</>}</p>
    </div>
  );
}
