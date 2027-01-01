"use client";

import Icon from "@/components/Icon";
import { isMoon, moonPlaced, MOONS, moonsOf } from "@/lib/moon-ephemeris";
import { factsOf, nameOf, type Door, type Place } from "@/lib/solar-bodies";
import { isPlanetName } from "@/lib/solar-ephemeris";

/**
 * What a body is, in a handful of figures, and then the doors: the voyages that
 * went there. The map never draws them by itself. The reader opens one, and the
 * map that comes up is that voyage's.
 */
export default function BodyCard({
  at,
  t,
  doors,
  onPick,
}: {
  at: Place;
  t: number;
  doors: Door[];
  onPick: (at: Place) => void;
}) {
  const moons = isPlanetName(at) ? moonsOf(at) : [];
  return (
    <div className="body-card">
      <h2>{nameOf(at)}</h2>
      <dl className="body-facts">
        {factsOf(at, t).map((f) => (
          <div key={f.label}>
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
      {isMoon(at) && !moonPlaced(at, t) && (
        <p className="body-note">
          Where it stood in {new Date(t).getUTCFullYear()} has not been worked out closely enough to show it, so only
          its orbit round {nameOf(MOONS[at].planet)} is drawn.
        </p>
      )}
      {moons.length > 0 && (
        <section>
          <h3>Its moons</h3>
          <ul className="body-moons">
            {moons.map((key) => (
              <li key={key}>
                <button type="button" onClick={() => onPick(key)}>
                  {MOONS[key].name}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h3>In the atlas</h3>
        {doors.length > 0 ? (
          <ul className="body-doors">
            {doors.map((d) => (
              <li key={d.href}>
                <a href={d.href}>
                  <span>
                    <strong>{d.title}</strong>
                    {d.when}
                  </span>
                  <Icon name="chevron-right" size={18} />
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="body-note">No voyage in the atlas has been here yet.</p>
        )}
      </section>
    </div>
  );
}
