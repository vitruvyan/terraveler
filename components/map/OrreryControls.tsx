"use client";

import { useEffect, useRef, useState } from "react";
import Icon, { type IconName } from "@/components/Icon";
import { useEscape } from "@/lib/escape";
import { formatKm, isMoon, MOONS, moonsOf } from "@/lib/moon-ephemeris";
import type { OrreryView } from "@/lib/orrery-camera";
import { REF_PLANETS } from "@/lib/orrery-scale";
import { nameOf } from "@/lib/solar-bodies";
import type { PlanetName } from "@/lib/planet-ephemeris";
import { ALL_BODIES, isPlanetName } from "@/lib/solar-ephemeris";

const moonsUnder = (view: OrreryView) => (isPlanetName(view) ? moonsOf(view) : []);

interface BodyRow {
  view: OrreryView;
  name: string;
  icon: IconName;
  au: number | null;
}
/** Mean distances of the two that REF_PLANETS, which a voyage is drawn on, has not. */
const DWARF_AU = { ceres: 2.77, pluto: 39.48 } as const;
/** Everything the reader can be flown to, in order from the Sun. */
const EVERY_BODY: BodyRow[] = [
  { view: "sun", name: nameOf("sun"), icon: "sun", au: null },
  ...ALL_BODIES.map((key) => ({
    view: key,
    name: nameOf(key),
    icon: key,
    au: REF_PLANETS.find((p) => p.name.toLowerCase() === key)?.r_au ?? DWARF_AU[key as keyof typeof DWARF_AU],
  })),
];
/** The dwarf planets are on the neutral map and not under a voyage. */
const PLANETS_ONLY = EVERY_BODY.filter((b) => b.view === "sun" || isPlanetName(b.view));

const ZOOM_STEP = 1.45;

/**
 * Where to look, on the orrery: the instrument at the right edge, facing the
 * lens rail at the left. That one chooses what is told; this one, what is seen.
 *
 * On a phone two fingers already zoom and a tap already flies to a planet, so
 * all that is left is the way back: one button, and it says where it goes.
 */
export default function OrreryControls({
  view,
  free,
  probeName,
  phone,
  flyby,
  onLeave,
  onView,
  onZoom,
}: {
  view: OrreryView;
  /** The reader's hand holds the camera, so no view is in force. */
  free: boolean;
  /** The craft to follow, where the map is showing a voyage. */
  probeName?: string;
  phone: boolean;
  /** The planet being flown past: there is nothing else to look at then but
   *  that planet, its moons and the craft. */
  flyby?: PlanetName;
  onLeave?: () => void;
  onView: (view: OrreryView) => void;
  onZoom: (factor: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEscape(open, () => setOpen(false), 2);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const inForce = (v: OrreryView) => !free && view === v;

  if (phone && flyby && inForce("probe"))
    return (
      <button type="button" className="aim-one" onClick={onLeave}>
        <Icon name="stage-prev" size={18} />
        Back to the voyage
      </button>
    );
  if (phone) {
    if (!probeName && inForce("system")) return null;
    const next: OrreryView = flyby || inForce("system") ? "probe" : "system";
    return (
      <button type="button" className="aim-one" onClick={() => onView(next)}>
        <Icon name={next === "system" ? "system" : "voyager"} size={18} />
        {next === "system" ? "Whole system" : `Follow ${probeName}`}
      </button>
    );
  }

  // The planet the map is about, whether it is looked at itself or by a moon.
  const home = isMoon(view) ? MOONS[view].planet : view;
  const rows = flyby ? EVERY_BODY.filter((b) => b.view === flyby) : probeName ? PLANETS_ONLY : EVERY_BODY;
  const body = free ? undefined : rows.find((b) => b.view === home);
  const bodyName = isMoon(view) ? MOONS[view].name : body?.name;
  return (
    <div className="aim-rail" ref={ref} role="group" aria-label="View">
      <div className="aim-zoom">
        <button type="button" className="aim-btn" aria-label="Zoom in" onClick={() => onZoom(1 / ZOOM_STEP)}>
          <Icon name="plus" size={18} />
        </button>
        <button type="button" className="aim-btn" aria-label="Zoom out" onClick={() => onZoom(ZOOM_STEP)}>
          <Icon name="minus" size={18} />
        </button>
      </div>
      <button type="button" className="aim-btn" aria-pressed={inForce("system")} onClick={() => onView("system")}>
        <Icon name="system" size={20} />
        <span>{flyby ? "Whole pass" : "Whole system"}</span>
      </button>
      {probeName && (
        <button type="button" className="aim-btn" aria-pressed={inForce("probe")} onClick={() => onView("probe")}>
          <Icon name="voyager" size={20} />
          <span>{flyby ? "Ride along" : `Follow ${probeName}`}</span>
        </button>
      )}
      <button
        type="button"
        className="aim-btn"
        aria-expanded={open}
        aria-controls="aim-bodies"
        data-chosen={body ? "" : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name={body?.icon ?? "saturn"} size={20} />
        <span>{body ? bodyName : flyby ? nameOf(flyby) : "Planets"}</span>
      </button>
      {open && (
        <div className="aim-bodies" id="aim-bodies">
          <BodyTable rows={rows} unfolded={flyby} view={free ? null : view} onPick={(next, more) => {
            onView(next);
            // A planet with moons opens onto them.
            if (!more) setOpen(false);
          }} />
        </div>
      )}
    </div>
  );
}

/**
 * The bodies in order from the Sun, and under the one in view its moons. `more`
 * tells whoever holds the table that what was picked has moons still to offer.
 */
export function BodyTable({
  rows = EVERY_BODY,
  unfolded,
  view,
  onPick,
}: {
  rows?: BodyRow[];
  /** A planet whose moons are listed whatever is in view. */
  unfolded?: PlanetName;
  /** Null while no view is in force. */
  view: OrreryView | null;
  onPick: (view: OrreryView, more: boolean) => void;
}) {
  const home = view !== null && isMoon(view) ? MOONS[view].planet : view;
  return (
    <ul className="aim-table" aria-label="Fly to">
      {rows.map((b) => (
        <li key={b.view}>
          <button type="button" aria-pressed={view === b.view} onClick={() => onPick(b.view, moonsUnder(b.view).length > 0)}>
            <Icon name={b.icon} size={18} />
            <span className="aim-name">{b.name}</span>
            {b.au !== null && <span className="aim-au">{b.au.toFixed(2)} AU</span>}
          </button>
          {(b.view === home || b.view === unfolded) && moonsUnder(b.view).length > 0 && (
            <ul className="aim-moons" aria-label={`Moons of ${b.name}`}>
              {moonsUnder(b.view).map((key) => (
                <li key={key}>
                  <button type="button" aria-pressed={view === key} onClick={() => onPick(key, false)}>
                    <span className="aim-name">{MOONS[key].name}</span>
                    <span className="aim-au">{formatKm(MOONS[key].a_km, 4)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}
