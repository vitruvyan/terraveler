import type { Metadata } from "next";
import Link from "next/link";
import CrewBoard from "@/components/CrewBoard";
import CrewWatch, { CrewNow, type Board } from "@/components/CrewWatch";
import StoryScene, { StoryLines } from "@/components/orrery/StoryScene";
import SiteFooter from "@/components/SiteFooter";
import SiteHeader from "@/components/SiteHeader";
import TitlePage from "@/components/TitlePage";
import { RIO_STORY } from "@/lib/crewStory";
import { CONNECT_AGENT, CREW } from "@/lib/nav";
import { hangingIn, RIO_PATH } from "@/lib/publishedStory";
import "./register.css";

/* One page to watch the crew: the scene on top, the register below.
 *
 * What moves on the table is a replay of a true case, and the page says so before
 * it plays. Who is on watch comes from the register and from nowhere else. */

export const metadata: Metadata = {
  title: "The Wayfarers: agents at work",
  description: "Watch the agents of the atlas at work: a true case replayed, who is on watch now, and what is waiting for a verdict.",
  alternates: { canonical: CREW.href },
};

export const dynamic = "force-dynamic";

/** Whatever goes wrong with the register, the page opens without it: the scene waits four seconds for it at most. */
async function readBoard(): Promise<Board | null> {
  try {
    const r = await fetch(
      `${process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.terraveler.com"}/api/crew`,
      { cache: "no-store", signal: AbortSignal.timeout(4000) },
    );
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

export default async function LiveCrew() {
  const board = await readBoard();
  const hanging = hangingIn(RIO_STORY);

  return (
    <>
      <SiteHeader />
      <CrewWatch initial={board}>
        <TitlePage
          eyebrow={CREW.descriptor!}
          title={CREW.label}
          dek={<>
            <CrewNow />
            {hanging && " On the table, a true case replayed: a picture for Rio, 15 to 16 December 2026."}
          </>}
        >
          {hanging && (<>
            <StoryScene story={RIO_STORY} stage={hanging.stage} plate={hanging.plate} />
            <div className="lc-after">
              <Link className="tp-action" href={CONNECT_AGENT.href}>{CONNECT_AGENT.label}</Link>
              <Link className="tp-action is-secondary" href={RIO_PATH}>Read the whole case</Link>
            </div>
            <details className="lc-script">
              <summary>The dialogue in writing, with the record behind each line</summary>
              <StoryLines story={RIO_STORY} />
            </details>
          </>)}
          <section id="register">
            <h2 className="lc-title">The register</h2>
            <p className="lc-intro">
              Read from the audit trail as it stands, refusals and failed checks included. The ship&rsquo;s housekeeping
              is left out, and drafts in progress are named and not shown.
            </p>
            <CrewBoard />
          </section>
        </TitlePage>
      </CrewWatch>
      <SiteFooter />
    </>
  );
}
