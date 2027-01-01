"use client";

import { useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import Icon from "@/components/Icon";
import { DAY } from "@/lib/voyage-motion";
import { FIRST_DAY, LAST_DAY } from "@/lib/solar-ephemeris";

/** The middle of the day, so that no time zone turns it into another. */
const noon = (year: number, dayOfYear = 0) => Date.UTC(year, 0, 1, 12) + dayOfYear * DAY;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const inRange = (t: number) => t >= FIRST_DAY && t < LAST_DAY + DAY;
const daysIn = (year: number) => Math.round((Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY);

/**
 * The day on the neutral solar map. It stands where a voyage has its timeline
 * and is made of the same things, but a voyage has a beginning and an end and
 * the sky has neither: so it is a date, and the year that date falls in.
 *
 * The rule is one year long and not two and a half centuries, which would put
 * five months under every pixel: this way a hand can turn the planets slowly.
 */
export default function SkyBar({
  barRef,
  t,
  onDay,
  onToday,
  today,
  playing,
  onTogglePlay,
  pace,
  head,
}: {
  barRef: RefObject<HTMLDivElement | null>;
  t: number;
  onDay: (t: number) => void;
  onToday: () => void;
  /** The map already shows today. */
  today: boolean;
  playing: boolean;
  onTogglePlay: () => void;
  /** How fast the clock runs when it runs, in words. */
  pace: string;
  /** On a phone the map's switches stand at the head of the bar. */
  head?: ReactNode;
}) {
  /* A date is typed a figure at a time, and "1" is not yet a year. What is being
     written stays as it is until it names a day the map can show. */
  const [draft, setDraft] = useState<string | null>(null);
  const year = new Date(t).getUTCFullYear();
  const dayOfYear = Math.floor((t - Date.UTC(year, 0, 1)) / DAY);
  const last = daysIn(year) - 1;
  const toYear = (y: number) => onDay(noon(y, Math.min(dayOfYear, daysIn(y) - 1)));

  return (
    <div className="transport-bar" ref={barRef}>
      {head && <div className="tb-head">{head}</div>}
      <button type="button" className="play-btn" onClick={onTogglePlay} aria-label={playing ? "Stop the clock" : "Run the clock"}>
        <Icon name={playing ? "pause" : "play"} size={17} />
      </button>
      <div className="sky-date">
        <input
          type="date"
          aria-label="Day on the map"
          min={iso(FIRST_DAY)}
          max={iso(LAST_DAY)}
          value={draft ?? iso(t)}
          onChange={(e) => {
            const at = Date.parse(`${e.target.value}T12:00:00Z`);
            if (inRange(at)) {
              setDraft(null);
              onDay(at);
            } else setDraft(e.target.value);
          }}
          onBlur={() => setDraft(null)}
        />
        <span className="tb-place">{pace}</span>
      </div>
      <button type="button" className="sky-today" onClick={onToday} disabled={today}>
        Today
      </button>
      <div className="sky-year" role="group" aria-label={`The year ${year}`}>
        <button type="button" aria-label="A year earlier" disabled={!inRange(noon(year - 1))} onClick={() => toYear(year - 1)}>
          <Icon name="chevron-left" size={16} />
        </button>
        <div className="sky-year-track">
          <input
            type="range"
            className="scrubber"
            min={0}
            max={last}
            step={1}
            value={dayOfYear}
            aria-label="Day of the year"
            aria-valuetext={new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(t)}
            style={{ "--done": `${(dayOfYear / last) * 100}%` } as CSSProperties}
            onChange={(e) => onDay(noon(year, Number(e.target.value)))}
          />
          <div className="sky-months" aria-hidden="true">
            <span>Jan {year}</span>
            <span>Dec</span>
          </div>
        </div>
        <button type="button" aria-label="A year later" disabled={!inRange(noon(year + 1))} onClick={() => toYear(year + 1)}>
          <Icon name="chevron-right" size={16} />
        </button>
      </div>
    </div>
  );
}
