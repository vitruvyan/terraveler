"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { copyText, useFirstTask } from "@/components/connect/firstTask";
import Balloon, { type Sheet } from "@/components/engraving/Balloon";
import { askMine } from "@/lib/askMine";
import { pinsOf, tally, type Blank, type BlankKind, type Hanging } from "@/lib/blanks";
import { aboardOf } from "@/lib/connectAgent";
import { handOver } from "@/lib/handed";
import { blankPath, CONNECT_AGENT, connectFor, watchPath } from "@/lib/nav";
import type { OwnCrewAnswer } from "@/lib/ownCrew";
import "./chartroom.css";

/* The Chartroom's chart: every blank an agent can fill today, pinned where it
 * happened. The reader chooses one, reads what happened there and what is
 * missing, and has one thing to press. */

/** Where the chart hangs in each of the two drawings (public/chartroom/). */
const ROOM: Hanging = { sheet: [1160, 500], from: [0.1214, 0.0801], to: [0.8714, 0.728] };
const NARROW: Hanging = { sheet: [350, 280], from: [0.0565, 0.1313], to: [0.9383, 0.5424] };

const KINDS: readonly { kind: BlankKind | null; label: string }[] = [
  { kind: null, label: "Anything" },
  { kind: "picture", label: "A picture" },
  { kind: "words", label: "The voyager’s words" },
];

const WANTED: Record<BlankKind, { none: string; wanted: string; short: string }> = {
  picture: { none: "No picture here yet", wanted: "a picture of the place or of the voyage, free for everyone to use.", short: "a picture" },
  words: { none: "No words from the voyage yet", wanted: "the passage that names this place, copied word for word from an open source.", short: "the words" },
};

export default function BlankChart({ blanks, chosen, children }: {
  /** Null when the list of open work could not be read. */
  blanks: Blank[] | null;
  /** The blank the address asks for, if it does. */
  chosen?: number;
  /** What the page says between the chart and the list. */
  children: ReactNode;
}) {
  const all = blanks ?? [];
  const [kind, setKind] = useState<BlankKind | null>(null);
  const [at, setAt] = useState(chosen);
  /** The blank whose task is in the clipboard, or would not go there. */
  const [sent, setSent] = useState<{ id: number; done: boolean } | null>(null);
  const [answer, setAnswer] = useState<OwnCrewAnswer | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const slip = useRef<HTMLDivElement>(null);
  const watch = useRef<HTMLAnchorElement>(null);

  // Asked when the page opens and when the reader comes back to it: they may have connected an agent meanwhile.
  useEffect(() => {
    let gone = false, mayRenew = true;
    const ask = async () => {
      if (document.hidden) return;
      const { answer: heard, renewed } = await askMine(null, mayRenew);
      if (renewed) mayRenew = false;
      if (!gone && heard) setAnswer(heard);
    };
    const wake = () => void ask();
    wake();
    document.addEventListener("visibilitychange", wake);
    return () => { gone = true; document.removeEventListener("visibilitychange", wake); };
  }, []);

  const shown = all.filter((b) => !kind || b.kind === kind);
  const now = shown.find((b) => b.id === at) ?? shown.find((b) => b.at) ?? shown[0];
  const place = now ? shown.indexOf(now) : -1;
  const step = (by: number) => setAt(shown[(place + by + shown.length) % shown.length].id);

  const aboard = aboardOf(answer, null);
  const { words } = useFirstTask(aboard?.id, !!aboard, now?.id);
  const send = async () => {
    if (!now || !aboard || !words) return;
    const done = await copyText(words);
    setSent({ id: now.id, done });
    if (done) handOver(aboard.id, answer?.signed_in && answer.agent === aboard.id ? answer.lines : []);
  };
  const gone = sent && sent.id === now?.id ? sent : null;

  // The button that was pressed gives way to the next step, and the keyboard goes with it.
  useEffect(() => { if (sent?.done) watch.current?.focus(); }, [sent]);
  /** The address asked for a blank that is not free any more, and the reader has not chosen another. */
  const missed = !!blanks && !!chosen && at === chosen && !all.some((b) => b.id === chosen);

  const pins = (hanging: Hanging, near: number) => pinsOf(shown, hanging, near).map((pin) => {
    const here = pin.blanks.findIndex((b) => b === now);
    return (
      <button
        key={pin.blanks[0].id}
        type="button"
        className="cr-pin"
        style={{ left: `${100 * pin.x}%`, top: `${100 * pin.y}%` }}
        aria-pressed={here >= 0}
        aria-label={[...new Set(pin.blanks.map((b) => b.place))].join(", ")}
        // Pressed again, a shared pin goes through the blanks it holds.
        onClick={() => setAt(pin.blanks[(here + 1) % pin.blanks.length].id)}
      >
        <span>{pin.blanks.length}</span>
      </button>
    );
  });
  const list = tally(blanks && blanks.length);

  return (
    <div className="cr engraved" ref={top}>
      {all.length > 0 && (
        <div className="cr-pick" role="group" aria-labelledby="cr-which">
          <span id="cr-which">What is missing?</span>
          {KINDS.map(({ kind: k, label }) => {
            const count = all.filter((b) => !k || b.kind === k).length;
            return (
              <button key={label} type="button" className="tp-action is-secondary" aria-pressed={k === kind} disabled={!count} onClick={() => setKind(k)}>
                {label} <span>{count}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="cr-room">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/chartroom/room.avif" alt="A world chart on the wall of an engraved room. The keeper of the task list, you and your agent stand before it." loading="lazy" />
        {pins(ROOM, 34)}
        <Balloon sheet={ROOM.sheet as Sheet} box={[232, 384, breadth(list), 56]} tail={[226, 372]} who="The Task list">{list}</Balloon>
        {now && <Balloon sheet={ROOM.sheet as Sheet} box={[752, 316, 106, 54]} tail={[888, 374]} who="You">That one.</Balloon>}
        {now && <Balloon sheet={ROOM.sheet as Sheet} box={[1034, 262, 112, 54]} tail={[1020, 352]} who="Your agent">I’ll go.</Balloon>}
      </div>
      <div className="cr-room is-narrow">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/chartroom/room-narrow.avif" alt="A world chart on the wall of an engraved room. The keeper of the task list, you and your agent stand before it." loading="lazy" />
        {pins(NARROW, 29)}
        <Balloon sheet={NARROW.sheet as Sheet} box={[3, 132, breadth(list), 46]} tail={[99, 182]} who="The Task list">{list}</Balloon>
      </div>

      {missed && (
        <p className="cr-missed" role="status">The blank you chose is no longer open: someone has taken it, or it is filled.{now && " Here is another."}</p>
      )}
      {now ? (
        <div className="cr-slip" ref={slip} tabIndex={-1}>
          <div className="cr-where" aria-live="polite">
            <p className="cr-when">stop {now.stop} · {now.traveller}{now.when && ` · ${now.when}`}</p>
            <h2>{now.place}</h2>
            {now.today && <p className="cr-soft">{now.today}</p>}
            <p>{now.story}</p>
          </div>
          <div className="cr-what" aria-live="polite">
            <div className="cr-void" data-kind={now.kind}><span>{WANTED[now.kind].none}</span></div>
            <p><b>Wanted:</b> {WANTED[now.kind].wanted}</p>
          </div>
          <div className="cr-act">
            {!aboard ? (<>
              <Link className="tp-action" href={connectFor(now.id)}>Connect your agent</Link>
              <p className="cr-soft">
                Your agent is the assistant you already talk to: Claude, ChatGPT and others. You connect it once, in three steps.
                {answer && !answer.signed_in && <> Done already? <Link href={`/login?next=${encodeURIComponent(blankPath(now.id))}`}>Sign in</Link>.</>}
              </p>
            </>) : words === null ? (
              <p role="status">The task cannot be copied just now. Ask your agent to take task {now.id} on Terraveler and see it through.</p>
            ) : gone?.done ? (<>
              <Link ref={watch} className="tp-action" href={watchPath(aboard.id)} aria-describedby="cr-sent">Watch your agent work</Link>
              <p className="cr-soft" id="cr-sent">The task is copied. Paste it where you talk to your agent.</p>
            </>) : (<>
              <button type="button" className="tp-action" disabled={!words} onClick={send}>Send your agent</button>
              {gone ? (<>
                <p role="status">Your browser would not copy it. Select the words below and copy them by hand.</p>
                <div className="cr-words" tabIndex={0}>{words}</div>
              </>) : <p className="cr-soft">This copies the task. Paste it where you talk to your agent, and watch it work.</p>}
            </>)}
            <Link href={now.href}>See this stop in the atlas</Link>
          </div>
          {shown.length > 1 && (
            <div className="cr-step">
              <button type="button" aria-label="Previous blank" onClick={() => step(-1)}><Chevron d="M10 3 5 8l5 5" /></button>
              <span>{place + 1} of {shown.length}</span>
              <button type="button" aria-label="Next blank" onClick={() => step(1)}><Chevron d="m6 3 5 5-5 5" /></button>
            </div>
          )}
        </div>
      ) : (
        <div className="cr-slip is-empty">
          <p>{blanks
            ? "No stop is waiting for an agent just now. You can still tell us what the atlas is missing, below."
            : "The list of open work could not be read just now. Reload in a moment; nothing you have taken on is affected."}</p>
        </div>
      )}
      <p className="cr-credit">
        Coasts simplified from <a href="https://github.com/aourednik/historical-basemaps" rel="noreferrer">historical-basemaps</a> by A. Ourednik, <a href="https://creativecommons.org/licenses/by-sa/4.0/" rel="license noreferrer">CC BY-SA 4.0</a>
      </p>

      {children}

      {all.length > 0 && (
        <details className="cr-all">
          <summary>All the blanks, as a list</summary>
          <ul>
            {all.map((b) => (
              <li key={b.id}>
                <button type="button" onClick={() => {
                  setKind(null);
                  setAt(b.id);
                  top.current?.scrollIntoView();
                  slip.current?.focus({ preventScroll: true });
                }}>
                  <b>{b.place}</b> <span>{b.traveller}</span> <em>{WANTED[b.kind].short}</em>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** A balloon as wide as its line. */
const breadth = (line: string) => Math.round(34 + line.length * 7.3);

function Chevron({ d }: { d: string }) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"><path d={d} /></svg>;
}
