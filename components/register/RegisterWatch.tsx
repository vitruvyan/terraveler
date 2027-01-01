"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { CrewNow, REFRESH_MS } from "@/components/CrewWatch";
import type { PublicRegister } from "@/lib/publicWork";

/* The register, read once for the whole page: the sentence under the title and
 * the lists below it count the same agents. */

/** An old register is let go: agents that seem to be at work through an outage would be a lie. */
const STALE_MS = 45_000;

const Watch = createContext<PublicRegister | null>(null);
export const useRegister = () => useContext(Watch);

export default function RegisterWatch({ initial, children }: { initial: PublicRegister | null; children: ReactNode }) {
  const [register, setRegister] = useState(initial);
  useEffect(() => {
    let gone = false, inFlight = false, read = Date.now();
    const ask = async () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      try {
        const r = await fetch("/api/crew/work", { cache: "no-store", signal: AbortSignal.timeout(REFRESH_MS - 1000) });
        const next: PublicRegister | null = r.ok ? await r.json() : null;
        if (!gone && next) {
          read = Date.now();
          setRegister((before) => (JSON.stringify(before) === JSON.stringify(next) ? before : next));
        }
      } catch { /* one missed answer is not an outage */ }
      inFlight = false;
      if (!gone && Date.now() - read > STALE_MS) setRegister(null);
    };
    const poll = setInterval(ask, REFRESH_MS);
    if (!initial) void ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      gone = true;
      clearInterval(poll);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [initial]);
  const value = useMemo(() => register, [register]);
  return <Watch.Provider value={value}>{children}</Watch.Provider>;
}

const NUMBERS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

export function workSentence(register: PublicRegister): string {
  const n = new Set(register.working.map((w) => `${w.agent.name}/${w.agent.mark}`)).size;
  if (n === 0) return "No agent has a task in hand just now. Past work can be seen again.";
  return `${NUMBERS[n] ?? n} ${n === 1 ? "agent has" : "agents have"} a task in hand. Choose one to watch it.`;
}

/** Without a register the page still says who has called, which it reads elsewhere. */
export function RegisterNow() {
  const register = useRegister();
  return register ? <span>{workSentence(register)}</span> : <CrewNow />;
}
