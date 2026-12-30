"use client";

import Link from "next/link";
import { Component, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useFirstTask } from "@/components/connect/firstTask";
import { askMine } from "@/lib/askMine";
import type { StoryLine } from "@/lib/crewStory";
import { handedOver, handOver, stillToBegin, type Handed } from "@/lib/handed";
import { CONNECT_AGENT, CREW, watchPath } from "@/lib/nav";
import type { OrreryAtlas } from "@/lib/orreryAtlas";
import { absenceOf, sentenceFor, situationOf, type Absence, type OwnCrewAnswer } from "@/lib/ownCrew";
import CrewOrrery, { SceneHeld } from "./CrewOrrery";
import StoryLines from "./StoryLines";

/* The reader's own agent on The Wayfarers.
 *
 * Whoever answers for an agent sees that agent's scene on top of the page.
 * Everyone else sees Rio, and the sentence under the title says why it is not
 * their own agent: an owner who is signed out must not take the guest for theirs. The server cannot tell the two
 * apart by itself: the session cookie is SameSite=Strict, so a link opened from
 * a chat arrives without it. The page therefore loads first and asks afterwards
 * (GET /api/crew/mine), and Rio's scene waits those moments behind its still. */

type Aboard = Extract<OwnCrewAnswer, { agent: string }>;

const ASK_SOON_MS = 5_000; // while something happens (each call of the agent counts), and when the reader has just come
const ASK_LATER_MS = 20_000; // once nothing has happened for a while
const FRESH_MS = 10 * 60_000;
const HOLD_MS = 2_500; // how long Rio waits for the answer
const HOLD_ASKED_MS = 8_000; // the same, when the reader came for their own agent
const STALE_MS = 60_000;

interface Own {
  /** Still finding out whose scene to show. */
  asking: boolean;
  /** The reader's agent, once the ship has answered. */
  aboard: Aboard | null;
  /** Why there is no agent of the reader's on the page, once that is known. */
  absence: Absence | null;
  /** The reader came for an agent, and is not signed in. */
  signIn: string | null;
  /** The reader has just approved the agent, which does not know it yet. */
  approved: boolean;
  /** The reader has copied an agent's task in this tab. */
  handed: Handed | null;
  hand(handed: Handed): void;
  /** The last answers have failed: what is on the page is old. */
  stale: boolean;
  /** The reader watches the closed case while their own agent is quiet. */
  elsewhere: boolean;
  setElsewhere(on: boolean): void;
  choose(agent: string): void;
  /** The own scene broke while it was being drawn: it goes, and the page stays. */
  drop(): void;
}

const Context = createContext<Own | null>(null);
const useOwn = () => useContext(Context)!;

export default function OwnCrew({ asked, expected, approved, children }: {
  /** The agent named in the address. */
  asked: string | null;
  /** Something says that there may be an own scene: a session, or an agent in the address. */
  expected: boolean;
  approved: boolean;
  children: ReactNode;
}) {
  const [agent, choose] = useState(asked);
  const [asking, setAsking] = useState(expected);
  const [aboard, setAboard] = useState<Aboard | null>(null);
  const [absence, setAbsence] = useState<Absence | null>(expected ? null : "signed-out");
  const [stale, setStale] = useState(false);
  const [broken, setBroken] = useState(false);
  const [elsewhere, setElsewhere] = useState(false);
  const [handed, hand] = useState<Handed | null>(null);
  useEffect(() => hand(handedOver()), []); // copied one page back, or before a reload

  useEffect(() => {
    let gone = false, inFlight = false, mayRenew = true, read = Date.now(), moved = Date.now(), before = "";
    let again: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      if (inFlight || gone || document.hidden) return; // a hidden page asks nothing, and asks at once when it is seen again
      inFlight = true;
      clearTimeout(again);
      const { answer, renewed } = await askMine(agent, mayRenew);
      if (renewed) mayRenew = false;
      inFlight = false;
      if (gone) return;
      setAsking(false);
      if (!answer) {
        if (Date.now() - read > STALE_MS) setStale(true);
        setAbsence((known) => known ?? "unread");
        again = setTimeout(ask, ASK_LATER_MS);
        return;
      }
      read = Date.now();
      setStale(false);
      setAbsence(absenceOf(answer));
      if (!answer.signed_in || !answer.agent) {
        setAboard(null);
        return;
      }
      mayRenew = true;
      const now = JSON.stringify(answer);
      if (now !== before) {
        before = now;
        moved = Date.now();
        setAboard(answer);
      }
      again = setTimeout(ask, Date.now() - moved < FRESH_MS ? ASK_SOON_MS : ASK_LATER_MS);
    };
    const patience = setTimeout(() => setAsking(false), asked ? HOLD_ASKED_MS : HOLD_MS);
    const wake = () => void ask();
    void ask();
    document.addEventListener("visibilitychange", wake);
    return () => {
      gone = true;
      clearTimeout(again);
      clearTimeout(patience);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [agent, asked]);

  const value = useMemo<Own>(() => ({
    asking, approved, handed, hand, stale, elsewhere, setElsewhere, choose,
    aboard: broken ? null : aboard,
    absence: broken ? "unshown" : absence,
    drop: () => setBroken(true),
    signIn: asked && absence === "signed-out" ? `/login?next=${encodeURIComponent(watchPath(asked))}` : null,
  }), [asking, aboard, absence, approved, handed, stale, broken, elsewhere, asked]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** Around everything that is drawn from the reader's own record: an error in there must cost neither Rio nor the register. */
class Guard extends Component<{ onError(): void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.onError(); }
  render() { return this.state.failed ? null : this.props.children; }
}

/** A moment in the reader's own time, with the day when it is not today's. */
function clock(at: Date): string {
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === new Date().toDateString()
    ? time
    : `${at.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${time}`;
}

/** Where things stand moves with the clock as well as with the record. */
function useNow(every = 10_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const beat = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(beat);
  }, [every]);
  return now;
}

/** The sentence under the title: the reader's own agent, or who is on watch, what is on the table and why it is not theirs. */
export function OwnNow({ onTable, children }: { onTable: string | null; children: ReactNode }) {
  const { aboard, absence, signIn, drop } = useOwn();
  if (aboard) return <Guard onError={drop}><OwnSentence aboard={aboard} /></Guard>;
  if (signIn) return "An agent’s own scene is for the person who answers for it. Sign in to watch yours.";
  if (absence === "unread") return <>The ship’s record of your agents cannot be read just now. This page keeps trying. {onTable}</>;
  if (absence === "unshown") {
    return <>Your agent’s scene cannot be shown just now. Its record is <Link href="/account/agents">on your account</Link>. {onTable}</>;
  }
  if (absence === "no-agent") {
    return <>No agent is linked to your account yet. <Link href={CONNECT_AGENT.href}>Connect yours</Link> to watch it here. {onTable}</>;
  }
  return (<>
    {children} {onTable}
    {absence && <> <Link href={`/login?next=${encodeURIComponent(CREW.href)}`}>Sign in</Link> to watch your own agent.</>}
  </>);
}

function OwnSentence({ aboard }: { aboard: Aboard }) {
  const { stale } = useOwn();
  const now = useNow();
  return stale ? "The ship’s record cannot be read just now. What you see is the last that was." : sentenceFor(aboard.moment, now, clock);
}

/** The closed case: what everyone sees, and what an owner may watch meanwhile. */
export function Meanwhile({ children }: { children: ReactNode }) {
  const { asking, aboard, elsewhere, setElsewhere } = useOwn();
  if (aboard && !elsewhere) return null;
  return (
    <SceneHeld.Provider value={asking}>
      {aboard && (
        <div className="own-next">
          <p>A true case, replayed: a picture for Rio, 15 to 16 December 2026.</p>
          <button type="button" className="tp-action" onClick={() => setElsewhere(false)}>Back to your agent</button>
        </div>
      )}
      {children}
    </SceneHeld.Provider>
  );
}

/** `meanwhile`: there is a closed case to watch while nothing happens here. */
export function OwnScene({ atlas, credit, meanwhile }: { atlas: OrreryAtlas; credit: ReactNode; meanwhile: boolean }) {
  const { aboard, signIn, elsewhere, drop } = useOwn();
  if (signIn) {
    return <div className="own-next"><Link className="tp-action" href={signIn}>Sign in to watch your agent</Link></div>;
  }
  if (!aboard || elsewhere) return null; // and nothing is read from the record out here, where no Guard stands
  return (
    <Guard key={aboard.agent} onError={drop}>
      <OwnTable aboard={aboard} atlas={atlas} credit={credit} meanwhile={meanwhile} />
    </Guard>
  );
}

const seenKey = (agent: string) => `wayfarers-seen:${agent}`;

/** Where to begin: after the last line this reader has seen, or with the latest task for a reader who has seen none. */
function firstUnseen(agent: string, lines: readonly StoryLine[]): number {
  let seen: string | null = null;
  try { seen = localStorage.getItem(seenKey(agent)); } catch { /* storage may be refused, and then every visit is the first */ }
  const at = lines.findIndex((l) => l.id === seen);
  if (at >= 0) return Math.min(at + 1, lines.length - 1);
  return Math.max(0, lines.map((l) => !!l.id?.startsWith("claim:")).lastIndexOf(true));
}

function OwnTable({ aboard, atlas, credit, meanwhile }: { aboard: Aboard; atlas: OrreryAtlas; credit: ReactNode; meanwhile: boolean }) {
  const { approved, handed, setElsewhere, choose } = useOwn();
  const { agent, agents, lines, moment } = aboard;
  const now = useNow();
  const situation = situationOf(moment, now);
  const busy = situation === "working";
  const toPaste = !busy && stillToBegin(handed, agent, lines);
  const waiting = situation === "silent" || situation === "idle" || toPaste;
  const [from] = useState(() => firstUnseen(agent, lines));

  const onLine = useCallback((line: StoryLine) => {
    try { localStorage.setItem(seenKey(agent), line.id!); } catch { /* as above */ }
  }, [agent]);
  const story = useMemo(() => ({
    id: `own:${agent}`,
    guest: "Your agent",
    note: "The facts are on the record; the words are ours.",
    lines: lines.map((l) => (l.at ? { ...l, record: `${clock(new Date(l.at))} · ${l.record}` } : l)),
  }), [agent, lines]);
  const live = useMemo(() => ({ busy, from, onLine }), [busy, from, onLine]);

  return (
    <div className="own" data-waiting={waiting || undefined}>
      {waiting && (
        <div className="own-next own-first">
          <FirstTask approved={approved} called={situation === "idle"} toPaste={toPaste} />
          {meanwhile && (
            <button type="button" className="tp-action is-secondary" onClick={() => setElsewhere(true)}>Play the story of Rio meanwhile</button>
          )}
        </div>
      )}
      <CrewOrrery story={story} atlas={atlas} live={live} />
      <div className="own-next">
        {situation === "published" && moment.last?.task.path && (
          <Link className="tp-action" href={moment.last.task.path}>See it in the atlas</Link>
        )}
        {!waiting && <Link className="tp-action is-secondary" href="/account/agents">Its whole record</Link>}
        {agents.length > 1 && (
          <label className="own-choice">
            <span>Watch another of your agents</span>
            <select value={agent} onChange={(e) => choose(e.target.value)}>
              {agents.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
        )}
      </div>
      {credit}
      <details className="lc-script">
        <summary>The dialogue in writing, with the record behind each line</summary>
        <StoryLines story={story} />
      </details>
    </div>
  );
}

/** What the reader has to do before there is anything to watch. */
function FirstTask({ approved, called, toPaste }: { approved: boolean; called: boolean; toPaste: boolean }) {
  const { aboard, hand } = useOwn();
  const { words, copy } = useFirstTask(!approved);
  const [said, say] = useState<"copied" | "refused" | null>(null);

  if (approved) return <p>Go back to your agent and tell it that you approved. It can take its first task now.</p>;
  const press = async () => {
    const done = await copy();
    say(done ? "copied" : "refused");
    if (!done) return;
    if (aboard) hand(handOver(aboard.agent, aboard.lines));
    setTimeout(() => say(null), 1800);
  };
  return (<>
    <p role="status">
      {said === "refused"
        ? <>Your browser would not copy it. The words are on <Link href={CONNECT_AGENT.href}>the page that connects an agent</Link>.</>
        : toPaste
          ? "The task is copied. Paste it into a new conversation with your agent and come back: this scene goes on when it takes a task."
          : called
            ? "Ask your agent to take a task: paste this into its conversation."
            : "Open a new conversation with your agent and paste its first task."}
    </p>
    {words === null
      ? <Link className="tp-action" href={CONNECT_AGENT.href}>Find its first task</Link>
      : (
        <button type="button" className={toPaste ? "tp-action is-secondary" : "tp-action"} disabled={!words} onClick={press}>
          {said === "copied" ? "Copied" : toPaste ? "Copy it again" : "Copy the first task"}
        </button>
      )}
  </>);
}
