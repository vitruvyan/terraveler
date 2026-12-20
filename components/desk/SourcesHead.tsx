"use client";
import { sourcesSummary, type SourcesFacts, type SourcesSub } from "@/lib/deskSources";

/* What a Sources page opens with: its verb, its figure, and the three pages as
   figures that are also the way between them. Styled by SourcesRoom.css,
   imported where this is mounted. */
export default function SourcesHead({ sub, facts, onGo, tabs = true }: {
  sub: SourcesSub; facts: SourcesFacts; onGo?: (sub: SourcesSub) => void;
  /** Off where the page already carries the Desk's own filter row for the same three pages. */
  tabs?: boolean;
}) {
  const s = sourcesSummary(sub, facts);
  return <>
    <header className="srcr-head">
      <h1 className="desk-verb">{s.verb}</h1>
      <p className="srcr-count">
        <span className="srcr-figure" data-quiet={s.quiet}>{s.figure}</span>
        <span className="srcr-line">{s.line}</span>
      </p>
      {s.detail && <p className="srcr-detail">{s.detail}</p>}
    </header>
    {tabs && <ul className="srcr-tabs" aria-label="Sources pages">
      {s.tabs.map(t => <li key={t.key}>
        <button type="button" data-tab={t.key} aria-current={t.key === sub ? "page" : undefined} onClick={() => onGo?.(t.key)}><b>{t.count}</b> {t.label}</button>
      </li>)}
    </ul>}
  </>;
}
