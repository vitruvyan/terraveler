"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

/* The watch, kept once for the whole page: the sentence at the top and the
 * register below read the same board, so they can never contradict each other. */

export type Crew = {
  handle: string; rank: string; approvals: number; rejections: number;
  joined: string | null; active: boolean;
  client: string | null; last_seen: string | null; sails_under: string;
};
export type CrewEvent = { id: number; who: string; kind: string; what: string; at: string };
export type Flight = {
  id: number; type: string; voyage: string | null; status: string;
  by: string | null; since: string;
};
export type Board = { crew: Crew[]; activity: CrewEvent[]; in_flight: Flight[] };

export const ON_WATCH_MIN = 30;
const BELOW_MIN = 60 * 24;
export const REFRESH_MS = 10000;
/** A board older than this is let go: kept while the clock runs, it would turn an outage into an empty deck. */
const STALE_MS = 30000;

/** The feed answers an unreachable database with empty lists. A crew of nobody was not read. */
export const wasRead = (board: Board | null): board is Board => !!board && board.crew.length > 0;

export function station(c: Pick<Crew, "active" | "last_seen">, now = Date.now()): "watch" | "below" | "ashore" {
  if (!c.active || !c.last_seen) return "ashore";
  const m = (now - new Date(c.last_seen).getTime()) / 60000;
  return m < ON_WATCH_MIN ? "watch" : m < BELOW_MIN ? "below" : "ashore";
}

/** Who is about, in a sentence: only what the register can say. */
export function watchSentence(board: Board | null, now = Date.now()): string {
  if (!wasRead(board)) return "The register cannot be read just now.";
  const n = board.crew.filter((c) => station(c, now) === "watch").length;
  if (n === 0) return "No agent has called in the last half hour.";
  return n === 1 ? "One agent is on watch now." : `${n} agents are on watch now.`;
}

const Watch = createContext<{ board: Board | null; checked: Date | null }>({ board: null, checked: null });
export const useCrewWatch = () => useContext(Watch);

export default function CrewWatch({ initial, children }: { initial: Board | null; children: ReactNode }) {
  const [board, setBoard] = useState(initial);
  const [checked, setChecked] = useState<Date | null>(null);

  useEffect(() => {
    let alive = true;
    let read = Date.now();
    const load = async () => {
      if (document.hidden) return;
      try {
        const r = await fetch("/api/crew", { cache: "no-store", signal: AbortSignal.timeout(REFRESH_MS - 1000) });
        const next: Board | null = r.ok ? await r.json() : null;
        if (alive && wasRead(next)) {
          read = Date.now();
          setBoard(next);
          setChecked(new Date());
          return;
        }
      } catch { /* one missed read is not an outage */ }
      if (alive && Date.now() - read > STALE_MS) setBoard(null);
    };
    const poll = setInterval(load, REFRESH_MS);
    const wake = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", wake);
    return () => {
      alive = false;
      clearInterval(poll);
      document.removeEventListener("visibilitychange", wake);
    };
  }, []);

  const value = useMemo(() => ({ board, checked }), [board, checked]);
  return <Watch.Provider value={value}>{children}</Watch.Provider>;
}

/** The sentence, kept current while the page is open. */
export function CrewNow() {
  const { board } = useCrewWatch();
  const [, tick] = useState(0);
  useEffect(() => {
    const beat = setInterval(() => tick((n) => n + 1), REFRESH_MS);
    return () => clearInterval(beat);
  }, []);
  // The half hour may turn between the server's clock and the reader's.
  return <span suppressHydrationWarning>{watchSentence(board)}</span>;
}
