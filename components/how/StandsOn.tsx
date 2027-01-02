"use client";

import { Fragment, useState } from "react";
import type { Rest } from "@/lib/howItWorks";

/** Three paragraphs; the reader opens one to see the passages that hold it up. */
export default function StandsOn({ rests }: { rests: Rest[] }) {
  const [at, setAt] = useState(0);
  return (
    <div className="hw-stand">
      {rests.map(({ text, title, why, passages }, i) => (
        <Fragment key={title}>
          <button type="button" aria-expanded={i === at} aria-controls={`rests-${i}`} onClick={() => setAt(i)}>{text}</button>
          <div id={`rests-${i}`} className="hw-rest" hidden={i !== at}>
            <h3>{title}</h3>
            {passages.map(({ lines, lang, from, note, url }) => (
              <Fragment key={url}>
                <blockquote lang={lang}>{lines.map((line) => <span key={line}>{line}</span>)}</blockquote>
                <p className="eng-credit"><a href={url}>{from}</a>{note && ` · ${note}`}</p>
              </Fragment>
            ))}
            <p className="hw-why">{why}</p>
          </div>
        </Fragment>
      ))}
    </div>
  );
}
