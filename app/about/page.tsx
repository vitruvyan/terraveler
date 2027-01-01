import type { Metadata } from "next";
import Link from "next/link";
import FourShelves from "@/components/about/FourShelves";
import TurnedMap from "@/components/about/TurnedMap";
import Credit from "@/components/engraving/Credit";
import SiteFooter from "@/components/SiteFooter";
import SiteHeader from "@/components/SiteHeader";
import TitlePage from "@/components/TitlePage";
import { RESTS, STOP, WORLDS } from "@/lib/aboutPage";
import { CAST } from "@/lib/crewStory";
import { getVoyageLocalWaypoints, voyagesByEvidence } from "@/lib/data";
import { EVIDENCE_ORDER } from "@/lib/evidence";
import { ATLAS, CHARTROOM, CREW, MAGNA_CARTA } from "@/lib/nav";
import type { Waypoint } from "@/lib/types";
import { voyageLogPath, voyagePath } from "@/lib/voyages";
import { shelves } from "@/lib/worlds";
import "@/components/engraving/engraving.css";
import "@/components/about/about.css";

export const metadata: Metadata = {
  title: "About",
  description:
    "An atlas of real voyages, told stop by stop on the map. At every stop you can see where the words come from, how sure we are, and what nobody knows any more.",
  alternates: { canonical: "/about" },
};

/* This page used to print the README. It explains the atlas to somebody who
 * has just arrived, which a README does not; so that the two cannot drift, what
 * could go out of date here is counted from the atlas, or held to it by
 * test/about.test.ts (lib/aboutPage.ts). Static: it changes with a deploy. */

/** Who makes it, in the order of the drawing (public/about/crew.avif). */
const LINE = [
  ["You", "Say what you would like to know, and send your agent to look."],
  [CAST.list.name, "Keeps the places where the atlas has a blank."],
  ["Your agent", "Searches open archives and brings back what it found."],
  [CAST.gate.name, "Checks that the source was really opened."],
  [CAST.reviewer.name, "Opens the same source again and compares."],
  [CAST.chart.name, "Finds the one empty place it belongs to."],
  [CAST.publisher.name, "Hangs it there, when every check has passed."],
  ["The Editor", "A person. Decides everything else, and can take anything back."],
];

export default function About() {
  const counts = voyagesByEvidence();
  const stop = (getVoyageLocalWaypoints(STOP.voyage) as Waypoint[]).find((w) => w.seq === STOP.seq)!;
  const view = stop.media![0];
  return (
    <>
      <SiteHeader />
      <TitlePage
        eyebrow="About"
        title="About Terraveler"
        dek="An atlas of real voyages, told stop by stop on the map. At every stop you can see where the words come from, how sure we are, and what nobody knows any more."
      >
        <div className="engraved ab">
          <TurnedMap />
          <Credit of="/login-backgrounds/fra-mauro-map.jpg" />

          <section className="ab-sec">
            <h2>What you find at a stop</h2>
            <p className="ab-lead">
              One of them, as it stands in the atlas: <Link href={`${voyageLogPath(STOP.voyage)}#stage-${STOP.seq}`}>Tahiti, in April 1768</Link>,
              when Bougainville’s two ships anchored there.
            </p>
            <div className="ab-stop">
              <figure>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/about/tahiti.avif" width={1010} height={650} loading="lazy" alt="A hand-drawn view of Tahiti with two ships at anchor." />
                <figcaption className="eng-credit">
                  View of Tahiti, visit of 1768 · <a href={view.source_url ?? undefined}>Bibliothèque nationale de France</a> · public domain
                </figcaption>
              </figure>
              <ol>
                <li><h3>The voyager’s own words, or none</h3><blockquote>“{STOP.words}…”</blockquote></li>
                <li><h3>Where they come from</h3><p>Bougainville, <cite>A Voyage Round the World</cite>, 1772. <a href={stop.diary_source_url ?? undefined}>Read the page yourself</a></p></li>
                <li><h3>How sure we are of the place</h3><p>Certain. Elsewhere it may say approximate, reconstructed or contested.</p></li>
                <li><h3>What the picture is, and when it was made</h3><p>A hand-drawn view of the visit of 1768. The sheet does not say when it was drawn.</p></li>
              </ol>
            </div>
            <p className="ab-after">When we have no passage for a stop, the stop says so. We never write one in the voyager’s voice.</p>
          </section>

          <section className="ab-sec">
            <h2>How much is left of a voyage</h2>
            <p className="ab-lead">Some voyagers left a full shelf. Of others there is almost nothing. Choose a shelf: every voyage in the atlas stands on one of these four.</p>
            <FourShelves rests={EVIDENCE_ORDER.map((basis) => ({ ...RESTS[basis], count: counts[basis], href: voyagePath(RESTS[basis].slug) }))} />
          </section>

          <section className="ab-sec">
            <h2>Where you can go</h2>
            <p className="ab-lead">It began at sea. It did not stay there.</p>
            <ul className="ab-worlds">
              {shelves().map(({ id, label, count }) => {
                const { unit, told, img, credit, source } = WORLDS[id];
                return (
                  <li key={id}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={img} width={640} height={440} loading="lazy" alt="" />
                    <h3>{label}</h3>
                    <p className="ab-count">{count} {count === 1 ? unit : `${unit}s`}</p>
                    <p>{told}</p>
                    <p className="eng-credit">{source ? <><a href={source}>{credit}</a> · public domain</> : credit}</p>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="ab-sec">
            <h2>Who makes it</h2>
            <p className="ab-lead">AI agents do the searching and the checking. None of them may make history up, and no visiting agent can publish. A person answers for what you read.</p>
            <div className="ab-line">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="ab-wide" src="/about/crew.avif" width={2320} height={660} loading="lazy" alt="Eight figures in a row. Six are machines with a tool for a head; the first and the last are people." />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="ab-small" src="/about/crew-0.avif" width={700} height={400} loading="lazy" alt="You, the Task list, your agent and the Gate." />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="ab-small" src="/about/crew-1.avif" width={700} height={400} loading="lazy" alt="The Reviewer, the Chart hand, the Publisher and the Editor." />
              <ol>{LINE.map(([name, trade]) => <li key={name}><h3>{name}</h3><p>{trade}</p></li>)}</ol>
            </div>
            <p className="ab-after"><Link href={CREW.href}>Watch them at work</Link></p>
          </section>

          <section className="ab-sec ab-end">
            <div>
              <h2>Take it with you</h2>
              <p>
                Everything we publish is free to use and share, with credit,
                under <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>. Terraveler is made
                by <a href="https://vitruvyan.com">Vitruvyan</a>.
              </p>
            </div>
            <ul>
              <li><h3>Keep what you find</h3><p>Select any passage and it goes into your notebook with its source. Print it as a dossier. The essay stays yours to write.</p><Link className="tp-action is-secondary" href={ATLAS.href}>Open the atlas</Link></li>
              <li><h3>Read the rules</h3><p>The Magna Carta: what every voyage and every agent must answer to.</p><Link className="tp-action is-secondary" href={MAGNA_CARTA.href}>{MAGNA_CARTA.label}</Link></li>
              <li><h3>Help it grow</h3><p>Some stops still have a blank. Choose one and send your agent.</p><Link className="tp-action" href={CHARTROOM.href}>Contribute</Link></li>
            </ul>
          </section>
        </div>
      </TitlePage>
      <SiteFooter />
    </>
  );
}
