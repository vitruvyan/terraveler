"use client";

import { useEffect, useState } from "react";
import Icon from "@/components/Icon";
import type { ToolId, ToolWords } from "@/lib/lexicon";

/* THE INSTRUMENTS — "what can I do with this voyage?"
 *
 * The rail was five unlabelled icons, built twice (Earth and the orrery each
 * kept a copy), with a disabled "coming soon" at the bottom of each and a
 * Plates lens that opened onto "No plates recorded". Its words lived in
 * `title=` tooltips, which say nothing under a finger and nothing to anyone
 * who does not already think to hover.
 *
 * One rail now, for every experience. The voyage supplies the words
 * (lib/lexicon.ts) and the list (toolsFor: an instrument with nothing to show
 * is not offered). On a wide screen every instrument prints its name beside
 * its mark; a reader who knows them can fold the names away, and the rail
 * remembers. On a phone it is a row of labelled tabs at the head of the bottom
 * sheet.
 *
 * The assistant is the last instrument. It used to be a door of its own in
 * the opposite corner, opening a window that landed on top of the lens panel;
 * now it opens in the same panel as everything else, so there is one place a
 * panel appears and one way to close it. */

const FOLD_KEY = "tv:rail-folded";

export default function ToolRail({
  tools,
  active,
  onSelect,
  phone,
}: {
  tools: { id: ToolId; words: ToolWords }[];
  /** The instrument whose panel is open, or null. */
  active: ToolId | null;
  onSelect: (id: ToolId) => void;
  phone: boolean;
}) {
  const [folded, setFolded] = useState(false); // wide only

  useEffect(() => {
    try {
      setFolded(localStorage.getItem(FOLD_KEY) === "1");
    } catch {}
  }, []);

  const fold = (v: boolean) => {
    setFolded(v);
    try {
      localStorage.setItem(FOLD_KEY, v ? "1" : "0");
    } catch {}
  };

  const labelled = !folded;

  /* On a phone the instruments are a row of labelled tabs at the head of the
     bottom sheet (the transport bar), not a button floating over the route.
     Every instrument is visible and named; a tap opens its panel as the
     sheet's upper half, and the row stays in reach below it to switch. */
  if (phone) {
    return (
      <nav className="rail-tabs" aria-label="Instruments">
        {tools.map(({ id, words }) => (
          <button
            key={id}
            type="button"
            className={`rail-tab${active === id ? " active" : ""}`}
            data-tool={id}
            aria-pressed={active === id}
            onClick={() => onSelect(id)}
          >
            <Icon name={words.icon} size={17} />
            <span className="rail-label">{words.label}</span>
          </button>
        ))}
      </nav>
    );
  }

  return (
    <nav
      className={`lens-rail${labelled ? " is-labelled" : ""}`}
      aria-label="Instruments"
    >
      {tools.map(({ id, words }) => (
        <button
          key={id}
          type="button"
          className={`lens-btn lens-btn-ico${active === id ? " active" : ""}`}
          data-tool={id}
          aria-pressed={active === id}
          aria-label={labelled ? undefined : words.label}
          title={labelled ? words.hint : `${words.label} — ${words.hint}`}
          onClick={() => onSelect(id)}
        >
          <Icon name={words.icon} size={19} />
          {labelled && <span className="rail-label">{words.label}</span>}
        </button>
      ))}
      <button
        type="button"
        className="lens-btn rail-fold"
        aria-label={folded ? "Show instrument names" : "Hide instrument names"}
        title={folded ? "Show names" : "Hide names"}
        onClick={() => fold(!folded)}
      >
        <Icon name={folded ? "chevron-right" : "chevron-left"} size={15} />
        {!folded && <span className="rail-label rail-fold-label">Hide names</span>}
      </button>
    </nav>
  );
}
