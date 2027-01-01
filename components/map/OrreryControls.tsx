"use client";

import { useEffect, useRef, useState } from "react";
import Icon, { type IconName } from "@/components/Icon";
import { useEscape } from "@/lib/escape";
import type { OrreryView } from "@/lib/orrery-camera";
import { REF_PLANETS } from "@/lib/orrery-scale";
import type { PlanetName } from "@/lib/planet-ephemeris";

/** Everything the reader can be flown to, in order from the Sun. */
const BODIES: { view: OrreryView; name: string; icon: IconName; au: number | null }[] = [
  { view: "sun", name: "Sun", icon: "sun", au: null },
  ...REF_PLANETS.map((p) => {
    const key = p.name.toLowerCase() as PlanetName;
    return { view: key, name: p.name, icon: key, au: p.r_au };
  }),
];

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
  onView,
  onZoom,
}: {
  view: OrreryView;
  /** The reader's hand holds the camera, so no view is in force. */
  free: boolean;
  probeName: string;
  phone: boolean;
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

  if (phone) {
    const next: OrreryView = inForce("system") ? "probe" : "system";
    return (
      <button type="button" className="aim-one" onClick={() => onView(next)}>
        <Icon name={next === "system" ? "system" : "voyager"} size={18} />
        {next === "system" ? "Whole system" : `Follow ${probeName}`}
      </button>
    );
  }

  const body = BODIES.find((b) => inForce(b.view));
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
        <span>Whole system</span>
      </button>
      <button type="button" className="aim-btn" aria-pressed={inForce("probe")} onClick={() => onView("probe")}>
        <Icon name="voyager" size={20} />
        <span>Follow {probeName}</span>
      </button>
      <button
        type="button"
        className="aim-btn"
        aria-expanded={open}
        aria-controls="aim-bodies"
        data-chosen={body ? "" : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name={body?.icon ?? "saturn"} size={20} />
        <span>{body?.name ?? "Planets"}</span>
      </button>
      {open && (
        <ul className="aim-bodies" id="aim-bodies" aria-label="Fly to">
          {BODIES.map((b) => (
            <li key={b.view}>
              <button
                type="button"
                aria-pressed={inForce(b.view)}
                onClick={() => {
                  onView(b.view);
                  setOpen(false);
                }}
              >
                <Icon name={b.icon} size={18} />
                <span className="aim-name">{b.name}</span>
                {b.au !== null && <span className="aim-au">{b.au.toFixed(2)} AU</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
