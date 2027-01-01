"use client";

/**
 * The flat SVG orrery — retained as the low-power/no-WebGL FALLBACK for
 * components/SolarSystem3D.tsx (the immersive three.js orrery). The scale math is
 * in lib/orrery-scale.ts, shared by both renderers. Like the 3D map it draws a
 * journey only when it is given one.
 */
import {
  SIZE,
  CENTER,
  R_SUN,
  HELIOPAUSE_AU,
  REF_PLANETS,
  projectRadius,
  auToScreen,
  samplePath,
  type ScaleMode,
} from "@/lib/orrery-scale";
import type { VoyageDrawing } from "@/components/solar/voyage-layer";
import type { PlanetName } from "@/lib/planet-ephemeris";
import { heliocentricAu } from "@/lib/solar-ephemeris";


function pathPoints(coords: [number, number][], scale: ScaleMode): string {
  return samplePath(coords)
    .map(([x, y]) => {
      const p = auToScreen(x, y, scale);
      return `${p.x.toFixed(2)},${p.y.toFixed(2)}`;
    })
    .join(" ");
}

export default function SolarSystemMap({
  voyage,
  t,
  scale,
  showOrbits,
  showLabels,
  onBodyClick,
}: {
  /** The journey drawn over the map; without one the map is neutral. */
  voyage?: VoyageDrawing;
  t: number;
  scale: ScaleMode;
  showOrbits: boolean;
  showLabels: boolean;
  /** A planet was touched. By itself the map only: under a voyage they are a
   *  legend. The list of bodies beside the map does the same from a keyboard. */
  onBodyClick?: (key: PlanetName) => void;
}) {
  const ship = voyage && auToScreen(voyage.shipAu.x, voyage.shipAu.y, scale);

  return (
    <svg
      className="orrery-svg"
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={voyage ? `Solar system orrery with the route of ${voyage.probeName}` : "The solar system"}
    >
      <defs>
        <radialGradient id="sun-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#fff3c4" stopOpacity="0.9" />
          <stop offset="40%" stopColor="#ffcf5c" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#ffcf5c" stopOpacity="0" />
        </radialGradient>
      </defs>

      {showOrbits && (
        <g className="orrery-rings">
          {REF_PLANETS.map((p) => (
            <circle
              key={p.name}
              cx={CENTER}
              cy={CENTER}
              r={projectRadius(p.r_au, scale)}
              className="orrery-ring"
            />
          ))}
          <circle
            cx={CENTER}
            cy={CENTER}
            r={projectRadius(HELIOPAUSE_AU, scale)}
            className="orrery-ring orrery-ring-helio"
          />
        </g>
      )}

      {(showLabels || !voyage) && (
        <g className="orrery-labels">
          {REF_PLANETS.map((p) => {
            // Under a voyage they are a legend, in a column over the Sun; by
            // themselves they stand where they are on the day.
            const key = p.name.toLowerCase() as PlanetName;
            const [x, y] = voyage ? [0, p.r_au] : heliocentricAu(key, t);
            const pick = voyage || !onBodyClick ? undefined : () => onBodyClick(key);
            const at = auToScreen(x, y, scale);
            return (
              <g
                key={p.name}
                transform={`translate(${at.x}, ${at.y})`}
                className={pick && "orrery-body"}
                onClick={pick}
              >
                {pick && <circle r={14} fill="transparent" />}
                <circle r={3.5} fill={p.color} className="orrery-planet-dot" />
                {showLabels && (
                  <text x={7} y={3.5} className="orrery-planet-label">
                    {p.name}
                  </text>
                )}
              </g>
            );
          })}
          {showLabels && (
            <g transform={`translate(${CENTER}, ${CENTER - projectRadius(HELIOPAUSE_AU, scale)})`}>
              <text x={7} y={3.5} className="orrery-planet-label orrery-helio-label">
                Heliopause · 119 AU
              </text>
            </g>
          )}
        </g>
      )}

      {voyage && (
        <>
          <polyline points={pathPoints(voyage.fullPath, scale)} className="orrery-path-full" />
          <polyline points={pathPoints(voyage.donePath, scale)} className="orrery-path-done" />
        </>
      )}

      <circle cx={CENTER} cy={CENTER} r={26} fill="url(#sun-glow)" />
      <circle cx={CENTER} cy={CENTER} r={R_SUN} className="orrery-sun" />

      {voyage?.waypoints.map((m) => {
        const p = auToScreen(m.x, m.y, scale);
        const hasMedia = !!m.wp.media && m.wp.media.length > 0;
        return (
          <g
            key={m.wp.id}
            transform={`translate(${p.x}, ${p.y})`}
            className={`orrery-wp conf-${m.wp.confidence} ${m.arrival === voyage.activeArrival ? "active" : ""}`}
            onClick={() => voyage.onWaypointClick(m.arrival)}
            role="button"
            tabIndex={0}
            aria-label={m.wp.body}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") voyage.onWaypointClick(m.arrival);
            }}
          >
            <circle r={hasMedia ? 7 : 5.5} className="orrery-wp-dot" />
            <title>{m.wp.body}</title>
          </g>
        );
      })}

      {ship && (
        <g transform={`translate(${ship.x}, ${ship.y})`} className="probe-marker">
          <path d="M0,-8 L6,6 L0,3 L-6,6 Z" />
        </g>
      )}
    </svg>
  );
}
