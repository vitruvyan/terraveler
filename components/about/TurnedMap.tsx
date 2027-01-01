"use client";

import { useState } from "react";

/** Where the names go on the disc once the north is up, in hundredths of its square. */
const NAMES = [["Europe", 26, 36], ["Asia", 66, 40], ["Africa", 29, 69]] as const;

/** Fra Mauro put the south at the top. The reader turns his world to find their own in it. */
export default function TurnedMap() {
  const [up, setUp] = useState(false);
  return (
    <div className="ab-turn" data-up={up}>
      <div className="ab-disc">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/about/fra-mauro.avif" width={1127} height={1127} alt={`Fra Mauro’s round map of the world, painted in Venice about 1450, ${up ? "turned so that the north is at the top" : "with the south at the top"}.`} />
        {NAMES.map(([name, x, y]) => <span key={name} aria-hidden={!up} style={{ left: `${x}%`, top: `${y}%` }}>{name}</span>)}
      </div>
      <div className="ab-slip">
        <div aria-live="polite">
          <h2>{up ? "There: the same world." : "Can you find Europe?"}</h2>
          <p>{up
            ? "The long blue arm between Europe and Africa is the Mediterranean. Nothing changed but the way you hold it. A map shows what its maker knew, and how. We try to do the same with every voyage, and to tell you which part is missing."
            : "A monk in Venice, Fra Mauro, painted this map of the world about 1450, before the Portuguese had sailed round the Cape of Good Hope. He put the south at the top."}</p>
        </div>
        <button type="button" className="tp-action" onClick={() => setUp(!up)}>{up ? "Put it back as he painted it" : "Turn it north up"}</button>
      </div>
    </div>
  );
}
