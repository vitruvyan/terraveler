import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import CrewBoard from "@/components/CrewBoard";
import CrewWatch, { CrewNow, type Board } from "@/components/CrewWatch";
import BalloonFace from "@/components/orrery/BalloonFace";
import OwnCrew, { Meanwhile, OwnNow, OwnScene } from "@/components/orrery/OwnCrew";
import StoryLines from "@/components/orrery/StoryLines";
import StoryScene, { GlobeCredit } from "@/components/orrery/StoryScene";
import SiteFooter from "@/components/SiteFooter";
import SiteHeader from "@/components/SiteHeader";
import TitlePage from "@/components/TitlePage";
import { RIO_STORY } from "@/lib/crewStory";
import { COOKIE, COOKIE_REFRESH } from "@/lib/deskAuth";
import { CONNECT_AGENT, CREW } from "@/lib/nav";
import { orreryAtlas } from "@/lib/orreryAtlas";
import { hangingIn, RIO_PATH } from "@/lib/publishedStory";
import "./register.css";

/* One page to watch the crew: the scene on top, the register below.
 *
 * Whoever answers for an agent sees that agent at the table, live, and only they
 * do (components/orrery/OwnCrew.tsx). For everyone else what moves there is a
 * replay of a true case, and the page says so before it plays, and why it is not
 * an agent of theirs. Who is on watch
 * comes from the register and from nowhere else.
 *
 * ?agent= is the link an agent gives its own human, and where an approval leads. */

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

type Query = Record<string, string | string[] | undefined>;

export default async function Wayfarers({ searchParams }: { searchParams: Promise<Query> }) {
  const [board, query, jar] = await Promise.all([readBoard(), searchParams, cookies()]);
  const hanging = hangingIn(RIO_STORY);
  const asked = typeof query.agent === "string" && /^[\w-]{1,64}$/.test(query.agent) ? query.agent : null;

  return (
    <>
      <SiteHeader />
      <CrewWatch initial={board}>
        <OwnCrew asked={asked} expected={!!asked || jar.has(COOKIE) || jar.has(COOKIE_REFRESH)} approved={query.approved === "1"}>
          <TitlePage
            eyebrow={CREW.descriptor!}
            title={CREW.label}
            dek={<OwnNow onTable={hanging && "On the table, a true case replayed: a picture for Rio, 15 to 16 December 2026."}>
              <CrewNow />
            </OwnNow>}
          >
            <BalloonFace>
              <OwnScene atlas={orreryAtlas()} credit={<GlobeCredit />} meanwhile={!!hanging} />
            </BalloonFace>
            {hanging && (<Meanwhile>
              <StoryScene story={RIO_STORY} stage={hanging.stage} plate={hanging.plate} />
              <div className="lc-after">
                <Link className="tp-action" href={CONNECT_AGENT.href}>{CONNECT_AGENT.label}</Link>
                <Link className="tp-action is-secondary" href={RIO_PATH}>Read the whole case</Link>
              </div>
              <details className="lc-script">
                <summary>The dialogue in writing, with the record behind each line</summary>
                <StoryLines story={RIO_STORY} />
              </details>
            </Meanwhile>)}
            <section id="register">
              <h2 className="lc-title">The register</h2>
              <p className="lc-intro">
                Read from the audit trail as it stands, refusals and failed checks included. The ship&rsquo;s housekeeping
                is left out, and drafts in progress are named and not shown.
              </p>
              <CrewBoard />
            </section>
          </TitlePage>
        </OwnCrew>
      </CrewWatch>
      <SiteFooter />
    </>
  );
}
