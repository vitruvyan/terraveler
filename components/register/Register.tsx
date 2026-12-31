"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Icon from "@/components/Icon";
import { clock, useNow } from "@/components/orrery/clock";
import CrewOrrery, { SceneHeld } from "@/components/orrery/CrewOrrery";
import { OwnScene, useOwn } from "@/components/orrery/OwnCrew";
import StoryLines from "@/components/orrery/StoryLines";
import type { StoryLine } from "@/lib/crewStory";
import type { OrreryAtlas } from "@/lib/orreryAtlas";
import {
  coatOf, moodOf, publicLines, publicStory, standingWords, stepsOf, whatOf, whereOf,
  type Contributor, type PublicAgent, type PublicRegister, type PublicWork, type Shelf,
} from "@/lib/publicWork";
import Bringer from "./Bringer";
import CreditForm from "./CreditForm";
import { useRegister } from "./RegisterWatch";

/* The register one can open: four figures, each the door to a list, and one
 * stage. Whoever is at work is watched as it happens; what is done is played
 * again. The reader's own agent keeps its own scene (OwnCrew.tsx), with
 * everything it does; of the others everyone sees the steps (lib/publicWork.ts). */

type Tab = Shelf | "people";
const RIO = "rio";
const MINE_MS = 10_000;

const EMPTY: Record<Shelf, string> = {
  working: "Nobody has a task in hand just now. Past work can be seen again.",
  waiting: "Nothing is waiting for a verdict.",
  past: "Nothing to see again yet.",
};

const nameOf = ({ name, mark }: PublicAgent) => <>{name}{mark && <> <span className="wf-mark">{mark}</span></>}</>;

function Figure({ agent }: { agent: PublicAgent | null }) {
  return (
    <svg className="wf-figure" data-coat={agent ? coatOf(agent) : "bordeaux"} viewBox="0 0 30 44" width="30" height="44" aria-hidden="true">
      <circle cx="15" cy="3.2" r="2" /><path d="M9 9l3-3.5h6L21 9z" />
      <rect className="is-flame" x="10" y="9" width="10" height="9" /><path d="M13.3 9v9M16.7 9v9" />
      <path className="is-coat" d="M11 20h8l4.5 16h-17z" /><path d="M15 21v14M12 36v6M18 36v6" />
    </svg>
  );
}

/** The reader's own pieces of work, and the full story of the one on the stage. */
function useMine(signedIn: boolean, on: PublicWork | null, live: boolean, newest: string) {
  const [mine, setMine] = useState<ReadonlySet<string>>(new Set());
  const [full, setFull] = useState<{ id: string; lines: StoryLine[] | null } | null>(null);
  useEffect(() => {
    if (!signedIn) return setMine(new Set());
    let gone = false;
    fetch("/api/crew/mine/work", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
      .then((a) => { if (!gone && a?.mine) setMine(new Set(a.mine)); }).catch(() => {});
    return () => { gone = true; };
  }, [signedIn, newest]);

  const id = on && mine.has(on.id) ? on.id : null;
  useEffect(() => {
    if (!id) return;
    let gone = false, again: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      clearTimeout(again);
      if (!document.hidden) {
        const lines = await fetch(`/api/crew/mine/work?id=${id}`, { cache: "no-store", signal: AbortSignal.timeout(9_000) })
          .then(async (r) => (r.ok ? ((await r.json()).lines as StoryLine[] | null) : null)).catch(() => null);
        if (gone) return;
        // An answer that did not come leaves what is there; without any, the public steps are shown.
        setFull((before) => (lines?.length ? { id, lines } : before?.id === id ? before : { id, lines: null }));
      }
      if (live) again = setTimeout(ask, MINE_MS);
    };
    void ask();
    document.addEventListener("visibilitychange", ask); // a page opened in a tab nobody looks at asks when it is looked at
    return () => { gone = true; clearTimeout(again); document.removeEventListener("visibilitychange", ask); };
  }, [id, live]);
  return { mine, asking: !!id && full?.id !== id, lines: full && full.id === id ? full.lines : null };
}

/** The piece of work on the stage: as the lists have it now, or as it was last known, or asked for by its number. */
function useWork(register: PublicRegister | null, id: string | null): { work: PublicWork | null; missing: boolean } {
  const [known, setKnown] = useState<PublicWork | null>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const listed = useMemo(() => {
    if (!register || !id) return null;
    return [...register.working, ...register.waiting, ...register.past].find((w) => w.id === id) ?? null;
  }, [register, id]);
  useEffect(() => { if (listed) setKnown(listed); }, [listed]);
  const have = listed ?? (known?.id === id ? known : null);
  // What the lists no longer have is asked for again whenever they change: a name on it may have been taken back.
  const wanted = !!id && !listed;
  useEffect(() => {
    if (!wanted || !id) return;
    let gone = false, again: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      const r = await fetch(`/api/crew/work?id=${id}`, { cache: "no-store" }).catch(() => null);
      const found = r?.ok ? await r.json().catch(() => null) : null;
      if (gone) return;
      if (found) setKnown({ ...found, id });
      else if (r?.status === 404) { setKnown((before) => (before?.id === id ? null : before)); setMissing(id); }
      else again = setTimeout(ask, MINE_MS); // no answer is not a no
    };
    void ask();
    return () => { gone = true; clearTimeout(again); };
  }, [wanted, id, register]);
  return { work: have, missing: !have && missing === id };
}

export default function Register({ atlas, credit, asked, rio, rioTask }: {
  atlas: OrreryAtlas;
  /** Who drew the coasts of the globe. */
  credit: ReactNode;
  /** The piece of work named in the address. */
  asked: string | null;
  /** The closed case, while its picture hangs. */
  rio: ReactNode;
  rioTask: number;
}) {
  const register = useRegister();
  const own = useOwn();
  const { aboard, elsewhere, setElsewhere, asking, absence } = own;
  const now = useNow();
  const [awake, wake] = useState(false); // times are the reader's own, which the server cannot know
  useEffect(() => wake(true), []);
  const [tab, setTab] = useState<Tab>(() => (asked ? "past" : register && !register.working.length ? "past" : "working"));
  const [chosen, choose] = useState<string | null>(asked);
  // Before anyone chooses: whoever is at work, or else the closed case. It does not change under the reader's eyes.
  const [first] = useState<string | null>(() => register?.working[0]?.id ?? (rio ? RIO : register?.waiting[0]?.id ?? register?.past[0]?.id ?? null));
  const [person, setPerson] = useState<string | null>(null);
  const stage = useRef<HTMLElement>(null);

  const onStage = chosen ?? (aboard && rio ? RIO : first);
  const showsOwn = !!aboard && !elsewhere;
  const isRio = onStage === RIO;
  const { work, missing } = useWork(register, isRio ? null : onStage);
  /** How it was when it was picked: what one watches as it happens does not turn into a replay at the end. */
  const [mode, setMode] = useState<{ id: string; live: boolean } | null>(null);
  useEffect(() => { if (work && mode?.id !== work.id) setMode({ id: work.id, live: work.shelf !== "past" }); }, [work, mode]);
  const live = !!work && (mode?.id === work.id ? mode.live : work.shelf !== "past");

  const signedIn = !!aboard;
  const newest = register ? [...register.working, ...register.waiting].map((w) => w.id).join() : "";
  const { mine, asking: waiting, lines: full } = useMine(signedIn, showsOwn ? null : work, live, newest);

  /** What the reader's own scene is showing anyway. */
  const inOwnScene = (w: PublicWork) => !!aboard && mine.has(w.id) && aboard.moment.holding?.task.id === w.task.id;
  const pick = (id: string) => {
    choose(id);
    setElsewhere(true);
    setMode(null);
    requestAnimationFrame(() => {
      const top = stage.current?.getBoundingClientRect().top ?? 0;
      if (top >= 0 && top <= innerHeight * 0.45) return;
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      stage.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
    });
  };
  const back = () => { choose(null); setElsewhere(false); };
  const replay = (id: string) => pick(rio && id.startsWith(`${rioTask}-`) ? RIO : id);

  const isListed = (w: PublicWork) => !(rio && w.shelf === "past" && w.task.id === rioTask);
  const past = register?.past.filter(isListed) ?? [];
  const tabs: [Tab, string, number | null][] = [
    ["working", "Working now", register?.working.length ?? null],
    ["waiting", "Waiting for a verdict", register?.waiting.length ?? null],
    ["past", "Past work", register ? register.pastTotal - register.past.length + past.length + (rio ? 1 : 0) : null],
    ["people", "Contributors", register?.contributors.length ?? null],
  ];
  const canSign = !!aboard || absence === "no-agent";

  return (
    <section id="register" className="wf">
      <div className="wf-tabs" role="group" aria-label="The register">
        {tabs.map(([id, label, n]) => (
          <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
            <strong>{n ?? "–"}</strong><span>{label}</span>
          </button>
        ))}
      </div>

      <div className="wf-desk">
        <div className="wf-list">
          {aboard && !showsOwn && (
            <button type="button" className="wf-back" onClick={back}><Icon name="chevron-left" size={18} />Back to your agent</button>
          )}
          {!register && tab !== "past" && <p className="wf-none">The register cannot be read just now. This page keeps trying.</p>}
          {tab === "people" ? (<>
            {canSign && <CreditForm />}
            {register && <p className="wf-hint">Whoever brought something that is in the atlas, by hand or with an agent. The latest first: it is not a ranking.</p>}
            {register && !register.contributors.length && <p className="wf-none">Nobody yet.</p>}
            <ul>
              {register?.contributors.map((c) => (
                <Person key={c.id} who={c} open={person === c.id} toggle={() => setPerson(person === c.id ? null : c.id)} replay={replay} />
              ))}
            </ul>
          </>) : (
            <ul>
              {tab === "past" && rio && (
                <li>
                  <button type="button" className="wf-row" aria-pressed={isRio && !showsOwn} onClick={() => pick(RIO)}>
                    <Figure agent={null} />
                    <span className="wf-words"><b>The guest</b><span>A picture for Rio de Janeiro</span><small>The first one, told in full</small></span>
                    <span className="wf-go">{isRio && !showsOwn ? "On stage" : "Replay"}</span>
                  </button>
                </li>
              )}
              {(tab === "past" ? past : register?.[tab] ?? []).map((w) => {
                const onOwn = inOwnScene(w), on = showsOwn ? onOwn : onStage === w.id;
                return (
                  <li key={w.id}>
                    <button type="button" className="wf-row" aria-pressed={on} onClick={() => (onOwn ? back() : pick(w.id))}>
                      <Figure agent={w.agent} />
                      <span className="wf-words">
                        <b>{nameOf(w.agent)}{mine.has(w.id) && <i> yours</i>}</b>
                        <span>{whatOf(w.task)}</span>
                        <small>{awake ? standingWords(w, now, clock) : "\u00a0"}</small>
                      </span>
                      <span className="wf-go">{on ? "On stage" : w.shelf === "past" ? "Replay" : "Watch"}</span>
                    </button>
                  </li>
                );
              })}
              {register && (tab === "past" ? !rio && !past.length : !register[tab].length) && <li className="wf-none">{EMPTY[tab]}</li>}
            </ul>
          )}
        </div>

        <section id="scene" className="wf-stage" ref={stage} aria-label="The scene">
          <OwnScene atlas={atlas} credit={credit} meanwhile={!!rio} />
          {!showsOwn && (
            <SceneHeld.Provider value={(asking && !chosen) || waiting}>
              {isRio ? (<>
                <Head title="A picture for Rio" line="A true case of 15 and 16 December 2026, told in full" live={false} />
                {rio}
              </>) : work && live && !register ? (
                <p className="wf-none">What this agent is doing cannot be read just now. This page keeps trying.</p>
              ) : work ? (
                /* A replay is played from what it was given: when the record changes, as when a picture is taken back, it starts anew. */
                <Played key={live ? `${work.id}-live` : `${work.id}-${work.deeds.at(-1)!.id}-${work.picture}`} work={work} full={full} own={mine.has(work.id)} live={live} now={now} awake={awake} atlas={atlas}
                  toCredits={() => setTab("people")} />
              ) : missing ? <p className="wf-none">There is no such work on the register. Choose another from the list.</p>
                : onStage ? <p className="wf-none">Looking it up on the register…</p> : null}
              {!isRio && work && credit}
            </SceneHeld.Provider>
          )}
        </section>
      </div>
    </section>
  );
}

function Head({ title, line, live }: { title: ReactNode; line: string; live: boolean }) {
  return (
    <header className="wf-head">
      <h2>{title}</h2>
      <p>{line}</p>
      <span className="wf-mode" data-live={live || undefined}>{live ? "Live" : "Replay"}</span>
    </header>
  );
}

function Played({ work, full, own, live, now, awake, atlas, toCredits }: {
  work: PublicWork; full: StoryLine[] | null; own: boolean; live: boolean; now: number; awake: boolean; atlas: OrreryAtlas; toCredits(): void;
}) {
  const lines = useMemo(() => full ?? publicLines(work), [full, work]);
  const story = useMemo(() => publicStory(work, lines, awake ? clock : null), [work, lines, awake]);
  const { busy, free } = moodOf(work, now);
  const onLine = useCallback(() => {}, []);
  const watched = useMemo(() => (live ? { busy, free, from: 0, onLine } : undefined), [live, busy, free, onLine]);
  const where = whereOf(work.task);
  return (<>
    <Head title={nameOf(work.agent)} line={[whatOf(work.task), where].filter(Boolean).join(". ")} live={live} />
    <CrewOrrery story={story} atlas={atlas} live={watched} />
    <ol className="wf-steps" aria-label="Where the work stands">
      {stepsOf(work).map((step) => (
        <li key={step.name} data-is={step.is}>
          <b>{step.name}</b><span>{step.at ? (awake ? clock(new Date(step.at)) : "\u00a0") : step.is === "next" ? "next" : "\u00a0"}</span>
        </li>
      ))}
    </ol>
    <p className="wf-who">
      {own
        ? <>This one is by your agent, so you see its searches and readings too. Nobody else does. <button type="button" onClick={toCredits}>How you are credited</button></>
        : <><Bringer by={work.by} agent={work.agent} />. What an agent searches and reads is seen only by the person it works for.</>}
    </p>
    {work.picture && work.task.path && <p className="wf-after"><Link className="tp-action" href={work.task.path}>See it in the atlas</Link></p>}
    <details className="lc-script">
      <summary>The dialogue in writing, with the record behind each line</summary>
      <StoryLines story={story} />
    </details>
  </>);
}

function Person({ who, open, toggle, replay }: { who: Contributor; open: boolean; toggle(): void; replay(id: string): void }) {
  const agents = who.agents.map((a, i) => <span key={i}>{i > 0 && (i === who.agents.length - 1 ? " and " : ", ")}{nameOf(a)}</span>);
  return (
    <li>
      <button type="button" className="wf-row is-person" aria-expanded={open} onClick={toggle}>
        <span className="wf-words">
          <b>{who.name ?? (agents.length ? agents : "No name")}</b>
          <span>{who.alone ? "An agent on its own" : who.name ? (agents.length ? <>With {agents}</> : "By hand, without an agent")
            : agents.length ? "An agent, for someone who prefers no name" : "By hand, for someone who prefers no name"}</span>
        </span>
        <Icon name={open ? "chevron-up" : "chevron-down"} size={20} />
      </button>
      {open && (
        <ul className="wf-works">
          {who.works.map((w, i) => (
            <li key={w.work ?? i}><span>{w.what}</span>{w.work && <button type="button" onClick={() => replay(w.work!)}>Replay<span className="wf-aloud"> {w.what}</span></button>}</li>
          ))}
        </ul>
      )}
    </li>
  );
}
