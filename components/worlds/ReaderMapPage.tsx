import Link from "next/link";
import { openingLine, type Licence, type ReaderMap } from "@/lib/readerMap";
import ReaderStops from "./ReaderStops";
import "./reader.css";

const out = { target: "_blank", rel: "noopener noreferrer nofollow ugc" } as const;
const sentence = (s: string) => /[.!?…]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`;

const Under = ({ licence: l }: { licence: Licence | null }) => l && <span className="rm-fact"> {l.url ? <a href={l.url} {...out}>{l.name}</a> : l.name}</span>;

/** The page of a map somebody drew. The frame is the atlas's paper and never the map's style: styles differ, this does not. */
export default function ReaderMapPage({ map }: { map: ReaderMap }) {
  const { author, licence } = map, others = [...new Set(map.stops.flatMap((s) => s.by && s.by.name !== author.name ? [s.by.name] : []))];
  return (
    <main className="rm">
      <div className="rm-in">
        <header className="rm-open">
          <div>
            <h1>{map.title}</h1>
            <p>{openingLine(map)}</p>
          </div>
          <details>
            <summary>The {map.stops.length} stops of the journey</summary>
            <ol>{map.stops.map((s) => <li key={s.id}><a href={`#${s.id}`}>{s.name}</a></li>)}</ol>
          </details>
        </header>
        <ReaderStops stops={map.stops} sheet={map.sheet} />
        <footer className="rm-end">
          <section>
            <h2>Drawn by {author.url ? <a href={author.url} {...out}>{author.name}</a> : author.name}</h2>
            {others.length > 0 && <p>With stops by {others.join(", ")}.</p>}
            <p>{sentence(map.made_with)} The map belongs to its author{licence && <>, who shares it under <a href={licence.url} {...out}>{licence.name}</a></>}{map.borrowed.length > 0 && ", except what others made, listed here with its own licence"}.</p>
            <p>{map.invented ? <>What the map invents: {sentence(map.invented)}</> : <>The words come from the work. How its places look, and where they stand, is {author.name}’s own reading of it.</>}</p>
            {map.original && <p><a className="rm-link" href={map.original} {...out}>See the original files</a></p>}
          </section>
          <section>
            <h2 className="is-small">Where the words come from</h2>
            <ul>{map.texts.map((t) => <li key={t.id}><a href={t.url} {...out}>{t.title}</a><Under licence={t.licence} /></li>)}</ul>
            {map.borrowed.length > 0 && <>
              <h2 className="is-small">Drawn by others</h2>
              <ul>{map.borrowed.map((b) => <li key={b.url + b.title}><a href={b.url} {...out}>{b.title}</a>, {b.creator}, {b.date}<Under licence={b.licence} /></li>)}</ul>
            </>}
          </section>
          <div className="rm-ask">
            <p>Is there a world you would draw?</p>
            <Link href="/worlds">See the imaginary worlds</Link>
            <Link className="rm-go" href="/contribute?mode=propose&kind=world">Ask to draw a world</Link>
          </div>
        </footer>
      </div>
    </main>
  );
}
