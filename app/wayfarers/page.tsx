import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import CrewBoard from "@/components/CrewBoard";
import CrewWatch, { type Board } from "@/components/CrewWatch";
import BalloonFace from "@/components/orrery/BalloonFace";
import OwnCrew, { OwnNow } from "@/components/orrery/OwnCrew";
import StoryLines from "@/components/orrery/StoryLines";
import Register from "@/components/register/Register";
import RegisterWatch, { RegisterNow } from "@/components/register/RegisterWatch";
import StoryScene, { GlobeCredit } from "@/components/orrery/StoryScene";
import SiteFooter from "@/components/SiteFooter";
import SiteHeader from "@/components/SiteHeader";
import TitlePage from "@/components/TitlePage";
import { RIO_STORY } from "@/lib/crewStory";
import { COOKIE, COOKIE_REFRESH, sb } from "@/lib/deskAuth";
import { CONNECT_AGENT, CREW } from "@/lib/nav";
import { orreryAtlas } from "@/lib/orreryAtlas";
import { hangingIn, RIO_PATH } from "@/lib/publishedStory";
import { WORK_ID, type PublicRegister } from "@/lib/publicWork";
import { currentRecord, registerOf, RIO_TASK } from "@/lib/publicWorkFeed";
import "./register.css";

/* One page to watch the crew: a register one can open, and the scene beside it.
 *
 * Whoever answers for an agent sees that agent at the table with everything it
 * does, and only they do (components/orrery/OwnCrew.tsx). Everyone sees the steps
 * of any agent's work: live while it has the task, and again afterwards. With
 * nobody at work the stage has a true case, and says that it is a replay.
 *
 * ?agent= is the link an agent gives its own human, and where an approval leads.
 * ?work= is one piece of work on the register, for a link to its replay. */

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

/** The same for the lists one can open: read here, so that whoever is at work is on the stage at once. */
async function readRegister(): Promise<PublicRegister | null> {
  let late: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      currentRecord(sb).then(registerOf),
      new Promise<null>((give) => { late = setTimeout(() => give(null), 4000); }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(late);
  }
}

type Query = Record<string, string | string[] | undefined>;

export default async function Wayfarers({ searchParams }: { searchParams: Promise<Query> }) {
  const [board, register, query, jar] = await Promise.all([readBoard(), readRegister(), searchParams, cookies()]);
  const hanging = hangingIn(RIO_STORY);
  const asked = typeof query.agent === "string" && /^[\w-]{1,64}$/.test(query.agent) ? query.agent : null;
  const work = typeof query.work === "string" && WORK_ID.test(query.work) ? query.work : null;

  return (
    <>
      <SiteHeader />
      <CrewWatch initial={board}>
        <RegisterWatch initial={register}>
          <OwnCrew asked={asked} expected={!!asked || jar.has(COOKIE) || jar.has(COOKIE_REFRESH)} approved={query.approved === "1"} away={!!work}>
            <TitlePage
              eyebrow={CREW.descriptor!}
              title={CREW.label}
              dek={<OwnNow onTable={null}><RegisterNow /></OwnNow>}
            >
              <BalloonFace>
                <Register
                  atlas={orreryAtlas()}
                  credit={<GlobeCredit />}
                  asked={work}
                  rioTask={RIO_TASK}
                  rio={hanging && (<>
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
                />
              </BalloonFace>
              <details className="wf-whole">
                <summary>The whole crew and the ship&rsquo;s log</summary>
                <p className="lc-intro">
                  Read from the audit trail as it stands, refusals and failed checks included. The ship&rsquo;s housekeeping
                  is left out, and drafts in progress are named and not shown.
                </p>
                <CrewBoard />
              </details>
            </TitlePage>
          </OwnCrew>
        </RegisterWatch>
      </CrewWatch>
      <SiteFooter />
    </>
  );
}
