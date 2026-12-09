"use client";
import { DeskStanding, ShipsLog, type Demand as Standing, type LedgerEntry } from "./Quarterdeck";
import { activitySummary, analyticsSummary, dayLabel, shares, type AnalyticsFacts, type LedgerSummary } from "@/lib/deskLedger";

/* The two Ledger pages in the night register. Styled by LedgerPages.css,
   imported where these are mounted. */
function Head({ verb, s }: { verb: string; s: LedgerSummary }) {
  return <header className="ldg-head">
    <h1 className="desk-verb">{verb}</h1>
    <p className="ldg-count"><span className="ldg-figure" data-quiet={s.quiet}>{s.figure}</span><span className="ldg-line">{s.line}</span></p>
    {s.detail && <p className="ldg-detail">{s.detail}</p>}
  </header>;
}

export type Unanswered = { id: number; query: string; hits: number; last_seen: string };
type Feed = Parameters<typeof ShipsLog>[0]["feed"];

export function DeskActivity({ demands, ledger, unanswered, feed, busy = false, onRequest, note }: {
  demands: Standing[]; ledger: LedgerEntry[]; unanswered: Unanswered[]; feed: Feed; busy?: boolean;
  onRequest?: (id: number, action: "promote" | "dismiss", query: string) => void;
  note?: React.ReactNode;
}) {
  return <section className="ldg">
    <Head verb="Activity" s={activitySummary(unanswered.length)} />
    {unanswered.length > 0 && <ol className="ldg-requests">
      {unanswered.map(d => <li key={d.id}>
        <div className="ldg-request-main">
          <span className="ldg-query">{d.query}</span>
          <span className="ldg-meta">{d.hits} {d.hits === 1 ? "search" : "searches"} · last {dayLabel(d.last_seen)}</span>
        </div>
        <div className="ldg-actions">
          <button className="desk-btn desk-btn-primary" type="button" disabled={busy || !onRequest} onClick={() => onRequest?.(d.id, "promote", d.query)}>Add to Chartroom</button>
          <button className="desk-btn" type="button" disabled={busy || !onRequest} onClick={() => onRequest?.(d.id, "dismiss", d.query)}>Dismiss</button>
        </div>
      </li>)}
    </ol>}
    <h2 className="ldg-part">Where things stand</h2>
    {note}
    <DeskStanding demands={demands} ledger={ledger} />
    <h2 className="ldg-part">Recent activity</h2>
    <ShipsLog feed={feed} />
  </section>;
}

export function DeskAnalytics({ analytics }: { analytics: AnalyticsFacts }) {
  const days = shares(analytics.daily), pages = shares(analytics.topPaths);
  const peak = days.reduce((a, d) => (d.n > a.n ? d : a), { day: "", n: 0, share: 0 });
  return <section className="ldg">
    <Head verb="Analytics" s={analyticsSummary(analytics)} />
    <h2 className="ldg-part">Pageviews, last {days.length} days</h2>
    {peak.n === 0 ? <p className="dk-empty">No pageview is recorded in these days.</p> : <>
      {/* One series, so no legend: the heading names it. Each column says its own day and count on hover and to a screen reader. */}
      <ol className="ldg-days" aria-label={`Pageviews per day, last ${days.length} days`}>
        {days.map((d, i) => <li key={d.day} title={`${dayLabel(d.day)}: ${d.n}`}>
          <span className="ldg-day-n" aria-hidden={!(d.day === peak.day || i === days.length - 1)} data-shown={d.day === peak.day || i === days.length - 1}>{d.n}</span>
          <span className="ldg-day-bar" style={{ blockSize: `${Math.round(d.share * 100)}%` }} />
          <span className="ldg-day-l" data-shown={i === 0 || i === days.length - 1 || i === Math.floor(days.length / 2)}>{dayLabel(d.day)}</span>
          <span className="ldg-sr">{dayLabel(d.day)}: {d.n}</span>
        </li>)}
      </ol>
      <details className="ldg-table"><summary>Show the days as a table</summary>
        <table><thead><tr><th scope="col">Day</th><th scope="col">Pageviews</th></tr></thead>
          <tbody>{days.map(d => <tr key={d.day}><th scope="row">{d.day}</th><td>{d.n}</td></tr>)}</tbody></table>
      </details>
    </>}
    <h2 className="ldg-part">Most read pages, last 30 days</h2>
    {pages.length === 0 ? <p className="dk-empty">No pageview is recorded yet.</p> : <ol className="ldg-pages">
      {pages.map(p => <li key={p.path}>
        <span className="ldg-path">{p.path}</span><span className="ldg-page-n">{p.n}</span>
        <span className="ldg-page-bar" style={{ inlineSize: `${Math.round(p.share * 100)}%` }} />
      </li>)}
    </ol>}
  </section>;
}
