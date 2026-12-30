"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { outline } from "@/components/orrery/balloons";
import { AGENT_HOSTS, MCP_URL } from "@/lib/agentHosts";
import { askMine } from "@/lib/askMine";
import { aboardOf, copiedAt, progressOf, stageOf, type Copied } from "@/lib/connectAgent";
import { handOver } from "@/lib/handed";
import { CONNECT_AGENT, watchPath } from "@/lib/nav";
import type { OwnCrewAnswer } from "@/lib/ownCrew";
import { copyText, useFirstTask } from "./firstTask";
import "./connect.css";

/* Connecting an agent, told as one engraving in three moments: on the quay the
 * reader hands over an address, at the gate they sign, aboard the agent takes a
 * task. The engraving takes its colour as they get there, and the same three
 * moments are the three steps written under it.
 *
 * What the page knows of the reader's progress is in lib/connectAgent.ts. */

const ASK_SOON_MS = 5_000; // after the address is copied, while the reader is in the other program
const ASK_LATER_MS = 20_000; // for a reader whose agent is aboard: where things stand moves on
const SOON_FOR_MS = 10 * 60_000;

export default function ConnectAgent({ story }: {
  /** A finished case to look at meanwhile, if one is on show. */
  story: string | null;
}) {
  const router = useRouter();
  const [host, setHost] = useState(AGENT_HOSTS[0]);
  const [copied, setCopied] = useState<Copied | null>(null);
  const [answer, setAnswer] = useState<OwnCrewAnswer | null>(null);
  const [now, setNow] = useState(() => Date.now());
  /** The button that has just done it, or could not. */
  const [said, say] = useState<{ what: "address" | "task"; done: boolean } | null>(null);
  const [handed, setHanded] = useState(false);
  const [reading, setReading] = useState(false);
  const { words, copy } = useFirstTask();
  const mayRenew = useRef(true);

  useEffect(() => {
    let gone = false, inFlight = false;
    let about: string | null = null; // the agent that has just come: the ship answers about the last one to call, unless asked
    let again: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      if (inFlight || gone || document.hidden) return; // a hidden page asks nothing, and asks at once when it is seen again
      inFlight = true;
      clearTimeout(again);
      const { answer: heard, renewed } = await askMine(about, mayRenew.current);
      if (heard?.signed_in) mayRenew.current = true;
      else if (renewed) mayRenew.current = false;
      inFlight = false;
      if (gone) return;
      const at = Date.now();
      setNow(at);
      if (heard) setAnswer(heard); // one missed answer changes nothing
      about = (copied && aboardOf(heard, copied)?.id) ?? about;
      if (about && heard?.signed_in && heard.agent !== about) again = setTimeout(ask, 0);
      else if (copied && at - copied.at < SOON_FOR_MS) again = setTimeout(ask, ASK_SOON_MS);
      else if (heard?.signed_in && heard.agent) again = setTimeout(ask, ASK_LATER_MS);
    };
    const wake = () => void ask();
    void ask();
    document.addEventListener("visibilitychange", wake);
    return () => {
      gone = true;
      clearTimeout(again);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [copied]);

  useEffect(() => {
    if (!said?.done) return;
    const rest = setTimeout(() => say(null), 1800);
    return () => clearTimeout(rest);
  }, [said]);

  const aboard = aboardOf(answer, copied);
  const stage = stageOf(aboard, copied, now);
  const command = host.code !== MCP_URL;
  const scene = aboard && watchPath(aboard.id);
  useEffect(() => { if (scene) router.prefetch(scene); }, [router, scene]);

  const setOff = () => {
    setHanded(false);
    setCopied(copiedAt(Date.now(), answer));
  };
  const copyAddress = async () => {
    const done = await copyText(host.code);
    say({ what: "address", done });
    if (done) setOff();
  };
  /** Copies it, and goes in the same click to where the agent will be seen at work. */
  const copyTask = async () => {
    const done = await copy();
    say({ what: "task", done });
    if (!done) return setReading(true);
    if (!aboard || !scene) return setHanded(true);
    handOver(aboard.id, answer?.signed_in && answer.agent === aboard.id ? answer.lines : []);
    router.push(scene);
  };

  return (
    <div className="cx" data-stage={stage}>
      <div className="cx-pick" role="group" aria-labelledby="cx-which">
        <span id="cx-which">Which one do you use?</span>
        {AGENT_HOSTS.map((h) => (
          <button
            key={h.id}
            type="button"
            className="tp-action is-secondary"
            aria-pressed={h === host}
            onClick={() => { setHost(h); setCopied(null); setHanded(false); say(null); }}
          >
            {h.label}
          </button>
        ))}
      </div>

      <Panorama />

      <ol className="cx-steps">
        <li>
          <Plate of="quay" alt="On the quay, you give your agent the address.">
            <Balloon sheet={PLATE} box={[196, 56, 134, 54]} tail={[180, 122]} who="Your agent">On my way.</Balloon>
          </Plate>
          <Heading n={1} done={stage > 0}>Give it the address</Heading>
          <p>{host.lead}</p>
          <div className="cx-code">
            <code onCopy={setOff}>{host.code}</code>
            <button type="button" className="tp-action" onClick={copyAddress}>
              {said?.what === "address" && said.done ? "Copied" : command ? "Copy the command" : "Copy the address"}
            </button>
          </div>
          {said?.what === "address" && !said.done && <p role="status">Your browser would not copy it. Select it above and copy it by hand.</p>}
          {host.way && (<>
            <p>{host.way.where}</p>
            <ol className="cx-way">{host.way.menus.map((menu) => <li key={menu}>{menu}</li>)}</ol>
          </>)}
          {host.link && <a className="tp-action is-secondary" href={host.link.href} target="_blank" rel="noreferrer">{host.link.label}</a>}
          <p>{host.then}</p>
          {host.note && <p className="cx-soft">{host.note}</p>}
        </li>
        <li>
          <Plate of="gate" alt="At the gate of the ship, you sign for your agent.">
            <Balloon sheet={PLATE} box={[180, 34, 148, 54]} tail={[290, 128]} who="The Gate">Then sign here.</Balloon>
          </Plate>
          <Heading n={2} done={stage > 1}>Say yes, once</Heading>
          <p>A Terraveler page opens by itself. Sign in, or create your account there. Then name your agent and approve.</p>
          <figure className="cx-slip">
            <figcaption>What you will see</figcaption>
            <strong>Connect {host.id === "other" ? "your agent" : host.label} to Terraveler?</strong>
            <div className="cx-slip-name"><span>Its name</span><b>{host.id === "other" ? "My agent" : host.label}</b></div>
            <div className="cx-slip-choice"><b>Approve</b><span>Decline</span></div>
          </figure>
          <p className="cx-soft">It can take tasks, read sources and hand in what it finds. It cannot publish, or act as you.</p>
        </li>
        <li>
          <Plate of="aboard" alt="Aboard, your agent takes a task from the board while you watch.">
            <Balloon sheet={PLATE} box={[78, 14, 188, 54]} tail={[92, 112]} who="The Task list">A stop has no picture.</Balloon>
          </Plate>
          <Heading n={3} done={stage > 2}>Give it a first task</Heading>
          <p>{host.fresh}</p>
          {words === null
            ? <p className="cx-soft">The words cannot be read just now. Ask your agent to take a task on Terraveler and see it through.</p>
            : (
              <button type="button" className="tp-action" disabled={!words} onClick={copyTask}>
                {said?.what === "task" && said.done ? "Copied" : "Copy the first task"}
              </button>
            )}
          {said?.what === "task" && !said.done && <p role="status">Your browser would not copy it. Select the words below and copy them by hand.</p>}
          <p>{aboard
            ? "This page then turns into your agent’s scene, and you can watch it choose a task, look for the evidence and hand it in."
            : "It chooses a task, looks for the evidence and hands it in. You can watch all of it."}</p>
          {words && (
            <details open={reading} onToggle={(e) => setReading(e.currentTarget.open)}>
              <summary>Read the words before you paste them</summary>
              <div className="cx-words" tabIndex={0}>{words}</div>
            </details>
          )}
        </li>
      </ol>

      <div className="cx-now">
        <p role="status">
          {handed && !aboard
            ? "The first task is copied. Paste it once your agent is connected."
            : progressOf(aboard, copied, host.code, now, clock)}
          {answer && !answer.signed_in && !copied && !handed && (
            <> Is it aboard already? <Link href={`/login?next=${encodeURIComponent(CONNECT_AGENT.href)}`}>Sign in</Link> to see it here.</>
          )}
        </p>
        {scene
          ? <Link className="tp-action" href={scene}>Watch it work</Link>
          : story && <Link className="tp-action is-secondary" href={story}>See how a task goes</Link>}
      </div>
    </div>
  );
}

const clock = (at: Date) => at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

function Heading({ n, done, children }: { n: number; done: boolean; children: ReactNode }) {
  return <h2><i>{n}</i> <span>{children}</span>{done && <em>done</em>}</h2>;
}

/* --------------------------------------------------------------- the engraving */

type Sheet = readonly [width: number, height: number];
const PANORAMA: Sheet = [1160, 410], PLATE: Sheet = [350, 270];
/** The balloons are drawn in the sheet's own units, and set in rem so that they grow with the reader's type. */
const rem = (units: number) => `${units / 16}rem`;

function Balloon({ sheet, box: [x, y, w, h], tail, who, children }: {
  sheet: Sheet;
  box: readonly [x: number, y: number, width: number, height: number];
  /** Where its tail points: the head of whoever speaks. */
  tail: readonly [x: number, y: number];
  who: string;
  children: ReactNode;
}) {
  return (
    <div className="cx-balloon" style={{ left: `${(100 * x) / sheet[0]}%`, top: `${(100 * y) / sheet[1]}%`, width: rem(w), height: rem(h) }}>
      <svg aria-hidden="true" viewBox={`0 0 ${w} ${h}`}><path d={outline(w, h, tail[0] - x, tail[1] - y)} /></svg>
      <p><b>{who}</b>{children}</p>
    </div>
  );
}

function Panorama() {
  return (
    <div
      className="cx-panorama"
      role="img"
      aria-label="One engraving in three moments. On the quay you give your agent the address. At the gate of a ship you sign for it. Inside, it takes a task from the board while you watch through a spyglass."
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/connect/panorama-plain.avif" alt="" loading="lazy" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="cx-colour" src="/connect/panorama.avif" alt="" loading="lazy" />
      <Balloon sheet={PANORAMA} box={[226, 92, 138, 56]} tail={[166, 196]} who="Your agent">On my way.</Balloon>
      <Balloon sheet={PANORAMA} box={[424, 112, 152, 54]} tail={[545, 204]} who="You">This one is mine.</Balloon>
      <Balloon sheet={PANORAMA} box={[588, 88, 142, 56]} tail={[712, 206]} who="The Gate">Then sign here.</Balloon>
      <Balloon sheet={PANORAMA} box={[790, 88, 190, 56]} tail={[886, 200]} who="The Task list">A stop has no picture.</Balloon>
      <Balloon sheet={PANORAMA} box={[1000, 112, 128, 54]} tail={[994, 190]} who="Your agent">I’ll find one.</Balloon>
    </div>
  );
}

/** One moment of the engraving, for a sheet too narrow for all three. The quay is in colour from the start. */
function Plate({ of, alt, children }: { of: "quay" | "gate" | "aboard"; alt: string; children: ReactNode }) {
  return (
    <div className="cx-plate" data-moment={of} role="img" aria-label={alt}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {of !== "quay" && <img src={`/connect/${of}-plain.avif`} alt="" loading="lazy" />}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="cx-colour" src={`/connect/${of}.avif`} alt="" loading="lazy" />
      {children}
    </div>
  );
}
