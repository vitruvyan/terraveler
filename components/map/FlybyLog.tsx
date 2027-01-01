"use client";

import Icon from "@/components/Icon";
import type { Flyby, Moment } from "@/lib/flybys";
import { formatKm, MOONS } from "@/lib/moon-ephemeris";
import type { PlanetName } from "@/lib/planet-ephemeris";
import { nameOf } from "@/lib/solar-bodies";

/**
 * A flyby as the log of its stage tells it: the way in, and once inside, the
 * figures of the hour and the moments to stop at. The stage's own account, its
 * quotation and its source stand round it, because that is what is being told.
 */

const utc = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
const DAY = utc({ day: "numeric", month: "long" });
const CLOCK = utc({ hour: "2-digit", minute: "2-digit" });
const WHOLE = utc({ day: "numeric", month: "short", year: "numeric" });

export const flybyClock = (t: number) => `${WHOLE.format(t)}, ${CLOCK.format(t)}`;

export function momentName(m: Moment, planet: PlanetName): string {
  if (m.moon) return `Nearest ${MOONS[m.moon].name}`;
  return m.rings ? "Through the plane of the rings" : `Nearest ${nameOf(planet)}`;
}

export function FlybyDoor({ body, onOpen }: { body: string; onOpen: () => void }) {
  return (
    <button type="button" className="flyby-door" onClick={onOpen}>
      <Icon name="voyager" size={22} />
      <span>
        <strong>Fly past {body}</strong>
        Hour by hour, on the true path
      </span>
      <Icon name="stage-next" size={16} />
    </button>
  );
}

export function FlybyLog({
  flyby,
  t,
  onMoment,
  onLeave,
}: {
  flyby: Flyby;
  t: number;
  onMoment: (t: number) => void;
  onLeave: () => void;
}) {
  const planet = nameOf(flyby.planet);
  const speed = flyby.speedsAt(t);
  const [came, left] = [flyby.speedsAt(flyby.start).sun, flyby.speedsAt(flyby.end).sun];
  /** The last one reached; the list says how far the night has gone. */
  const reached = flyby.moments.findLast((m) => m.t <= t + 30_000);
  let day = "";
  return (
    <section className="flyby-log" aria-label={`The flyby of ${planet}`}>
      <div className="instruments">
        <div>
          <span>From {planet}’s centre</span>
          <strong>{formatKm(Math.hypot(...flyby.craftAt(t)))}</strong>
        </div>
        <div>
          <span>Speed past {planet}</span>
          <strong>{speed.planet.toFixed(1)} km/s</strong>
        </div>
        <div>
          <span>Speed round the Sun</span>
          <strong>{speed.sun.toFixed(1)} km/s</strong>
        </div>
      </div>
      <p>
        Round the Sun the craft went at {came.toFixed(1)} km/s on {DAY.format(flyby.start)} and at{" "}
        {left.toFixed(1)} on {DAY.format(flyby.end)}. {planet}’s pull turned its path and{" "}
        {left > came ? "carried it along, and the gain cost no fuel." : "this time held it back."}
      </p>
      <ol className="flyby-moments">
        {flyby.moments.map((m) => {
          const on = DAY.format(m.t);
          const first = on !== day;
          day = on;
          return (
            <li key={m.t}>
              {first && <h3>{on}</h3>}
              <button
                type="button"
                data-past={m.t <= t + 30_000 ? "" : undefined}
                aria-current={m === reached ? "step" : undefined}
                onClick={() => onMoment(m.t)}
              >
                <time dateTime={new Date(m.t).toISOString()}>{CLOCK.format(m.t)}</time>
                <span>{momentName(m, flyby.planet)}</span>
                {!m.rings && <span className="flyby-km">{formatKm(m.km)}</span>}
              </button>
            </li>
          );
        })}
      </ol>
      <button type="button" className="flyby-leave" onClick={onLeave}>
        <Icon name="stage-prev" size={16} />
        Back to the voyage
      </button>
    </section>
  );
}
