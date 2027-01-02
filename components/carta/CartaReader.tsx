"use client";

import { Fragment, useEffect, useRef, useState } from "react";

type Part = { id: string; mark: string; name: string; about: string; html: string };

/** The Carta, one article at a time or all at once. Every word is in the page from the
 *  start, for search engines, for agents and for a browser without scripts: an article
 *  that is not open is only hidden. An address may name one: /magna-carta#article-5. */
export default function CartaReader({ opening, parts }: { opening: string; parts: Part[] }) {
  const [at, setAt] = useState(0);
  const [all, setAll] = useState(false);
  const [asked, setAsked] = useState(0);
  const sheet = useRef<HTMLElement>(null);

  useEffect(() => {
    const answer = () => {
      const i = parts.findIndex((p) => `#${p.id}` === location.hash);
      if (i < 0) return;
      setAt(i);
      setAsked((n) => n + 1);
    };
    // A second click on the same link changes no address, and must still be answered.
    const again = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.<HTMLAnchorElement>('a[href^="#article-"]');
      if (link && link.hash === location.hash) answer();
    };
    answer();
    addEventListener("hashchange", answer);
    document.addEventListener("click", again);
    return () => { removeEventListener("hashchange", answer); document.removeEventListener("click", again); };
  }, [parts]);

  // Once the article is open, and not before, there is somewhere to go.
  useEffect(() => {
    if (!asked) return;
    const text = document.getElementById(location.hash.slice(1));
    const beside = text && getComputedStyle(text.parentElement!).display === "grid"; // the contents stand at its side
    (beside ? sheet.current : text)?.scrollIntoView();
  }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className={`mc-sheet${all ? " is-all" : ""}`} ref={sheet} aria-label="The Magna Carta, the full text">
      <noscript><style>{".mc-text[hidden]{display:block!important;grid-row:auto!important}.mc-parts{display:block!important}.mc-parts>button{display:none!important}"}</style></noscript>
      <div className="mc-head">
        <div dangerouslySetInnerHTML={{ __html: opening }} />
        <button type="button" className="tp-action is-secondary" aria-pressed={all} onClick={() => setAll(!all)}>
          {all ? "Back to the contents" : "Read it all in one go"}
        </button>
      </div>
      <div className="mc-parts">
        {parts.map(({ id, mark, name, about, html }, i) => (
          <Fragment key={id}>
            <button type="button" aria-expanded={all || i === at} aria-controls={id} onClick={() => setAt(i)}>
              <i>{mark}</i><b>{name}</b><small>{about}</small>
            </button>
            <div className="mc-text" id={id} hidden={!all && i !== at} dangerouslySetInnerHTML={{ __html: html }} />
          </Fragment>
        ))}
      </div>
    </section>
  );
}
