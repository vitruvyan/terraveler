import type { Metadata } from "next";
import "../specimen.css";
import "./directions.css";
import Chapters from "../Chapters";
import Mark from "@/components/Mark";
import Icon from "@/components/Icon";
import { ATLAS as VOYAGES } from "@/lib/voyages";
import { ORBIS, ORBIS_SMALL, DIVIDERS } from "./marks";

/* Three directions for the header and the lockup, drawn with the site's own
   faces and tokens at the size they would live at. Nothing here is wired: the
   links go nowhere and the page exists to be looked at and chosen from. */

export const metadata: Metadata = { title: "Header directions" };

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
    <span className="dir-actions">
      <span className="dir-act"><Icon name="lens" size={17} /></span>
      <span className="dir-act"><Icon name="compass" size={17} /></span>
    </span>
  );
}

/* A — the lockup squared up: the tagline hangs from the wordmark, not the mark. */
function Drawn({ body, className }: { body: string; className?: string }) {
  return <svg className={className} viewBox="0 0 256 256" aria-hidden="true" dangerouslySetInnerHTML={{ __html: body }} />;
}

function HeaderA({ mark, horizon }: { mark?: React.ReactNode; horizon?: boolean }) {
  return (
    <div className="dir-head dir-a" data-horizon={horizon || undefined}>
      <span className="dir-a-brand">
        {horizon ? null : mark ?? <Mark cut="small" className="dir-a-mark" />}
        <span className={horizon ? "wordmark dir-a-word lg-horizon" : "wordmark dir-a-word"}>Terraveler</span>
        <span className="dir-a-tag">{TAGLINE}</span>
      </span>
      <span className="dir-a-nav">
        {NAV.map((n) => (
          <span key={n.label} className="dir-a-link" data-here={n.here || undefined}>
            {n.label}{n.gloss && <small>{n.gloss}</small>}
          </span>
        ))}
      </span>
      <Actions />
    </div>
  );
}

/* B — a masthead: the name owns the page, the nav is a line of the page. */
function HeaderB() {
  return (
    <div className="dir-head dir-b">
      <div className="dir-b-strip">
        <span>An atlas of geo-history</span>
        <span>{VOYAGES.length} voyages · CC BY-SA</span>
      </div>
      <div className="dir-b-name">
        <i /><Mark cut="display" className="dir-b-mark" /><i />
      </div>
      <span className="wordmark dir-b-word">Terraveler</span>
      <span className="dir-b-tag">{TAGLINE}</span>
      <div className="dir-b-nav">
        {NAV.map((n) => <span key={n.label} data-here={n.here || undefined}>{n.label}</span>)}
        <Actions />
      </div>
    </div>
  );
}

/* C — a seal: the mark ringed like a chart's stamp, the nav in small capitals. */
function HeaderC() {
  return (
    <div className="dir-head dir-c">
      <span className="dir-c-brand">
        <span className="dir-c-seal"><Mark cut="small" /></span>
        <span className="dir-c-words">
          <span className="wordmark dir-c-word">Terraveler</span>
          <span className="dir-c-tag">Atlas of geo-history</span>
        </span>
      </span>
      <span className="dir-c-nav">
        {NAV.map((n) => <span key={n.label} data-here={n.here || undefined}>{n.label}</span>)}
      </span>
      <Actions />
    </div>
  );
}

function DeskBar({ kind, mark, horizon }: { kind: "a" | "b" | "c"; mark?: React.ReactNode; horizon?: boolean }) {
  return (
    <div className={`dir-desk dir-desk-${kind}`}>
      {horizon ? null : mark ?? (kind === "c"
        ? <span className="dir-c-seal"><Mark cut="small" /></span>
        : <Mark cut="small" className="dir-a-mark" />)}
      <span className={horizon ? "wordmark dir-desk-word lg-horizon" : "wordmark dir-desk-word"}>Terraveler</span>
      <span className="dir-desk-rule" />
      <span className="dir-desk-name">Desk</span>
    </div>
  );
}

const DIRECTIONS = [
  { id: "A", title: "The imprint, squared up", kind: "a" as const, Head: HeaderA,
    note: "Smallest change. The heavier cut of the mark, the tagline hung from the wordmark, the glosses under their names, one hairline and no shadow." },
  { id: "B", title: "The masthead", kind: "b" as const, Head: HeaderB,
    note: "The name owns the top of the page, as on a printed title. Costs height on first view; it would fold to a one-line bar on scroll." },
  { id: "C", title: "The seal", kind: "c" as const, Head: HeaderC,
    note: "The mark ringed like a chart's stamp and locked to a two-line name. The nav in small capitals; the current page marked by a lozenge." },
];

const LOGOS: { id: string; title: string; note: string; body?: string; small?: string }[] = [
  { id: "1", title: "Orbis", body: ORBIS, small: ORBIS_SMALL,
    note: "The medieval T-O map: the world as a disc, its three lands parted by a T of sea. The T is the name's own initial." },
  { id: "2", title: "Dividers", body: DIVIDERS,
    note: "The tool that walks a distance across a chart, mid-stride, with the leagues it has counted." },
  { id: "3", title: "Horizon", note: "No symbol. The T's bar runs on as the horizon over the whole name, with the sun on it." },
];

function Sizes({ body, small }: { body: string; small?: string }) {
  return (
    <div className="lg-sizes">
      <Drawn body={body} className="lg-big" />
      {[64, 32].map((px) => <Drawn key={px} body={body} className="lg-px" />).map((el, i) => <span key={i} style={{ width: [64, 32][i], height: [64, 32][i] }}>{el}</span>)}
      <span style={{ width: 16, height: 16 }}><Drawn body={small ?? body} className="lg-px" /></span>
    </div>
  );
}

export default function Directions() {
  return (
    <>
      <div className="dk-page">
        <Chapters current="/specimen/directions" />
        <h1 className="dk-title">Header directions</h1>
        <p>Three ways to set the header and the lockup, each on parchment and in the Desk&rsquo;s night register. Sample navigation; nothing is wired.</p>
      </div>
      {DIRECTIONS.map(({ id, title, note, kind, Head }) => (
        <section className="dir" key={id}>
          <header className="dir-cap"><b>{id}</b><h2>{title}</h2><p>{note}</p></header>
          <Head />
          <div className="desk-night"><DeskBar kind={kind} /></div>
        </section>
      ))}
      <div className="dk-page"><h1 className="dk-title">Logo concepts</h1>
        <p>Three marks for header A, in one ink. Each is shown large, at 64, 32 and 16 px, then in the header and in the Desk bar.</p></div>
      {LOGOS.map(({ id, title, note, body, small }) => (
        <section className="dir lg" key={id}>
          <header className="dir-cap"><b>{id}</b><h2>{title}</h2><p>{note}</p></header>
          {body && <Sizes body={body} small={small} />}
          <HeaderA horizon={!body} mark={body && <Drawn body={body} className="dir-a-mark lg-mark" />} />
          <div className="desk-night"><DeskBar kind="a" horizon={!body} mark={body && <Drawn body={body} className="dir-a-mark lg-mark" />} /></div>
        </section>
      ))}
    </>
  );
}
