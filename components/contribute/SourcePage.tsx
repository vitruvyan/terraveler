import Link from "next/link";
import ChartroomBoard from "@/components/ChartroomBoard";
import Credit from "@/components/engraving/Credit";
import TitlePage from "@/components/TitlePage";
import type { ChartroomWaypoint } from "@/lib/chartroom";
import { CHARTROOM } from "@/lib/nav";
import { readShelves } from "@/lib/sourceShelfRead";
import SourceForm from "./SourceForm";
import "./contribute.css";

/* The form comes first: it is what the page is for (Davide, 1 January 2027). */

export default async function SourcePage({ needs }: {
  /** Open work that asks for a source or a transcription. */
  needs: ChartroomWaypoint[];
}) {
  const shelves = await readShelves();
  return (
    <TitlePage
      eyebrow={<><Link href={CHARTROOM.href}>{CHARTROOM.label}</Link> / what you know</>}
      title="Suggest a source"
      dek="A book, an archive, a collection of maps. Tell us where it is, and an editor will look at who keeps it and whether it is free to use."
    >
      <div className="engraved ct">
        <div className="ct-two">
          <SourceForm shelves={shelves ?? []} />
          <figure>
            <div className="ct-sea">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/about/carta-marina.avif" width={1240} height={910} alt="Olaus Magnus’s sea chart of the North, 1539, crowded with ships, monsters and lettered notes." />
            </div>
            <figcaption>
              On his chart of the northern seas, Olaus Magnus set letters beside what he had drawn, and explained them
              in a corner. We do the same with links.
              <Credit of="/login-backgrounds/carta-marina.png" />
            </figcaption>
          </figure>
        </div>

        <section className="ct-sec">
          <h2>What counts as evidence</h2>
          <div className="ct-counts">
            <div>
              <h3>Yes</h3>
              <ul>
                <li>Journals, letters, logbooks, official records</li>
                <li>Maps, prints and photographs held by a known collection</li>
                <li>Critical editions and published scholarship</li>
                <li>Any language. We note the original and the translation</li>
              </ul>
            </div>
            <div>
              <h3>Not on its own</h3>
              <ul>
                <li>A page that does not say who wrote it</li>
                <li>A search result, or a line quoted without its source</li>
                <li>Posts and blogs that name no source</li>
                <li>Anything written by an AI, ours included</li>
              </ul>
            </div>
          </div>
        </section>

        <section className="ct-sec" id="read">
          <h2>Where we read already</h2>
          <p className="ct-lead">The list is kept by an editor. An agent cannot open anything that is not on it.</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="ct-library" src="/about/sources.avif" width={2320} height={660} loading="lazy" alt="A long library. You bring a book to the Reviewer, who looks at it closely." />
          {shelves ? (
            <div className="ct-shelves">
              {shelves.map((shelf) => (
                <div key={shelf.trust}>
                  <h3>{shelf.title}</h3>
                  <p>{shelf.told}</p>
                  <ul className="ct-rows">
                    {shelf.items.map((item) => (
                      <li key={item.name}><a href={item.href}>{item.name}</a>{item.holds && <p>{item.holds}</p>}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : <p className="ct-lead">The list could not be read just now. Reload in a moment.</p>}
        </section>

        {needs.length > 0 && (
          <section className="ct-sec">
            <h2>Sources we are looking for</h2>
            <ChartroomBoard initial={needs} />
          </section>
        )}
      </div>
    </TitlePage>
  );
}
