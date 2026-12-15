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
 * remembers. On a phone it is one button showing the active instrument and
 * opens to the same labelled list.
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
  const [open, setOpen] = useState(false); // phone only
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

  const current = tools.find((t) => t.id === active) ?? tools[0];
  const labelled = phone ? open : !folded;

  return (
    <nav
      className={`lens-rail${labelled ? " is-labelled" : ""}`}
      aria-label="Instruments"
    >
      {phone && !open ? (
        <button
          type="button"
          className="lens-btn lens-btn-ico rail-toggle"
          data-tool={current.id}
          aria-label={`Instruments — ${current.words.label}`}
          aria-expanded={false}
          onClick={() => setOpen(true)}
        >
          <Icon name={current.words.icon} size={19} />
        </button>
      ) : (
        <>
          {tools.map(({ id, words }) => (
            <button
              key={id}
              type="button"
              className={`lens-btn lens-btn-ico${active === id ? " active" : ""}`}
              data-tool={id}
              aria-pressed={active === id}
              aria-label={labelled ? undefined : words.label}
              title={labelled ? words.hint : `${words.label} — ${words.hint}`}
              onClick={() => {
                onSelect(id);
                setOpen(false);
              }}
            >
              <Icon name={words.icon} size={19} />
              {labelled && <span className="rail-label">{words.label}</span>}
            </button>
          ))}
          {phone ? (
            <button
              type="button"
              className="lens-btn lens-btn-ico rail-close"
              aria-label="Close instruments"
              onClick={() => setOpen(false)}
            >
              <Icon name="close" size={15} />
            </button>
          ) : (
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
          )}
        </>
      )}
    </nav>
  );
}
