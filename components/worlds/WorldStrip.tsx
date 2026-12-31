"use client";

import { useState } from "react";
import type { StripStop } from "@/lib/imaginaryWorlds";

/** A world's paintings side by side. Pointing at one, touching it or reaching it by keyboard opens it and gives its verse. */
export default function WorldStrip({ stops, children, action }: { stops: readonly StripStop[]; children: React.ReactNode; action: React.ReactNode }) {
  const [at, setAt] = useState(0);
  const now = stops[at];
  return (
    <>
      <div className="iw-strip" role="group" aria-label={`The ${stops.length} stops of the Inferno`}>
        {stops.map((s, i) => (
          <button key={s.picture} type="button" className={i === at ? "is-on" : undefined} aria-pressed={i === at}
            aria-label={`${s.name}, ${s.where}`} onClick={() => setAt(i)} onFocus={() => setAt(i)}
            onPointerEnter={(e) => { if (e.pointerType === "mouse") setAt(i); }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/worlds/previews/${s.picture}`} alt="" data-stop={i + 1} />
          </button>
        ))}
      </div>
      <section className="iw-in iw-world" aria-label="Inferno">
        <div>{children}</div>
        <div className="iw-verse" aria-live="polite">
          <h3 lang="it">{now.name}</h3>
          <p className="iw-fact">{now.where}, {now.locus}</p>
          <p className="iw-lines" lang="it">{now.lines.slice(0, 3).map((l) => <span key={l}>{l}</span>)}</p>
        </div>
        {action}
      </section>
    </>
  );
}
