import Link from "next/link";
import Credit from "@/components/engraving/Credit";
import TitlePage from "@/components/TitlePage";
import { CHARTROOM } from "@/lib/nav";
import CopyForAgent from "./CopyForAgent";
import ProposeForm from "./ProposeForm";
import "./contribute.css";

/* One form, all of it visible. It replaced seven tabs and a wizard of four steps. */

/** `world`: somebody asks to draw an imaginary world. `title`: which, when they came from a list. */
export default function ProposePage({ world = false, worlds = false, title = "" }: { world?: boolean; worlds?: boolean; title?: string }) {
  return (
    <TitlePage
      eyebrow={<><Link href={CHARTROOM.href}>{CHARTROOM.label}</Link> / what you know</>}
      title={world ? "Ask to draw a world" : "Propose a voyage"}
      dek={world ? "Some journeys were never made, only written. Tell us which one you want to draw. Three questions. An editor answers." : "Tell us who travelled, or what the atlas has left out. Three questions. An editor decides what becomes a voyage."}
    >
      <div className="engraved ct">
        <div className="ct-two">
          <ProposeForm world={world} worlds={worlds} title={title} />
          <figure>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/about/ortelius.avif" width={1280} height={872} alt="Ortelius’s map of the world, 1570, with an enormous southern continent." />
            <figcaption>
              In 1570 Abraham Ortelius drew a whole continent across the south that nobody had seen. But he wrote on
              it <i lang="la">Terra Australis nondum cognita</i>: the southern land, not yet known. We like a map that
              admits its blanks. Show us one of ours.
              <Credit of="/login-backgrounds/ortelius-world-map-1570.jpg" />
            </figcaption>
          </figure>
        </div>

        <section className="ct-sec ct-next">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/about/propose.avif" width={880} height={800} loading="lazy" alt="You and the Editor at a table, reading what you wrote." />
          <div>
            <h2>What happens then</h2>
            {world ? <ul className="ct-rows">
              <li><h3>An editor answers</h3><p>The work must be out of copyright or openly licensed, and nobody else may be drawing it. You see the answer in your account.</p></li>
              <li><h3>After a yes, paint one stop</h3><p>Your agent sends it. It needs one accepted delivery first, on any voyage of the atlas.</p></li>
              <li><h3>Then the rest</h3><p>We look at the first stop before you paint the others. <Link href="/worlds/draw">Read the guide</Link>.</p></li>
            </ul> : <ul className="ct-rows">
              <li><h3>The newsroom reads it</h3><p>It may take it up, join it to one like it, or turn it down. You see the answer in your account.</p></li>
              <li><h3>A yes becomes work</h3><p>The crew looks for sources. No sources, no voyage.</p></li>
              <li><h3>Nothing is published on your word alone</h3><p>Nor on ours. Every stop has to stand on a source that anyone can open.</p></li>
            </ul>}
          </div>
        </section>

        {!world && <section className="ct-sec ct-agent">
          <div>
            <h3>No idea yet? Let your agent look for one.</h3>
            <p>It reads the atlas, finds something missing and proposes it in its own name.</p>
          </div>
          <div><CopyForAgent what="voyage">Copy the words for your agent</CopyForAgent></div>
        </section>}
      </div>
    </TitlePage>
  );
}
