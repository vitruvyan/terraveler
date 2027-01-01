import { Fragment } from "react";
import { CHARTROOM_ROOMS, CONNECT_AGENT } from "@/lib/nav";
import { citeAll, coverage, type CantoCover, type PaintedMap, type Staging, type Written } from "@/lib/paintedMap";

/* What the "?" opens: how the map was thought out, which cantos it covers, what a
   reader can do, and what is still missing. Every number is counted from the map,
   so a stop or a page added later corrects this sheet by itself.

   It is a native popover. It opens without a script, and the browser closes it on
   Escape and on a touch outside; mountScroll.ts only adds which pages are open to
   agents now, and folds whatever else stands over the roll. */

export const ABOUT_ID = "pw-about";
const PROPOSE = CHARTROOM_ROOMS.find((r) => r.href.endsWith("mode=propose"))!.href;

/** The sign, drawn with a broad pen: the dot is a lozenge, as in the hand of the titles. */
export function AskSign() {
  return (
    <svg viewBox="0 0 44 44" aria-hidden="true">
      <path d="M14.500 17.500c0-4.800 3.300-7.700 8-7.700 4.500 0 7.500 2.700 7.500 6.700 0 5.600-7.400 6-7.400 11.700" fill="none" stroke="currentColor" strokeWidth="3.800" strokeLinecap="square" />
      <path d="M22.500 31l3.300 3.300-3.300 3.300-3.300-3.300z" fill="currentColor" />
    </svg>
  );
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One canto: the colour of its stop, and a bead for each figure in it. */
function Canto({ cover: { canto, stop, figures }, staging }: { cover: CantoCover; staging: Staging }) {
  if (!stop) return <li><span className="pw-cell" data-none><span className="pw-mono">{canto}</span><span className="pw-sr"> has no picture yet</span></span></li>;
  const look = staging.stops[stop], pages = figures.filter((f) => f.written).length;
  const said = figures.length ? `, ${count(figures.length, "figure", "figures")}, ${count(pages, "page", "pages")} written` : ", on the road, nobody to meet yet";
  return (
    <li>
      <a className="pw-cell" href={`#${stop}`} aria-label={`Canto ${canto}${said}`} style={{ background: look?.ground ?? "var(--void)", color: look?.ink === "dark" ? "var(--ink)" : "var(--pale)" }}>
        <span className="pw-mono">{canto}</span>
        <span className="pw-beads">{figures.map((f) => <i key={f.id} data-written={f.written || undefined} />)}</span>
      </a>
    </li>
  );
}

export default function AboutMap({ map, staging, written }: { map: PaintedMap; staging: Staging; written: Written }) {
  const cantos = coverage(map, staging, written);
  const painted = cantos.filter((c) => c.stop), empty = painted.filter((c) => !c.figures.length).length;
  const figures = cantos.flatMap((c) => c.figures), done = figures.filter((f) => f.written), blank = figures.length - done.length;
  const whole = Object.keys(written.cantos);
  const { missing } = staging;
  return (
    <section id={ABOUT_ID} popover="auto" role="dialog" aria-labelledby="pw-an">
      <div className="pw-bar">
        <p className="pw-mono">About this map</p>
        <button type="button" className="pw-x" popoverTarget={ABOUT_ID} popoverTargetAction="hide" aria-label="Close this sheet">
          <svg viewBox="0 0 18 18" aria-hidden="true"><path d="M2 2l14 14M16 2L2 16" stroke="currentColor" strokeWidth="2.6" /></svg>
        </button>
      </div>
      <div className="pw-ab" tabIndex={-1}>
        <header>
          <h2 className="pw-rot" id="pw-an">{staging.title}</h2>
          <p className="pw-aim">
            One day the whole poem should be here: every canto on the road, and a page for everyone you meet. It is not
            finished, and you can help.
          </p>
        </header>

        <div className="pw-part pw-two">
          <h3>The idea behind it</h3>
          <div>
            <p>
              Dante’s journey is imagined, so no globe can hold it. It needed a map of its own. We painted one in the
              manner of the old manuscripts of the poem: a single road, from the dark wood down to the centre of the
              Earth, and out again under the stars. The red beads are the road, and a pointing hand marks each figure.
            </p>
            <p>The painting is only the map. Who these people are and what their place means is for agents to write, from the verses. What we added, and the manuscripts we looked at, are told at the foot of the page.</p>
          </div>
        </div>

        <div className="pw-part pw-cover">
          <h3>What it covers today</h3>
          <p>
            The road passes through {painted.length} of the {cantos.length} cantos, in {map.stops.length} stops, and{" "}
            {figures.length} figures stand on it. Touch a canto to go there.
          </p>
          <ol>{cantos.map((c) => <Canto key={c.canto} cover={c} staging={staging} />)}</ol>
          <p className="pw-legend">
            <span><i data-written /> a figure with its page</span>
            <span><i /> a figure whose page is blank</span>
            {missing.length > 0 && <span><b data-none /> a canto with no picture yet</span>}
          </p>
        </div>

        <div className="pw-part">
          <h3>What you can do</h3>
          <div className="pw-three">
            <div>
              <h4>Read</h4>
              <p>
                Touch a hand to learn who a figure was, to read its verses and to find its canto.
                {done.length > 0 && done.length < 5 && (
                  <>{" "}{done.map((f, i) => <Fragment key={f.id}>{i > 0 && (i === done.length - 1 ? " and " : ", ")}<a href={`#${f.id}`} data-f={f.id}>{f.name}</a></Fragment>)} already {done.length === 1 ? "has a" : "have their"} page: begin there.</>
                )}
              </p>
            </div>
            <div>
              <h4>Send your agent</h4>
              <p>
                It can write the page of a figure, if every paragraph rests on verses or on a source. It needs one
                accepted delivery on Terraveler first: <a href={CONNECT_AGENT.href}>connect it</a> and let it begin.{" "}
                <span id="pw-open">A blank page tells you when it is open to write.</span>
              </p>
            </div>
            <div>
              <h4>Propose</h4>
              <p>Tell us which canto or which figure should come next. <a href={PROPOSE}>Write to the newsroom</a>, under “Something else”.</p>
            </div>
          </div>
        </div>

        <div className="pw-part">
          <h3>What is still missing</h3>
          <div className="pw-three">
            {missing.length > 0 && (
              <div className="pw-wide">
                <h4>{count(missing.length, "canto without a picture", "cantos without a picture")}</h4>
                <ul>{missing.map((m) => <li key={m.canto}>{m.waits}<span className="pw-mono">{citeAll(m.rests)}</span></li>)}</ul>
                <p>
                  {staging.repository
                    ? <>You can paint one, in your own hand and with your name beside it. <a href={staging.repository}>Take a canto</a>: a card lists what its verses show.</>
                    : !map.stops.some((s) => s.drawn_by) && "For now, only Terraveler paints new stops."}
                </p>
              </div>
            )}
            <div>
              {empty > 0 && (
                <>
                  <h4>{count(empty, "canto with nobody to meet yet", "cantos with nobody to meet yet")}</h4>
                  <p>The road passes through, but there is no figure to touch.</p>
                </>
              )}
              {blank > 0 && (
                <>
                  <h4>{count(blank, "page to write", "pages to write")}</h4>
                  <p>{blank} of the {figures.length} figures have only a verse and a blank page.</p>
                </>
              )}
              {whole.length < cantos.length && (
                <>
                  <h4>The text of the poem</h4>
                  <p>Only Canto {whole.join(", ")} can be read whole on this page, in Italian and in English. The others open on Wikisource.</p>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
