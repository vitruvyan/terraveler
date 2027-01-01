"use client";

/**
 * The solar system by itself: a neutral map, on any day from 1800 to 2050.
 *
 * It tells nobody's story. What was done out there belongs to the voyages, and
 * a voyage is one touch away: the card of a body lists those that went to it.
 * The rule, and what holds it in place, is in docs/NEUTRAL_MAP.md.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import AtlasBrowser from "@/components/AtlasBrowser";
import DraggableWindow from "@/components/DraggableWindow";
import Icon, { type IconName } from "@/components/Icon";
import BodyCard from "@/components/map/BodyCard";
import MapNote from "@/components/map/MapNote";
import MapTop from "@/components/map/MapTop";
import OrreryControls, { BodyTable } from "@/components/map/OrreryControls";
import SkyBar from "@/components/map/SkyBar";
import type { CameraMode } from "@/components/SolarSystem3D";
import { useLayoutMode } from "@/lib/layout";
import { isMoon } from "@/lib/moon-ephemeris";
import { SOLAR_SYSTEM, solarMapPath } from "@/lib/nav";
import type { OrreryView } from "@/lib/orrery-camera";
import { REALMS } from "@/lib/realms";
import { kindOf, type Doors, type Place } from "@/lib/solar-bodies";
import { FIRST_DAY, isBody, LAST_DAY } from "@/lib/solar-ephemeris";
import { useEdgeStack } from "@/lib/useEdgeStack";
import { DAY, PLAYBACK_TICK_MS } from "@/lib/voyage-motion";

const SolarSystem3D = dynamic(() => import("@/components/SolarSystem3D"), {
  ssr: false,
  loading: () => <div style={{ position: "absolute", inset: 0 }} />,
});

/** The clock, in days a second. Over the whole system a year has to pass while
 *  somebody watches; beside one planet its moons have to be seen going round. */
const PACE = { system: { days: 30, words: "A month a second" }, body: { days: 0.25, words: "Six hours a second" } };

const CARD_PX = 320;

const SPACE = REALMS.find((r) => r.id === "space")!;
const isPlace = (v: string): v is Place => v === "sun" || isBody(v) || isMoon(v);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

type Layer = "figures" | "truth" | "orbits" | "names";
const LAYERS: { id: Layer; label: string; short: string; icon: IconName; flat: boolean }[] = [
  { id: "figures", label: "Constellations", short: "Stars", icon: "constellation", flat: false },
  { id: "truth", label: "True proportions", short: "True size", icon: "proportions", flat: false },
  { id: "orbits", label: "Orbits", short: "Orbits", icon: "orrery", flat: true },
  { id: "names", label: "Names", short: "Names", icon: "names", flat: true },
];

export default function SolarMapExperience({ doors }: { doors: Doors }) {
  /* Null on the server and for the first instant here: the page is made once
     for everybody, and today is the reader's. */
  const [t, setT] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [aim, setAim] = useState<{ view: OrreryView; seq: number }>({ view: "system", seq: 0 });
  const [cameraMode, setCameraMode] = useState<CameraMode>("cinematic");
  const [zoom, setZoom] = useState({ seq: 0, factor: 1 });
  const [on, setOn] = useState<Record<Layer, boolean>>({ figures: false, truth: false, orbits: true, names: true });
  const [flat, setFlat] = useState(false);
  const [card, setCard] = useState<Place | null>(null);
  /* The list of bodies as a panel: on a phone, and wherever there is no 3D map
     and so no view control to hold it. */
  const [table, setTable] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const phone = useLayoutMode() === "phone";
  const barRef = useRef<HTMLDivElement | null>(null);
  const noteRef = useRef<HTMLDivElement | null>(null);
  useEdgeStack({ bar: barRef, note: noteRef });

  const lookAt = useCallback((view: OrreryView) => {
    setAim((a) => ({ view, seq: a.seq + 1 }));
    setCameraMode("cinematic");
    setCard(isPlace(view) ? view : null);
    setTable(false);
  }, []);

  /* The address may ask for a day, and for a body to open on. */
  useEffect(() => {
    const ask = new URLSearchParams(window.location.search);
    const day = Date.parse(`${ask.get("date")}T12:00:00Z`);
    setT(day >= FIRST_DAY && day < LAST_DAY + DAY ? day : Date.now());
    const at = ask.get("at") ?? "";
    if (isPlace(at)) lookAt(at);
  }, [lookAt]);

  const today = t !== null && iso(t) === iso(Date.now());
  /* And it says what is on the map, so that it can be sent to somebody. */
  const day = t === null ? null : iso(t);
  useEffect(() => {
    if (day === null || playing) return;
    const at = isPlace(aim.view) ? aim.view : undefined;
    window.history.replaceState(window.history.state, "", solarMapPath({ date: today ? undefined : day, at }));
  }, [day, today, playing, aim.view]);

  const pace = flat || aim.view === "system" ? PACE.system : PACE.body;
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      const passed = ((now - last) / 1000) * pace.days * DAY;
      last = now;
      setT((was) => Math.min(LAST_DAY, (was ?? Date.now()) + passed));
    }, PLAYBACK_TICK_MS);
    return () => clearInterval(id);
  }, [playing, pace]);
  useEffect(() => {
    if (playing && t !== null && t >= LAST_DAY) setPlaying(false);
  }, [playing, t]);

  const goTo = (to: number) => {
    setPlaying(false);
    setT(to);
  };
  const toggle = (id: Layer) => setOn((was) => ({ ...was, [id]: !was[id] }));
  const toggleTable = () => {
    setCard(null);
    setTable((o) => !o);
  };
  const layers = LAYERS.filter((l) => !flat || l.flat);

  return (
    <div className={SPACE.register} style={{ position: "relative", height: "100dvh", overflow: "hidden" }}>
      <h1 className="sr-only">The solar system on any day — Terraveler</h1>
      <MapTop
        title={SOLAR_SYSTEM.label}
        realm={SPACE.label}
        pickerOpen={pickerOpen}
        onTogglePicker={() => setPickerOpen((o) => !o)}
      />
      {pickerOpen && <AtlasBrowser onClose={() => setPickerOpen(false)} />}

      {!phone && (
        <div className="lens-rail is-labelled sky-layers" role="group" aria-label="What the map shows">
          {flat && (
            <button
              type="button"
              className={`lens-btn lens-btn-ico${table ? " active" : ""}`}
              aria-expanded={table}
              onClick={toggleTable}
            >
              <Icon name="saturn" size={19} />
              <span className="rail-label">Planets</span>
            </button>
          )}
          {layers.map((l) => (
            <button
              key={l.id}
              type="button"
              className={`lens-btn lens-btn-ico${on[l.id] ? " active" : ""}`}
              aria-pressed={on[l.id]}
              onClick={() => toggle(l.id)}
            >
              <Icon name={l.icon} size={19} />
              <span className="rail-label">{l.label}</span>
            </button>
          ))}
        </div>
      )}

      <div className={`sky-stage${phone && (card || table) ? " has-sheet" : ""}`}>
        {t !== null && (
          <SolarSystem3D
            scale="log"
            trueScale={on.truth}
            showConstellations={on.figures}
            showOrbits={on.orbits}
            showLabels={on.names}
            t={t}
            view={aim.view}
            viewSeq={aim.seq}
            cameraMode={cameraMode}
            onCameraModeChange={setCameraMode}
            zoom={zoom}
            onBodyClick={lookAt}
            playing={playing}
            slow={pace === PACE.body}
            covered={card && !phone ? CARD_PX + 24 : 0}
            onFlat={() => setFlat(true)}
          />
        )}
      </div>

      {!flat && (
        <OrreryControls
          view={aim.view}
          free={cameraMode === "free"}
          phone={phone}
          onView={lookAt}
          onZoom={(factor) => setZoom((z) => ({ seq: z.seq + 1, factor }))}
        />
      )}

      <MapNote className="orbit-note" ref={noteRef} label="How these positions were got" short="JPL">
        Planets on their true orbits (JPL elements), right to within a degree from 1800 to 2050.{" "}
        {on.truth && !flat
          ? "One scale for every distance and size: a dot marks what is too small to be drawn."
          : "Distances are compressed and bodies drawn larger than scale."}
        {!flat &&
          " Moons on circles fitted to JPL Horizons, within 11°; before 1950 only their orbits are drawn. Stars from the Hipparcos catalogue. How a globe is turned is not worked out. Outer circle: ecliptic longitude, J2000."}
      </MapNote>

      {t !== null && card && (
        <DraggableWindow
          title={kindOf(card)}
          className="is-body"
          width={CARD_PX}
          onClose={() => setCard(null)}
          initial={{ right: "var(--aim-clear)", top: 72 }}
        >
          <BodyCard at={card} t={t} doors={doors[card] ?? []} onPick={lookAt} />
        </DraggableWindow>
      )}
      {(phone || flat) && table && !card && (
        <DraggableWindow
          title="Planets and moons"
          className="is-body"
          width={CARD_PX}
          onClose={() => setTable(false)}
          initial={{ right: "var(--aim-clear)", top: 72 }}
        >
          <BodyTable
            view={cameraMode === "free" ? null : aim.view}
            onPick={(next) => lookAt(next)}
          />
        </DraggableWindow>
      )}

      <SkyBar
        barRef={barRef}
        t={t ?? FIRST_DAY}
        onDay={goTo}
        onToday={() => goTo(Date.now())}
        today={today}
        playing={playing}
        onTogglePlay={() => setPlaying((p) => !p)}
        pace={pace.words}
        head={
          phone ? (
            <div className="rail-tabs sky-layers" role="group" aria-label="What the map shows">
              <button
                type="button"
                className={`rail-tab${table ? " active" : ""}`}
                aria-expanded={table}
                onClick={toggleTable}
              >
                <Icon name="saturn" size={17} />
                <span className="rail-label">Planets</span>
              </button>
              {layers.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className={`rail-tab${on[l.id] ? " active" : ""}`}
                  aria-pressed={on[l.id]}
                  onClick={() => toggle(l.id)}
                >
                  <Icon name={l.icon} size={17} />
                  <span className="rail-label">{l.short}</span>
                </button>
              ))}
            </div>
          ) : undefined
        }
      />
    </div>
  );
}
