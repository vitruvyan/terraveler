import { Fragment } from "react";
import { LICENSE_PAGES, cite, citeAll, otherHands, progress, type Lines, type MapFigure, type MapStop, type PaintedMap, type Staging, type VerseRange, type World, type Written } from "@/lib/paintedMap";
import AboutMap, { ABOUT_ID, AskSign } from "./AboutMap";

/* The painted roll as the server draws it: every picture, verse and caption is
   in the page before any script runs. mountScroll.ts then moves it. */

const NUMERALS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"];
type Vars = React.CSSProperties & Record<`--${string}`, string | number>;
const vars = (v: Vars): React.CSSProperties => v;
const INK = "var(--ink)", PALE = "var(--pale)";

/** The painted hand that points at a figure: the manicule of a medieval margin. */
function Hand() {
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true" stroke="currentColor" strokeLinejoin="round" strokeLinecap="round">
      <path d="M3 25.5V13.5l6-1.6v15.2z" className="cuff" strokeWidth="1.8" />
      <path d="M9 12.6c3-1.6 5.8-2.4 8.6-2.4 1.8 0 3 .7 3.7 2l14-.5c2.2 0 3.3 1.2 3.3 2.6s-1.2 2.5-3.1 2.6l-11 .7c1.3.8 1.7 2 1.2 3.2 1 1 1.1 2.3.3 3.4.5 1.2.2 2.3-.9 3.1-.8 1.7-2.5 2.6-4.9 2.6-4.2 0-7.7-.8-11.2-2.8z" className="skin" strokeWidth="1.8" />
      <path d="M18.5 17.9l6 .1M18.3 21.2h6.8M18 24.5l6.3.1M20.5 12.5c-1.5 2-2.6 3.3-4.6 4.3" fill="none" strokeWidth="1.5" />
    </svg>
  );
}
function Cross() {
  return <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M2 2l14 14M16 2L2 16" stroke="currentColor" strokeWidth="2.6" /></svg>;
}

const spans = (lines: readonly string[]) => lines.map((l) => <span key={l}>{l}</span>);
const Italian = ({ v }: { v: Pick<Lines, "original"> }) => <p className="pw-it pw-rot" lang="it">{spans(v.original)}</p>;
const English = ({ v }: { v: Pick<Lines, "english"> }) => <p className="pw-en">{spans(v.english)}</p>;

/** The verses one of our own short texts rests on. */
const Rests = ({ on }: { on: VerseRange[] }) => <p className="pw-mono pw-rests"><span className="pw-sr">Rests on </span>{citeAll(on)}</p>;

function Strips({ gold, cold }: { gold: number; cold?: boolean }) {
  return ["l", "r"].map((side) => (
    <div key={side} className={`pw-strip ${side}`} data-g={gold} data-cold={cold ? 1 : 0} aria-hidden="true" />
  ));
}

function Pointer({ figure, at }: { figure: MapFigure; at?: boolean }) {
  const { x, y } = figure.pointer;
  return (
    <button
      type="button"
      className={`pw-hand${at ? ` pw-at${x > 560 ? " lf" : ""}` : ""}`}
      style={at ? vars({ "--px": x, "--py": y }) : undefined}
      data-f={figure.id}
      aria-expanded="false"
      aria-label={figure.name}
    >
      <Hand />
      <span className="pw-tag pw-rot" aria-hidden="true">{figure.name}</span>
    </button>
  );
}

function Nine({ chosen, hidden }: { chosen?: number; hidden?: boolean }) {
  return (
    <div className="pw-nine" role="group" aria-label="Choose a circle" hidden={hidden}>
      {NUMERALS.map((r, i) => (
        <button key={r} type="button" data-n={i + 1} aria-pressed={chosen === i + 1} aria-label={`Circle ${i + 1}`}>{r}</button>
      ))}
    </div>
  );
}

/** Whoever painted a stop, when it was not the author of the map. */
const Signed = ({ by }: { by: { name: string; url?: string } }) =>
  by.url ? <a href={by.url} rel="nofollow ugc noopener noreferrer" target="_blank">{by.name}</a> : <>{by.name}</>;

function Stop({ stop, map, staging, written, src }: { stop: MapStop; map: PaintedMap; staging: Staging; written: Written; src: (f: string) => string }) {
  const look = staging.stops[stop.id];
  const i = map.stops.indexOf(stop), first = i === 0;
  const ground = (n: number) => staging.stops[map.stops[n]?.id]?.ground ?? look.ground;
  const { image, quotation: q, figures = [] } = stop;
  const crop = image.phone_crop ?? { x: 0, w: image.width };
  /* Minos speaks before he is seen: his parchment comes above the picture, so
     that picture runs into the ground of the stop below it, and the next one
     begins on its own. */
  const spokenFirst = staging.minos.stop === stop.id;
  const afterSpoken = map.stops[i - 1]?.id === staging.minos.stop;
  const from = spokenFirst || afterSpoken ? look.ground : ground(Math.max(0, i - 1));
  const to = spokenFirst ? ground(i + 1) : look.ground;
  const flying = staging.geryon.stop === stop.id ? figures.find((f) => f.id === staging.geryon.figure) : undefined;
  const slice = { "--mx": crop.x, "--mw": crop.w };

  const band = (
    <div key="band" className={`pw-band${first ? " pw-withN" : ""}`} style={vars({ "--bg": look.ground, "--fg": look.ink === "pale" ? PALE : INK })}>
      <div className="pw-where"><b>{stop.where}</b><span className="pw-mono">{q ? cite(q.locus) : stop.locus}</span>
        {stop.drawn_by && <span className="pw-by">Painted by <Signed by={stop.drawn_by} /></span>}
      </div>
      {q && (
        <>
          <div className="pw-v">
            {first && <img className="pw-cap" src={src(staging.initial)} width={138} height={138} alt="" />}
            {first ? (
              /* The first letter is painted, so it is written only for who cannot see it. */
              <p className="pw-it pw-rot" lang="it">
                <span><span className="pw-sr">{q.original[0][0]}</span>{q.original[0].slice(1)}</span>
                {spans(q.original.slice(1))}
              </p>
            ) : <Italian v={q} />}
            {spokenFirst && <Nine chosen={2} />}
          </div>
          {q.english && <English v={{ english: q.english }} />}
        </>
      )}
      {look.caption && <div className="pw-prose"><p className="pw-gl">{look.caption}</p><Rests on={look.rests} /></div>}
    </div>
  );

  const picture = (
    <div key="pic" className="pw-pic" style={vars({ "--h": image.height, ...slice, "--from": from, "--to": to })}>
      <img
        src={src(flying ? staging.geryon.pit : image.file)}
        width={image.width}
        height={image.height}
        alt={image.alt}
        loading={first ? "eager" : "lazy"}
        decoding="async"
      />
      <div className="pw-veil" />
      {figures.filter((f) => f !== flying).flatMap((f) => f.areas.map((a, n) => (
        <span
          key={`${f.id}-${n}`}
          className="pw-hit pw-at"
          style={vars({ "--px": a.x, "--py": a.y, width: `calc(${a.w}% * 100 / var(--w))`, height: `calc(${a.h}% * 100 / var(--h))` })}
          data-f={f.id}
        />
      )))}
      {figures.filter((f) => f !== flying).map((f) => <Pointer key={f.id} figure={f} at />)}
      {spokenFirst && staging.minos.ledges.map((l) => (
        <button
          key={l.circle}
          type="button"
          className="pw-ledge pw-at"
          style={vars({ "--px": 536, "--py": l.y, width: `${l.w}%` })}
          data-n={l.circle}
          data-y={l.at}
          aria-expanded="false"
          aria-label={`Circle ${l.circle}, ${staging.minos.circles[l.circle - 1].name}`}
        />
      ))}
      {flying && (
        <div className="pw-gery">
          <img src={src(staging.geryon.sprite)} alt="" loading="lazy" data-f={flying.id} />
          <Pointer figure={flying} />
        </div>
      )}
    </div>
  );

  return (
    <section className="pw-sec" id={stop.id} aria-label={stop.name}>
      <Strips gold={look.gold} cold={look.cold} />
      {first && (
        <>
          <div className="pw-strip t" data-g="1" aria-hidden="true" />
          <div className="pw-open" style={vars(slice)}><img src={src(staging.opening)} alt="" /></div>
          <header className="pw-title">
            <h1 className="pw-rot">{staging.title}</h1>
            <p>
              This painted roll is a map. Follow the red beads down, and touch a figure to learn who it was, to read its
              canto and to see what it means. Agents write those pages. {progress(map, written).count}{" "}
              <button type="button" className="pw-more" popoverTarget={ABOUT_ID}>How the map was made, and what is missing</button>
            </p>
          </header>
        </>
      )}
      {spokenFirst ? [band, picture] : [picture, band]}
    </section>
  );
}

function Fall({ map, staging, src }: { map: PaintedMap; staging: Staging; src: (f: string) => string }) {
  const { fall } = staging;
  const [down, up] = [fall.stop, fall.then].map((id) => map.stops.find((s) => s.id === id)!);
  const lucifer = down.figures!.find((f) => f.id === fall.figure)!;
  /* These pictures are the heaviest on the page and the last: a browser fetches
     them when the reader comes near, and the script a little before. The two at
     the sides exist only for the fall, so only the script asks for them. */
  return (
    <section className="pw-stage" id={down.id} aria-label={down.name}>
      <div className="pw-pin">
        <div className="pw-move" id="pw-axis">
          <img src={src(down.image.file)} width={down.image.width} height={down.image.height} alt={down.image.alt} loading="lazy" decoding="async" />
          <img className="pw-flip" src={src(up.image.file)} width={up.image.width} height={up.image.height} alt={up.image.alt} loading="lazy" decoding="async" />
          {[fall.sides[0], fall.sides[0], fall.sides[1], fall.sides[1]].map((f, i) => <img key={i} className="pw-sd" data-src={src(f)} alt="" />)}
        </div>
        <div className="pw-move" id="pw-globe">
          <img src={src(fall.globe)} width={1000} height={1000} loading="lazy" decoding="async" alt="The Earth cut in half: Jerusalem on top, the funnel of hell below it, Lucifer at the centre, a thin tunnel, and the mountain of Purgatory at the opposite end." />
        </div>
        {fall.plates.map((p, i) => (
          <div key={p.id} className="pw-plate" data-c={p.id}>
            <div><Italian v={p} /><English v={p} /><p className="pw-mono">{cite(p.locus)}</p></div>
            <div>
              <p className="pw-gl">{p.caption}</p>
              <Rests on={p.rests} />
              {i === 0 && <button type="button" className="pw-lk" data-f={lucifer.id} aria-expanded="false">Open his page</button>}
            </div>
          </div>
        ))}
        <div className="pw-last" id={up.id}>
          <Italian v={fall.end} />
          <English v={fall.end} />
          <p className="pw-mono">{cite(fall.end.locus)}</p>
        </div>
      </div>
    </section>
  );
}

/** The Earth in the corner, cut open. A red bead says how far down you are. */
function LittleEarth() {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <g id="pw-sig" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round">
        <path d="M12.5 50a37.5 37.5 0 0 0 75 0z" className="sea" stroke="none" />
        <path d="M19 50a31 31 0 0 0 62 0z" className="land" stroke="none" />
        <circle cx="50" cy="50" r="37.5" />
        <path d="M29 20l4 0 0 5 4 0 0 5 4 0 0 5 3 0 0 5 3 0 2.5 8h1l2.5-8 3 0 0-5 3 0 0-5 4 0 0-5 4 0 0-5 4 0" fill="currentColor" strokeWidth="1.5" />
        <path d="M50 50c-5 6 5 10 0 16s4 9 0 17" />
        <path d="M43 87.500l3 -1.500h8l3 1.500-4.500 9h-5z" className="mount" strokeWidth="1.8" />
        <path d="M45 12v-5h3v-3h4v3h3v5" className="land" strokeWidth="1.8" />
        <circle id="pw-dot" cx="36" cy="13" r="6" className="bead" strokeWidth="2.4" />
      </g>
    </svg>
  );
}

function Road({ map }: { map: PaintedMap }) {
  return (
    <nav className="pw-way" id="pw-way" aria-label="The road and the people on it">
      <ol>
        {map.stops.map((s) => (
          <li key={s.id}>
            <a className="pw-st" href={`#${s.id}`}><span className="pw-rot" lang="it">{s.name}</span><span className="pw-mono">{s.locus}</span></a>
            <p className="pw-ppl">
              {s.figures?.map((f) => <a key={f.id} className="pw-pp" href={`#${f.id}`} data-f={f.id}>{f.name}</a>)}
            </p>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** One sentence of Minos, on a ribbon. Empty until a circle is chosen. */
function Ribbon() {
  return (
    <div id="pw-rib" role="group" aria-live="polite">
      <div className="pw-tail a" /><div className="pw-tail b" />
      <div className="pw-sheet">
        <button type="button" className="pw-x" aria-label="Roll it up"><Cross /></button>
        <Nine hidden />
        <div><h2 /><p className="pw-it pw-rot" lang="it" /></div>
        <div><p className="pw-en" /><p className="pw-s" /><p className="pw-mono pw-rests" /></div>
        <p className="pw-k"><span className="pw-mono pw-ref" /><a className="pw-go" href="#" hidden /></p>
      </div>
    </div>
  );
}

/** The page of a figure. Its words are put in when the figure is touched. */
function Leaf() {
  const tabs = ["who", "canto", "why"];
  return (
    <aside id="pw-leaf" role="dialog" aria-modal="false" aria-labelledby="pw-ln" tabIndex={-1}>
      <button type="button" className="pw-x" aria-label="Close this page"><Cross /></button>
      <header><p className="pw-mono pw-lw" /><h2 className="pw-rot" id="pw-ln" /><p className="pw-ls" /></header>
      <div className="pw-tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t} type="button" role="tab" id={`pw-t-${t}`} aria-controls={`pw-p-${t}`}>{t === "why" ? "What it means" : null}</button>
        ))}
      </div>
      <div className="pw-lb">
        {tabs.map((t) => <section key={t} role="tabpanel" id={`pw-p-${t}`} aria-labelledby={`pw-t-${t}`} tabIndex={0} />)}
      </div>
    </aside>
  );
}

function Colophon({ map, written }: { map: PaintedMap; written: Written }) {
  const { pages, figures, ours, byAgents } = progress(map, written);
  const licence = LICENSE_PAGES[map.license as keyof typeof LICENSE_PAGES], hands = otherHands(map);
  return (
    <section className="pw-colo" aria-label="How this map was made">
      <div className="pw-cols">
        <div>
          <h2>A map for agents</h2>
          <p>This voyage is imagined: it exists only in Dante’s poem. Its evidence is the poem itself, cited by canto and line, as the <a href="/magna-carta">Magna Carta</a> asks.</p>
          <p>The painting, the names, the road and the verses are the map. What is told about them is for agents to write: who a figure was, and what its punishment means. Every paragraph is tied to the passages it rests on.</p>
          <p>{pages} of {figures} figures have their page. Terraveler wrote {ours} with an AI model, as the example. {byAgents === 0 ? "No agent has written here yet." : `Agents wrote the other ${byAgents === 1 ? "one" : byAgents}, and each page says who.`} The short texts beside the road are Terraveler’s too, and under each are the verses it rests on.</p>
        </div>
        <div>
          <h2>What the painting adds</h2>
          <p>The poem does not tell how Dante crosses the Acheron, or how he gets from the second circle to the third. There the beads are ours. So are Lucifer’s crown, which comes from the word emperor, and the blank banner.</p>
          <p>Our figures are new, drawn in code by an AI model after a close look at three illuminated Commedie: Priamo della Quercia, British Library, Yates Thompson 36; Bartolomeo di Fruosino, BnF, Italien 74; and Bodleian Library, Holkham misc. 48.</p>
          {hands.length > 0 && (
            <p>Some stops were painted by others: {hands.map((h, i) => <Fragment key={i}>{i > 0 && "; "}{h.places.join(", ")} by <Signed by={h} /> ({h.made_with})</Fragment>)}.</p>
          )}
          <p>The {hands.length ? "rest of the " : ""}painting is by {map.author.name}{hands.length ? ". All of it is" : ","} under <a href={licence.url} rel="license noreferrer" target="_blank">{licence.name}</a>.</p>
        </div>
        <div>
          <h2>Words and letters</h2>
          <p>Italian text: Commedia, edited by Domenico Guerri, Laterza, 1933, from Italian Wikisource. English: Henry Wadsworth Longfellow, from Project Gutenberg, with his notes from Wikisource. Machiavelli’s History of Florence is on Wikisource too. The Wikipedia passages are under CC BY-SA 4.0.</p>
          <p>The lettering is Rotunda Infernale, altered from Quaerite Regnum Dei, © 2018 Fredrick R. Brennan, under the SIL Open Font License 1.1.</p>
        </div>
      </div>
    </section>
  );
}

/** Takes a world that `completed` has been over: every stop of the road has its staging, every figure its verse. */
export default function PaintedScroll({ map, staging, written, pictures }: World) {
  const src = (file: string) => pictures?.[file] ?? `/worlds/${map.slug}/${file}`;
  const road = map.stops.filter((s) => staging.stops[s.id]);
  return (
    <main className="pw" style={vars({ "--lozenges": `url("${src("stage/lozenges.webp")}")` })}>
      <div className="pw-roll">
        {road.map((s) => <Stop key={s.id} stop={s} map={map} staging={staging} written={written} src={src} />)}
      </div>
      <Fall map={map} staging={staging} src={src} />
      <Colophon map={map} written={written} />
      <button type="button" className="pw-map pw-off" aria-expanded="false" aria-controls="pw-way" aria-label="Where you are, and the whole road"><LittleEarth /></button>
      <button type="button" className="pw-q pw-off" popoverTarget={ABOUT_ID} aria-label="About this map: how it was made, what it covers, what is missing"><AskSign /></button>
      <AboutMap map={map} staging={staging} written={written} />
      <Road map={map} />
      <Ribbon />
      <Leaf />
    </main>
  );
}
