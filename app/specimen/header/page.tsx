import type { Metadata } from "next";
import "../specimen.css";
import "../directions/directions.css";
import "./header.css";
import Chapters from "../Chapters";
import Mark from "@/components/Mark";
import Icon from "@/components/Icon";

/* Three ways to give the header more character than a name, a row of links
   and a hairline. Drawn with the site's own faces and tokens; nothing is
   wired and the page exists to be looked at and chosen from. */

export const metadata: Metadata = { title: "Header character" };

const NAV: { label: string; gloss?: string; here?: boolean }[] = [
  { label: "Atlas" },
  { label: "The Wayfarers", gloss: "Agents at work" },
  { label: "How it works" },
  { label: "The Chartroom", gloss: "Contribute", here: true },
  { label: "About" },
];
const TAGLINE = "History, mapped by humans and agents.";

function Actions() {
  return (
    <span className="hc-actions">
      <span className="hc-act"><Icon name="lens" size={17} /></span>
      <span className="hc-act"><Icon name="compass" size={17} /></span>
    </span>
  );
}
function Burger() {
  return <span className="hc-act hc-burger" aria-hidden="true"><i /><i /><i /></span>;
}
function Brand({ cut = "display" }: { cut?: "display" | "small" }) {
  return (
    <span className="hc-brand">
      <Mark cut={cut} className="hc-mark" />
      <span className="wordmark hc-word">Terraveler</span>
      <span className="hc-tag">{TAGLINE}</span>
    </span>
  );
}
function Links() {
  return (
    <span className="hc-nav">
      {NAV.map((n) => (
        <span key={n.label} className="hc-link" data-here={n.here || undefined}>
          <span className="hc-label">{n.label}</span>{n.gloss && <small>{n.gloss}</small>}
        </span>
      ))}
    </span>
  );
}

/* 1 — the neatline: the header ends in the graduated border of a chart. */
function Neatline({ phone }: { phone?: boolean }) {
  return (
    <div className="hc hc-neat" data-phone={phone || undefined}>
      <div className="hc-row">
        <Brand cut={phone ? "small" : "display"} />
        {phone ? <Burger /> : <><Links /><Actions /></>}
      </div>
      <div className="hc-scale" aria-hidden="true" />
    </div>
  );
}

/* 2 — the head band: an ink band over the page, and the place you are in
   hangs from it as a tab. */
function Headband({ phone }: { phone?: boolean }) {
  return (
    <div className="hc hc-band" data-phone={phone || undefined}>
      <div className="hc-strip"><span>{TAGLINE}</span>{!phone && <span className="hc-strip-m">Public-domain sources · CC BY-SA</span>}</div>
      <div className="hc-row">
        <Brand cut={phone ? "small" : "display"} />
        {phone ? <Burger /> : <><Links /><Actions /></>}
      </div>
    </div>
  );
}

/* 3 — the seal: the mark is struck across the header's edge. */
function Seal({ phone }: { phone?: boolean }) {
  return (
    <div className="hc hc-seal" data-phone={phone || undefined}>
      <div className="hc-row">
        <Brand cut="display" />
        {phone ? <Burger /> : <><Links /><Actions /></>}
      </div>
    </div>
  );
}

const DIRECTIONS = [
  { id: "1", title: "The neatline", Head: Neatline,
    note: "The header ends in a chart's graduated border instead of a hairline. Links in small capitals; a lozenge marks where you are." },
  { id: "2", title: "The head band", Head: Headband,
    note: "An ink band runs over the page and carries the tagline. The place you are in hangs from it as a tab; the page closes on a thick-and-thin rule." },
  { id: "3", title: "The seal", Head: Seal,
    note: "The mark is struck large across the header's edge, half on the bar and half on the page. Links in the display italic." },
];

export default function HeaderCharacter() {
  return (
    <>
      <div className="dk-page">
        <Chapters current="/specimen/header" />
        <h1 className="dk-title">Header character</h1>
        <p>Three ways to give the header more character, each at desktop width and as it would fold on a phone. Sample navigation; nothing is wired.</p>
        <p>Chosen on 25 Dec 2026: direction 2, the head band. Replaced on 31 Dec 2026 by the route, the header at the top of this page (<code>components/SiteHeader.tsx</code>, <code>app/editorial-shell.css</code>): glosses under two of the five names made the row uneven. All three stay here as the record of what was set aside.</p>
      </div>
      {DIRECTIONS.map(({ id, title, note, Head }) => (
        <section className="dir hc-sec" key={id} id={`hc-${id}`}>
          <header className="dir-cap"><b>{id}</b><h2>{title}</h2><p>{note}</p></header>
          <div className="hc-stage"><Head /><div className="hc-page" /></div>
          <div className="hc-stage hc-stage-phone"><Head phone /><div className="hc-page" /></div>
        </section>
      ))}
    </>
  );
}
