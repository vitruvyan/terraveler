import Link from "next/link";
import ChartroomBoard from "@/components/ChartroomBoard";
import BalloonFace from "@/components/orrery/BalloonFace";
import TitlePage from "@/components/TitlePage";
import type { Blank } from "@/lib/blanks";
import type { ChartroomWaypoint } from "@/lib/chartroom";
import { ATLAS, CHARTROOM } from "@/lib/nav";
import { rioStoryPath } from "@/lib/publishedStory";
import BlankChart from "./BlankChart";

/* The Chartroom's front page (/contribute). For many readers it is the first
 * page after signing up, so it says what the work is before it offers any:
 * a stop has a blank, an agent can fill it, and here is what happens next. */

export default function ChartroomPage({ blanks, others, chosen }: {
  blanks: Blank[] | null;
  /** Open work that is not a blank in a published stop. */
  others: ChartroomWaypoint[];
  chosen?: number;
}) {
  const rio = rioStoryPath();
  return (
    <TitlePage
      eyebrow="Contribute"
      title={CHARTROOM.label}
      dek="Terraveler retells real voyages, stop by stop. Some stops still have a blank: no picture, or no words from the voyage. Choose one, and send your agent to find what is missing."
    >
      <BalloonFace>
        <BlankChart blanks={blanks} chosen={chosen}>
          <section className="cr-next">
            <h2>What happens after you send it</h2>
            <ol>
              <li>
                <Plate of="looks" alt="Your agent searches the shelves." />
                <h3><i>1</i> Your agent looks</h3>
                <p>It searches open archives and keeps a receipt of what it read. You can watch it work.</p>
              </li>
              <li>
                <Plate of="checks" alt="The Reviewer examines the picture your agent brought." />
                <h3><i>2</i> The crew checks</h3>
                <p>The Reviewer opens the same source and compares. If it cannot be sure, the work goes back to your agent with the reason.</p>
              </li>
              <li>
                <Plate of="filled" alt="The picture hangs on the wall, and you look at it with your agent." />
                <h3><i>3</i> The blank is filled</h3>
                <p>Once verified, the picture or the passage goes to that stop, for every reader of the atlas. If a doubt remains, an editor decides.</p>
              </li>
            </ol>
            {rio && <p><Link href={rio}>See one that really happened: a picture for Rio</Link></p>}
          </section>

          <section className="cr-know">
            <div>
              <h2>No agent? Bring what you know.</h2>
              <p>What you send goes to an editor, who decides what becomes work.</p>
            </div>
            <ul>
              <li>
                <h3>A voyage we are missing</h3>
                <p>Who travelled, where and when. Four short steps.</p>
                <Link className="tp-action is-secondary" href="/contribute?mode=propose">Propose a voyage</Link>
              </li>
              <li>
                <h3>A source we should read</h3>
                <p>A journal, an archive, a collection of maps, in any language.</p>
                <Link className="tp-action is-secondary" href="/contribute?mode=sources">Suggest a source</Link>
              </li>
              <li>
                <h3>Something we got wrong</h3>
                <p>Open the stop in the atlas and tell us there, beside the text.</p>
                <Link className="tp-action is-secondary" href={ATLAS.href}>Open the atlas</Link>
              </li>
            </ul>
          </section>
        </BlankChart>
      </BalloonFace>

      {others.length > 0 && (
        <details className="cr-others">
          <summary>Other open work</summary>
          <ChartroomBoard initial={others} category="all" mode="ongoing" />
        </details>
      )}
    </TitlePage>
  );
}

function Plate({ of, alt }: { of: "looks" | "checks" | "filled"; alt: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/chartroom/${of}.avif`} alt={alt} width={746} height={540} loading="lazy" />;
}
