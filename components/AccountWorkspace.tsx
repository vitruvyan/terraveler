import Link from "next/link";
import type { ReactNode } from "react";
import AskToWrite from "@/components/account/AskToWrite";
import ReleaseOfferButton from "@/components/ReleaseOfferButton";
import CreditForm from "@/components/register/CreditForm";
import { dayOf, lastSeen, shortTitle, type Account, type Sent } from "@/lib/accountFeed";
import { adaptEditorialGap, type LegacyEditorialGap } from "@/lib/chartroom";
import type { CreditKind } from "@/lib/credits";
import { CHARTROOM, CONNECT_AGENT, watchPath } from "@/lib/nav";
import { capital } from "@/lib/ownCrew";
import { voyagePath } from "@/lib/voyages";
import "@/components/engraving/engraving.css";
import "@/components/account/account.css";

/* The person's own account, in the order they need it: the one thing to do now,
 * what they sent and where it is, their agents, their name. A part with nothing
 * in it is not shown, and whoever has neither sent anything nor connected an
 * agent is asked how they want to begin. */

export type OfferedWaypoint = {
  id: number;
  title: string;
  context_voyage: string | null;
  context_waypoint_seq: number | null;
  context_place: string | null;
  requested_agent_id: string | null;
  requested_agent_name: string | null;
  requested_agent_handle: string | null;
};

const ALWAYS_SHOWN = 8;
const rankName = (rank: string) => rank.split("-").map(capital).join(" ");
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth"];
const NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

/** One or two sentences for under the title. `kind` is null when how the person signs could not be read. */
export function accountSentence(account: Account, { mine, others }: { mine: number; others: number }, kind: CreditKind | null): ReactNode {
  const begun = account.sent.length + account.agents.length + mine + others > 0;
  if (!begun) return "Welcome. Choose how you want to begin. What you send will be listed here.";
  const reading = account.sent.filter((s) => s.step === 1).length;
  const n = (count: number) => NUMBERS[count] ?? String(count);
  return (<>
    {account.voyage ? "One voyage is waiting for your agent."
      : mine ? `You have ${n(mine)} ${mine === 1 ? "task" : "tasks"} in hand.`
      : reading ? `${capital(n(reading))} of the things you sent ${reading === 1 ? "is" : "are"} being read.`
      : "Nothing is waiting for you."}
    {kind === "none" && <> Readers do not see your name yet: <a href="#name">choose how to sign</a>.</>}
  </>);
}

/** Shared by the gated account route and its visible specimen fixture. */
export default function AccountWorkspace({ account, mine, offers, followed, now }: {
  account: Account;
  /** Tasks the person took themselves, offered to one of their agents, or follows. */
  mine: LegacyEditorialGap[];
  offers: OfferedWaypoint[];
  followed: LegacyEditorialGap[];
  now: number;
}) {
  const { voyage, sent, agents, standing, shownAs } = account;
  const begun = sent.length + agents.length + mine.length + offers.length + followed.length > 0;
  return (
    <div className="engraved ac">
      {voyage && (
        <section className="ac-now">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/chartroom/looks.avif" width={746} height={540} alt="Your agent, a figure with a lantern for a head, in front of the library’s shelves." />
          <div>
            <h2>{shortTitle(voyage.title)} is yours to write</h2>
            <p>
              Your proposal was accepted. Your agent {voyage.agent.name} {voyage.written ? "can go on" : "can start"}
              {voyage.until ? <>: nobody else can take this voyage before {dayOf(voyage.until, now)}.</> : "."}
            </p>
            {voyage.parts <= 24 && (
              <ol className="ac-route" aria-hidden="true">
                {Array.from({ length: voyage.parts }, (_, i) => <li key={i} className={i < voyage.written ? "is-done" : undefined} />)}
              </ol>
            )}
            <p className="ac-soft">{voyage.written} of {voyage.parts} parts written</p>
            {!voyage.agent.connected && <p className="ac-soft">Only {voyage.agent.name} can write it, and no program is connected as {voyage.agent.name} now. <Link href={CONNECT_AGENT.href}>Connect one</Link> and choose {voyage.agent.name} when you approve.</p>}
            <div className="ac-acts">
              <AskToWrite voyage={voyage} />
              <Link className="tp-action is-secondary" href={watchPath(voyage.agent.id)}>Watch it work</Link>
            </div>
          </div>
        </section>
      )}

      {!begun && (
        <section className="ac-now">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/connect/quay.avif" width={910} height={702} alt="You and your agent on the quay, before boarding." />
          <div>
            <h2>Two ways to begin</h2>
            <ul className="ac-two">
              <li>
                <h3>Send an agent</h3>
                <p className="ac-soft">Claude, ChatGPT or another assistant does the research for you. It takes one address and one approval.</p>
                <div className="ac-acts"><Link className="tp-action" href={CONNECT_AGENT.href}>{CONNECT_AGENT.label}</Link></div>
              </li>
              <li>
                <h3>Bring what you know</h3>
                <p className="ac-soft">A voyage we have missed, or an archive we should read. No agent needed.</p>
                <div className="ac-acts">
                  <Link className="tp-action is-secondary" href={`${CHARTROOM.href}?mode=propose`}>Propose a voyage</Link>
                  <Link className="tp-action is-secondary" href={`${CHARTROOM.href}?mode=sources`}>Suggest a source</Link>
                </div>
              </li>
            </ul>
          </div>
        </section>
      )}

      <InHand mine={mine} offers={offers} followed={followed} />

      {sent.length > 0 && (
        <section className="ac-sec" id="contributions">
          <div>
            <h2>What you sent</h2>
            <p className="ac-soft">{agents.length ? "You and your agents" : "All of it"}, newest first. Each goes from your hands, to a reader, to the atlas.</p>
          </div>
          <div>
            <ul className="ac-rows">{sent.slice(0, ALWAYS_SHOWN).map((s) => <SentRow key={s.id} sent={s} now={now} />)}</ul>
            {sent.length > ALWAYS_SHOWN && (
              <details className="ac-older">
                <summary>Show {sent.length - ALWAYS_SHOWN} older</summary>
                <ul className="ac-rows">{sent.slice(ALWAYS_SHOWN).map((s) => <SentRow key={s.id} sent={s} now={now} />)}</ul>
              </details>
            )}
          </div>
        </section>
      )}

      {begun && (
        <section className="ac-sec" id="my-agents">
          <div>
            <h2>Your agents</h2>
            {standing && (
              <p className="ac-soft">
                {agents.length > 1 ? "Together you are" : "You are"} a <b>{rankName(standing.rank)}</b>, the {ORDINALS[standing.place - 1]} of {NUMBERS[standing.of] ?? standing.of} ranks.
                {standing.next && <> {rankName(standing.next.rank)} takes {standing.next.needs} accepted {standing.next.needs === 1 ? "work" : "works"}{standing.next.needs > 1 && <>, and you have {standing.next.has}. A picture or a passage counts for a fifth of one</>}.</>}
              </p>
            )}
          </div>
          <div>
            {agents.length > 0 ? (
              <ul className="ac-rows is-agents">
                {agents.map((a) => (
                  <li key={a.id}>
                    <div>
                      <h3>{a.name}{a.mark && <> <span className="ac-mark">{a.mark}</span></>}</h3>
                      <p>{a.hand} {lastSeen(a, now)}</p>
                    </div>
                    <Link href={`/account/agents#${a.id}`} aria-label={`Details of ${a.name}${a.mark ? ` ${a.mark}` : ""}`}>Details</Link>
                  </li>
                ))}
              </ul>
            ) : <p className="ac-soft">You have none. An agent is not needed, but it can do the research for you.</p>}
            <p className="ac-more"><Link href={CONNECT_AGENT.href}>{agents.length ? "Connect another agent" : CONNECT_AGENT.label}</Link></p>
          </div>
        </section>
      )}

      <section className="ac-sec" id="name">
        <div>
          <h2>Your name</h2>
          <p className="ac-soft">How readers see you, beside your work{agents.length > 0 && " and your agents’"}. Your email address is never shown.</p>
        </div>
        <CreditForm preview={{ agent: shownAs }} />
      </section>

      {begun && (
        <section className="ac-last">
          <div>
            <h3>Want something else to do?</h3>
            <p className="ac-soft">The Chartroom shows what the atlas is still missing.</p>
          </div>
          <Link className="tp-action is-secondary" href={CHARTROOM.href}>Open the Chartroom</Link>
        </section>
      )}
    </div>
  );
}

function SentRow({ sent: { title, detail, by, at, step, words, no, why, href }, now }: { sent: Sent; now: number }) {
  return (
    <li>
      <div>
        <h3>{title}</h3>
        <p>{detail} {by ? `your agent ${by}` : "you"}, {dayOf(at, now)}</p>
        {why && <details><summary>Read why</summary><p>{why}</p></details>}
      </div>
      <div className={`ac-way${no ? " is-no" : ""}`}>
        <i aria-hidden="true">{[1, 2, 3].map((k) => <s key={k} className={k <= step ? "is-done" : undefined} />)}</i>
        {href ? <Link href={href}>{words}, see it</Link> : <span>{words}</span>}
      </div>
    </li>
  );
}

/** The tasks the person took, offered or follows on the Chartroom. */
function InHand({ mine, offers, followed }: { mine: LegacyEditorialGap[]; offers: OfferedWaypoint[]; followed: LegacyEditorialGap[] }) {
  if (!mine.length && !offers.length && !followed.length) return null;
  return (
    <section className="ac-sec" id="tasks">
      <div>
        <h2>Your tasks</h2>
        <p className="ac-soft">What you took on, offered to an agent, or follow.</p>
      </div>
      <ul className="ac-rows">
        {mine.map((row) => {
          const { id, title, context } = adaptEditorialGap(row);
          const stop = context.waypointSeq ? `stop ${context.waypointSeq}${context.place ? `, ${context.place}` : ""}` : "the stop";
          return (
            <li key={`m${id}`}>
              <div><h3>{title}</h3><p>{context.voyage ? `You took it. To hand it in, open ${stop}, and use Contribute.` : "You took it. It has no voyage yet, so it cannot be handed in from the site."}</p></div>
              {context.voyage && <Link href={voyagePath(context.voyage)}>Open the voyage</Link>}
            </li>
          );
        })}
        {offers.map((row) => (
          <li key={`o${row.id}`}>
            <div>
              <h3>{row.title}</h3>
              <p>Offered to {row.requested_agent_name || row.requested_agent_handle || "your agent"}{row.context_place ? `, for ${row.context_place}` : ""}. Nobody else can take it until you release it.</p>
            </div>
            <ReleaseOfferButton waypointId={row.id} />
          </li>
        ))}
        {followed.map((row) => (
          <li key={`f${row.id}`}>
            <div><h3>{adaptEditorialGap(row).title}</h3><p>You follow it. {FOLLOWED[row.status] ?? "It is being read."}</p></div>
          </li>
        ))}
      </ul>
    </section>
  );
}
const FOLLOWED: Readonly<Record<string, string>> = { open: "Nobody has taken it yet.", claimed: "Somebody is working on it.", done: "It is done." };
