"use client";

import Link from "next/link";
import { useState } from "react";
import type { Rest } from "@/lib/aboutPage";

const ALT = ["A full shelf.", "A shelf half full.", "A shelf with a few books.", "A shelf with four sheets of paper."];

/** Four bookcases, from full to nearly empty; each tab stands under its own. */
export default function FourShelves({ rests }: { rests: (Rest & { count: number; href: string })[] }) {
  const [at, setAt] = useState(0);
  const rest = rests[at];
  return (
    <div className="ab-shelves">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="ab-wide" src="/about/evidence.avif" width={2320} height={800} loading="lazy" alt="Four bookcases in a row, from full to empty. On the last there are only four sheets of paper." />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="ab-small" src={`/about/bay-${at}.avif`} width={700} height={540} loading="lazy" alt={ALT[at]} />
      <div className="ab-tabs" role="group" aria-label="Choose a shelf">
        {rests.map((r, i) => (
          <button key={r.slug} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>
            {r.tab}<small>{r.count} {r.count === 1 ? "voyage" : "voyages"}</small>
          </button>
        ))}
      </div>
      <div className="ab-tell" aria-live="polite">
        <div>
          <p className="ab-soft">{rest.count === 1 ? "The only one" : "For example"}</p>
          <h3><Link href={rest.href}>{rest.who}</Link></h3>
          <p className="ab-soft">{rest.what}</p>
        </div>
        <dl><dt>What is left</dt><dd>{rest.left}</dd><dt>What was lost</dt><dd>{rest.lost}</dd></dl>
      </div>
    </div>
  );
}
