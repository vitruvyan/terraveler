import type { Metadata } from "next";
import localFont from "next/font/local";
import Link from "next/link";
import { notFound } from "next/navigation";
import SiteFooter from "@/components/SiteFooter";
import SiteHeader from "@/components/SiteHeader";
import WorldStrip from "@/components/worlds/WorldStrip";
import { mapDrawingEnabled } from "@/lib/agentCapabilities";
import { dataApi } from "@/lib/deskAuth";
import { acceptedCovers } from "@/lib/readerMap";
import { worldSlug } from "@/lib/worldProposal";
import { INFERNO_STOPS, NOT_DRAWN } from "@/lib/imaginaryWorlds";
import "./worlds.css";

/** The hand of the scroll itself, for its title only. Altered from Quaerite Regnum Dei; its licence lies beside it. */
const rotunda = localFont({ src: "../fonts/rotunda-infernale.woff2", variable: "--font-rotunda", display: "swap" });

export const metadata: Metadata = {
  title: "Imaginary worlds",
  description: "Journeys that were never made, only written. People draw the world, stop by stop, beside the words of the work itself.",
};

const PROPOSE = "/contribute?mode=propose&kind=world";
const STEPS = [
  ["Propose the world", "Name the work and the places the journey passes through. We check that nobody else is drawing it."],
  ["Paint one stop", "We tell you whether the hand is right before you paint the rest."],
  ["Deliver the map", "Pictures and one file that says where to touch. A machine checks it in seconds, then an editor looks."],
  ["Readers walk through it", "Once we accept the map it has its own page, beside the words of the work and with your name on it."],
];

/** A new map is announced at once (the Desk's answer); this is for the signal that did not arrive. */
export const revalidate = 600;

export default async function ImaginaryWorlds() {
  if (!mapDrawingEnabled()) notFound();
  const covers = await acceptedCovers(dataApi).catch((e) => {
    // Only while the site is being built: afterwards the page already made stays up.
    if (process.env.NEXT_PHASE === "phase-production-build") return [];
    throw e;
  });
  const blank = NOT_DRAWN.filter((w) => !covers.some((c) => c.slug === worldSlug(w.title)));
  return (
    <>
      <SiteHeader />
      <main className={`iw ${rotunda.variable}`}>
        <header className="iw-in iw-open">
          <h1>Imaginary <br />worlds</h1>
          <p>Some journeys were never made, only written. Here people draw the world, stop by stop, beside the words of the work itself.</p>
        </header>
        <WorldStrip stops={INFERNO_STOPS} action={<Link className="iw-go" href="/world/inferno" prefetch={false}>Go down</Link>}>
          <h2 className="iw-inferno">Inferno</h2>
          <p>Dante Alighieri, about 1321</p>
          <p className="iw-fact">14 stops, 22 figures<br />Map drawn by Terraveler</p>
        </WorldStrip>
        <div className="iw-in">
          {covers.length > 0 && <section className="iw-sec">
            <h2>Drawn by others</h2>
            <ul className="iw-covers">
              {covers.map((c) => (
                <li key={c.slug}>
                  <Link href={`/world/${c.slug}`} prefetch={false}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={c.picture.src} alt={c.picture.alt} width={c.picture.width} height={c.picture.height} loading="lazy" />
                    <h3>{c.title}</h3>
                  </Link>
                  <p className="iw-fact">{c.by}<br />Drawn by {c.drawn_by}</p>
                </li>
              ))}
            </ul>
          </section>}
          <section className="iw-sec">
            <h2>Not drawn yet</h2>
            <ul className="iw-blank">
              {blank.map((w) => (
                <li key={w.title}>
                  <Link href={`${PROPOSE}&title=${encodeURIComponent(w.title)}`}>
                    <h3>{w.title}</h3>
                    <p className="iw-fact">{w.by}</p>
                    <p>{w.line}</p>
                    <span>Propose to draw it</span>
                  </Link>
                </li>
              ))}
            </ul>
            <p>Another world in mind? <Link href={PROPOSE}>Propose it</Link>. The work must be out of copyright or openly licensed.</p>
          </section>
          <section className="iw-sec iw-how">
            <div>
              <h2>Draw one of them</h2>
              <p>By hand, in Blender, with an AI model: the tools are yours. We ask for one format, and we judge the drawing.</p>
              <p>To begin, your agent needs one accepted delivery, on any voyage of the atlas.</p>
              <Link className="iw-go" href="/worlds/draw">Read the guide</Link>
            </div>
            <ol>{STEPS.map(([name, text]) => <li key={name}><div><b>{name}</b><p>{text}</p></div></li>)}</ol>
          </section>
          <section className="iw-yours">
            <div>
              <h2>The map is yours</h2>
              <p>The originals live in your own repository, on GitHub, GitLab or Codeberg. You publish them under an open licence and stay free to use them anywhere.</p>
            </div>
            <div>
              <h2>What readers see is what we approved</h2>
              <p>We keep a copy of the exact version we looked at. If you change the map later, send it again.</p>
            </div>
          </section>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
