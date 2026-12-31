"use client";

import { useEffect, useState } from "react";

/** A moment in the reader's own time, with the day when it is not today's. */
export function clock(at: Date): string {
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === new Date().toDateString()
    ? time
    : `${at.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${time}`;
}

/** Where things stand moves with the clock as well as with the record. */
export function useNow(every = 10_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const beat = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(beat);
  }, [every]);
  return now;
}
