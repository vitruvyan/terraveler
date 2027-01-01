"use client";

import Icon from "@/components/Icon";
import { useEffect, useMemo, useRef, useState } from "react";
import { useEdgeStack } from "@/lib/useEdgeStack";
import { isPhoneNow, useLayoutMode } from "@/lib/layout";
import dynamic from "next/dynamic";
import type { MediaItem, Navigator, Voyage, VoyageKind, SpaceWaypoint } from "@/lib/types";
import spaceEventsData from "@/data/space_events.json";
import DraggableWindow from "@/components/DraggableWindow";
import { useEscape } from "@/lib/escape";
import { realmOf } from "@/lib/realms";
import { lexiconFor, toolsFor, type ToolId } from "@/lib/lexicon";
import ToolRail from "@/components/map/ToolRail";
import PigafettaChat, { usePigafetta } from "@/components/Pigafetta";
import MapTop from "@/components/map/MapTop";
import MapNote from "@/components/map/MapNote";
import OrreryControls from "@/components/map/OrreryControls";
import TransportBar from "@/components/map/TransportBar";
import { type MilestonePoint, type ScaleMode } from "@/lib/orrery-scale";
import { isMoon, moonVisits, MOONS } from "@/lib/moon-ephemeris";
import { planetOf } from "@/components/solar/voyage-layer";
import { FlybyDoor, FlybyLog, flybyClock, momentName } from "@/components/map/FlybyLog";
import { flybyPace, hasFlyby, loadFlyby, type Flyby } from "@/lib/flybys";
import type { OrreryView } from "@/lib/orrery-camera";
import type { CameraMode } from "@/components/SolarSystem3D";
import { voyageLogPath } from "@/lib/voyages";
import { solarMapPath } from "@/lib/nav";
import AtlasBrowser from "@/components/AtlasBrowser";
import {
  DAY,
  PLAYBACK_TICK_MS,
  PLAYBACK_SECONDS,
  parseHistoricalDate,
  buildLegs,
  shipStateAt,
  traveledLine,
  type MotionLeg,
} from "@/lib/voyage-motion";

// The immersive three.js orrery replaces the flat SVG map as the primary
// renderer; it self-detects WebGL and falls back to rendering the retained
// SolarSystemMap (SVG) internally if unavailable — so this is the ONLY map
// import the parent needs now. ssr:false because it touches window/document
// and builds a three.js scene; a starfield-colored skeleton (matching
// SolarSystem3D's own "detecting" placeholder) fills the gap while it loads.
const SolarSystem3D = dynamic(() => import("@/components/SolarSystem3D"), {
  ssr: false,
  loading: () => <div style={{ position: "absolute", inset: 0 }} />,
});

type Lens = ToolId;

type SpaceEvent = {
  date: string;
  title: string;
  blurb: string;
  category: string;
  region: string;
  source_url: string;
};

/**
 * The Space twin of VoyageExperience: identical scrubber, playback loop, lens
 * rail, DraggableWindow panels, transport bar and world-events strip — only
 * the map is different (an inline SVG orrery, SolarSystemMap, instead of a
 * MapLibre <div>). All time/motion math is shared via lib/voyage-motion; only
 * the coordinate meaning (heliocentric AU-plane instead of lng/lat) and the
 * renderer differ.
 */

// Thin adapter over lib/voyage-motion: converts each waypoint's heliocentric
// polar position (r_au, theta_deg) into true Cartesian AU-plane coordinates.
// Unlike longitude, this needs no "unwrap for continuity" step — sin/cos are
// already continuous, so prevX is unused.
function buildSpaceLegs(waypoints: SpaceWaypoint[]): MotionLeg<SpaceWaypoint>[] {
  return buildLegs(waypoints, (wp) => {
    const rad = (wp.theta_deg * Math.PI) / 180;
    return { x: wp.r_au * Math.cos(rad), y: wp.r_au * Math.sin(rad) };
  });
}

function formatRange(wp: SpaceWaypoint): string {
  const parts: string[] = [];
  if (wp.arrival_date && wp.departure_date && wp.departure_date !== wp.arrival_date) {
    parts.push(`${wp.arrival_date} → ${wp.departure_date}`);
  } else if (wp.arrival_date) {
    parts.push(wp.arrival_date);
  }
  if (wp.date_note) parts.push(wp.date_note);
  return parts.join(" · ");
}

function fmtAu(n: number): string {
  return `${n.toFixed(2)} AU`;
}

// One-way light time: r_au * 499 seconds (499s ≈ light travel time for 1 AU).
function fmtLightTime(rAu: number): string {
  const totalSec = Math.round(rAu * 499);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s}s`;
}

export default function SpaceVoyageExperience({
  navigator,
  voyage,
  waypoints,
}: {
  navigator: Navigator;
  voyage: Voyage;
  waypoints: SpaceWaypoint[];
  /** A number, not the list — ATLAS stays out of this bundle. */
}) {
  const legs = useMemo(() => buildSpaceLegs(waypoints), [waypoints]);
  const minTime = legs.length ? legs[0].arrival : 0;
  const maxTime = legs.length ? legs[legs.length - 1].departure : 1;

  // Milestones: real flybys + the heliopause marker — anything with imagery.
  // Cruise-phase filler points (added only to bend the drawn path) have none
  // and are not independently clickable, mirroring the Earth map's
  // "wp-dot.has-media" treatment.
  const milestoneLegs = useMemo(
    () => {
      const illustrated = legs.filter((l) => l.wp.media && l.wp.media.length > 0);
      // A voyage published without imagery still has its log: every stage is one to stop at.
      return illustrated.length ? illustrated : legs;
    },
    [legs]
  );
  const flybyLegs = useMemo(() => legs.filter((l) => l.wp.is_flyby === true), [legs]);

  const visits = useMemo(() => moonVisits(voyage.slug), [voyage.slug]);

  // Waypoints with images, in voyage order — feeds the Imagery lens.
  const plateWaypoints = useMemo(
    () =>
      [...waypoints]
        .filter((w) => w.media && w.media.length > 0)
        .sort((a, b) => a.seq - b.seq),
    [waypoints]
  );

  // Cumulative AU flown up to the start of each leg (straight-line AU
  // distance between successive positions — schematic, not orbital arc).
  const cumAu = useMemo(() => {
    const arr: number[] = [0];
    for (let i = 1; i < legs.length; i++) {
      arr[i] = arr[i - 1] + Math.hypot(legs[i].x - legs[i - 1].x, legs[i].y - legs[i - 1].y);
    }
    return arr;
  }, [legs]);

  // World events within THIS voyage's (much longer) window, same time axis.
  const events = useMemo(
    () =>
      (spaceEventsData as SpaceEvent[])
        .map((e) => ({ ...e, time: parseHistoricalDate(e.date) ?? minTime }))
        .filter((e) => e.time >= minTime && e.time <= maxTime)
        .sort((a, b) => a.time - b.time),
    [minTime, maxTime]
  );

  const [t, setT] = useState(minTime);
  const [playing, setPlaying] = useState(false);
  const [lens, setLens] = useState<Lens>("log");
  const lex = useMemo(() => lexiconFor({ kind: voyage.kind ?? "space" }), [voyage.kind]);
  const tools = useMemo(() => toolsFor(lex, { plates: plateWaypoints.length > 0 }), [lex, plateWaypoints.length]);
  const pigafetta = usePigafetta(voyage.slug, lex.stop);
  const [showOrbits, setShowOrbits] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [scaleMode, setScaleMode] = useState<ScaleMode>("log");
  const [cameraMode, setCameraMode] = useState<CameraMode>("cinematic");
  /* Null until the reader asks for a view. Until then the map opens on the
     whole system and follows the probe once the voyage is under way; after
     that it stays where they put it, playing or not. */
  const [chosen, setChosen] = useState<{ view: OrreryView | null; seq: number }>({ view: null, seq: 0 });
  const [zoom, setZoom] = useState({ seq: 0, factor: 1 });
  // Without WebGL the orrery is a flat drawing, with no camera to aim.
  const [flat, setFlat] = useState(false);
  const view: OrreryView = chosen.view ?? (playing || t > minTime ? "probe" : "system");
  /* At playback speed Earth goes round the Sun every couple of seconds, and a
     camera tied to it would go round with it. So flying to a body stops the
     clock, and pressing play goes back to the one thing the clock is about. */
  const isBody = (v: OrreryView | null) => v !== null && v !== "system" && v !== "probe";
  function lookAt(next: OrreryView) {
    // At a flyby's pace a moon can be ridden with, and the rest of the solar
    // system is too far off to be worth the journey.
    if (flyby) {
      const home = isMoon(next as string) ? MOONS[next as keyof typeof MOONS].planet : next;
      if (isBody(next) && home !== flyby.planet) return;
    } else if (isBody(next)) setPlaying(false);
    setChosen((c) => ({ view: next, seq: c.seq + 1 }));
    setCameraMode("cinematic");
  }
  /* One stage told hour by hour. It is opened from that stage's record, runs on
     a clock of its own, and closes back onto the same record: `t` stays at the
     stage all the while. */
  const [flyby, setFlyby] = useState<Flyby | null>(null);
  const [hour, setHour] = useState(0);
  const [autopause, setAutopause] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [stripHover, setStripHover] = useState(false);
  /* Which timeline the phone rail shows — see VoyageExperience for why. */
  const [track, setTrack] = useState("voyage");
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const isMobile = useLayoutMode() === "phone";
  /* The same derived bottom stack the Earth map uses. This component had the
     same defect for the same reason: its note anchored to bottom:14px, which
     is where the transport bar also is. */
  const barRef = useRef<HTMLDivElement | null>(null);
  const noteRef = useRef<HTMLDivElement | null>(null);

  useEdgeStack({ bar: barRef, note: noteRef });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [atlasFilter, setAtlasFilter] = useState<VoyageKind>(voyage.kind ?? "space");
  const [lightbox, setLightbox] = useState<{ item: MediaItem; place: string } | null>(null);

  // Esc closes the imagery lightbox — and only it, when it sits over a panel.
  useEscape(Boolean(lightbox), () => setLightbox(null), 2);

  /* Step between flybys — lives here because the buttons live on the log. */
  function stepStop(dir: 1 | -1) {
    setPlaying(false);
    setPausedAt(null);
    const at = milestoneLegs.map((l) => l.arrival);
    const next =
      dir === 1 ? at.find((x) => x > t + DAY) : [...at].reverse().find((x) => x < t - DAY);
    openLog(next ?? (dir === 1 ? maxTime : minTime));
  }

  // Open the Mission Log at a specific flyby (used by waypoint dots & ticks).
  function openLog(arrival: number) {
    setT(arrival);
    lookAt("probe"); // the record of a flyby is read with the flyby in view
    setLens("log");
    setPanelOpen(true);
  }

  /* The solar map opens a voyage on the day it passed the body the reader was
     looking at: ?at=1981-08-26. A pass and its stage may be dated a day apart. */
  useEffect(() => {
    const at = Date.parse(new URLSearchParams(window.location.search).get("at") ?? "");
    if (!(at >= minTime && at <= maxTime)) return;
    const stage = milestoneLegs.find((l) => Math.abs(l.arrival - at) <= 2 * DAY);
    if (stage) openLog(stage.arrival);
    else setT(at);
    if (stage && new URLSearchParams(window.location.search).has("flyby")) void openFlyby(stage);
    // Once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Fly the stage in view. `playing` is how it starts. */
  async function openFlyby(stage: MotionLeg<SpaceWaypoint>) {
    const planet = planetOf(stage.wp.body);
    const next = hasFlyby(voyage.slug, planet) ? await loadFlyby(voyage.slug, planet).catch(() => null) : null;
    if (!next) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setT(stage.arrival);
    setHour(next.start);
    setFlyby(next);
    setScaleMode("log"); // the proportions open out from the drawn ones
    setChosen((c) => ({ view: still ? "system" : "probe", seq: c.seq + 1 }));
    setCameraMode("cinematic");
    setLens("log");
    if (isPhoneNow()) setPanelOpen(false); // the sky is what was asked for
    setPlaying(!still);
    addressFlyby(stage.arrival, true);
  }
  function leaveFlyby() {
    setFlyby(null);
    setPlaying(false);
    setChosen((c) => ({ view: "probe", seq: c.seq + 1 }));
    setCameraMode("cinematic");
    setLens("log");
    setPanelOpen(true);
    addressFlyby(t, false);
  }
  // A flat drawing has nothing to fly past: the stage's record is all there is.
  useEffect(() => {
    if (flat && flyby) leaveFlyby();
  }, [flat, flyby]);
  /** The address says what is on the map, so that a flyby can be passed on. */
  function addressFlyby(arrival: number, open: boolean) {
    const day = new Date(arrival).toISOString().slice(0, 10);
    window.history.replaceState(window.history.state, "", `${window.location.pathname}?at=${day}${open ? "&flyby" : ""}`);
  }
  useEffect(() => {
    if (!playing || !flyby) return;
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(now - last, 250) / 1000; // a hidden tab misses no moons
      last = now;
      setHour((h) => Math.min(flyby.end, h + flybyPace(flyby, h) * 3_600_000 * dt));
    }, PLAYBACK_TICK_MS);
    return () => clearInterval(id);
  }, [playing, flyby]);
  useEffect(() => {
    if (playing && flyby && hour >= flyby.end) setPlaying(false);
  }, [playing, flyby, hour]);

  /* Having stopped, the phone shows WHY it stopped. Without this the mission
     halts on a starfield with no explanation, which is worse than the checkbox
     it replaces. */
  useEffect(() => {
    if (pausedAt === null || !isMobile) return;
    setLens("log");
    setPanelOpen(true);
  }, [pausedAt, isMobile]);

  // Playback loop — the pace lives in lib/voyage-motion — identical formula to the
  // Earth experience; autopause stops at milestones only (real flybys + the
  // heliopause), not at the invisible cruise-phase filler points.
  useEffect(() => {
    if (!playing || flyby) return;
    const span = maxTime - minTime || 1;
    /* The step is whatever time really passed, not whatever the timer was
       asked for — see PLAYBACK_SECONDS. */
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      const dt = now - last;
      last = now;
      setT((prev) => {
        const next = prev + span * (dt / (PLAYBACK_SECONDS * 1000));
        /* Not a setting on a phone — see VoyageExperience for the argument.
           The log carries the button that sails on. */
        if (autopause || isMobile) {
          const nextLeg = milestoneLegs.find((l) => l.arrival > prev + 1)?.arrival ?? Infinity;
          const nextEv = events.find((e) => e.time > prev + 1)?.time ?? Infinity;
          const stop = Math.min(nextLeg, nextEv);
          if (Number.isFinite(stop) && next >= stop) {
            setPlaying(false);
            /* Recorded, not acted on: opening the log from inside a state
               updater nests one setState in another. The effect does it. */
            if (isMobile) setPausedAt(stop);
            return stop;
          }
        }
        if (next >= maxTime) {
          setPlaying(false);
          return maxTime;
        }
        return next;
      });
    }, PLAYBACK_TICK_MS);
    return () => clearInterval(id);
  }, [playing, flyby, minTime, maxTime, autopause, milestoneLegs, events]);

  useEffect(() => {
    if (playing && t >= maxTime) setPlaying(false);
  }, [t, playing, maxTime]);

  // Ship state (AU-plane) + navigation figures for the current instant.
  const shipNow = shipStateAt(t, legs);
  const rNow = Math.hypot(shipNow.x, shipNow.y);
  const idx = shipNow.index;
  const partialAu = legs.length ? Math.hypot(shipNow.x - legs[idx].x, shipNow.y - legs[idx].y) : 0;
  const totalAu = (cumAu[idx] ?? 0) + partialAu;
  const daysSince = Math.max(0, Math.round((t - minTime) / DAY));
  const flybysMade = flybyLegs.filter((l) => l.arrival <= t).length;

  // "Current" for the lens panels is the most recent milestone reached —
  // Mission Log content only changes at a real flyby, even though the probe
  // marker and traveled path animate smoothly through the cruise filler
  // points in between.
  let missionIdx = 0;
  for (let i = 0; i < milestoneLegs.length; i++) {
    if (milestoneLegs[i].arrival <= t) missionIdx = i;
    else break;
  }
  const current = milestoneLegs[missionIdx]?.wp;

  const dateLabel = new Intl.DateTimeFormat("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(t));
  const pct = maxTime > minTime ? ((t - minTime) / (maxTime - minTime)) * 100 : 0;

  let worldNow: (SpaceEvent & { time: number }) | null = null;
  for (const e of events) {
    if (e.time <= t) worldNow = e;
    else break;
  }
  const pctOf = (time: number) =>
    Math.max(
      0,
      Math.min(100, maxTime > minTime ? ((time - minTime) / (maxTime - minTime)) * 100 : 0)
    );

  /* Every control that sets the voyage going comes through here. A body goes
     round the Sun too fast at playback speed for the camera to ride on it, so
     the view goes back to the probe. */
  function resume() {
    if (isBody(chosen.view)) lookAt("probe");
    setPlaying(true);
  }

  function togglePlay() {
    if (flyby) {
      if (!playing && hour >= flyby.end) setHour(flyby.start);
      setPlaying(!playing);
      return;
    }
    setPanelOpen(true);
    if (!playing) {
      if (t >= maxTime) setT(minTime);
      resume();
    } else {
      setPlaying(false);
    }
  }

  const bodyName = current?.body || "";
  const panelTitle = lex.tools[lens].label;

  const fullPath = useMemo(() => legs.map((l) => [l.x, l.y] as [number, number]), [legs]);
  const donePath = useMemo(() => traveledLine(t, legs), [t, legs]);
  const dotPoints: MilestonePoint[] = useMemo(
    () => milestoneLegs.map((l) => ({ arrival: l.arrival, x: l.x, y: l.y, wp: l.wp })),
    [milestoneLegs]
  );

  /* The instruments. On a wide screen a rail at the left edge; on a phone the
     same list as tabs at the head of the bottom sheet (the transport bar). */
  const instruments = (
    <ToolRail
      tools={tools}
      active={panelOpen ? lens : null}
      onSelect={(id) => {
        if (panelOpen && lens === id) {
          setPanelOpen(false);
        } else {
          setLens(id);
          setPanelOpen(true);
        }
      }}
      phone={isMobile}
    />
  );

  return (
    <div className={realmOf(voyage).register ?? "space"} style={{ position: "relative", height: "100dvh", overflow: "hidden" }}>
      <h1 className="sr-only">
        {voyage.title} — {navigator.name} — Terraveler
      </h1>
      {/* The imprint did not exist on this theme at all: no wordmark, no
          count, no caption — only a bare emblem. The map's three classes are
          the map's three classes whichever body it is showing. */}
      <MapTop
        title={voyage.title}
        realm={realmOf(voyage).label}
        pickerOpen={pickerOpen}
        onTogglePicker={() => setPickerOpen((o) => !o)}
      />

      {/* The same rail as every other experience; the mission's own words
          come from lib/lexicon.ts. */}
      {!isMobile && instruments}

      {pickerOpen && (
        <AtlasBrowser
          onClose={() => setPickerOpen(false)}
          voyage={voyage}
        />
      )}


      {/* Wide only: on a phone this band encodes the same axis as the bar at
          the other end of the screen, and moves into the bar’s switch. */}
      {!isMobile && (!flyby && (
        <div
          className="world-strip"
          onMouseEnter={() => setStripHover(true)}
          onMouseLeave={() => setStripHover(false)}
        >
          <div className="ws-kicker">
            {events.length > 0 ? "Meanwhile on Earth" : "No Earth events catalogued for this mission"}
          </div>
          <div className="wt-track">
            {events.map((ev) => (
              <button
                key={ev.title}
                className={`wt-dot cat-${ev.category} ${
                  worldNow && ev.title === worldNow.title ? "active" : ""
                }`}
                style={{ left: `${pctOf(ev.time)}%` }}
                title={`${ev.date} · ${ev.title}`}
                aria-label={ev.title}
                onClick={() => {
                  setPlaying(false);
                  setT(ev.time);
                }}
              />
            ))}
            <div className="wt-playhead" style={{ left: `${pct}%` }} />
          </div>
          {worldNow && (stripHover || t - worldNow.time < 200 * DAY) && (
            <div className="ws-card">
              <strong>{worldNow.title}</strong> — {worldNow.blurb}{" "}
              {worldNow.source_url && (
                <a href={worldNow.source_url} target="_blank" rel="noreferrer" className="wt-src">
                  source
                </a>
              )}
            </div>
          )}
        </div>
      ))}

      <div style={{ position: "absolute", inset: 0 }}>
        <div style={{ position: "absolute", inset: 0 }}>
          <SolarSystem3D
            voyage={{
              fullPath,
              donePath,
              shipAu: { x: shipNow.x, y: shipNow.y },
              waypoints: dotPoints,
              activeArrival: milestoneLegs[missionIdx]?.arrival ?? -1,
              onWaypointClick: openLog,
              probeName: navigator.name,
              moonVisits: visits,
              flyby,
            }}
            scale={scaleMode}
            showOrbits={showOrbits}
            showLabels={showLabels}
            t={flyby ? hour : t}
            slow={!!flyby}
            covered={flyby && panelOpen && !isMobile ? 384 : 0}
            view={view}
            viewSeq={chosen.seq}
            cameraMode={cameraMode}
            onCameraModeChange={setCameraMode}
            zoom={zoom}
            onBodyClick={lookAt}
            playing={playing}
            onFlat={() => setFlat(true)}
          />
        </div>

        {!flat && (
          <OrreryControls
            view={view}
            free={cameraMode === "free"}
            probeName={navigator.name}
            phone={isMobile}
            flyby={flyby?.planet}
            onLeave={leaveFlyby}
            onView={lookAt}
            onZoom={(factor) => setZoom((z) => ({ seq: z.seq + 1, factor }))}
          />
        )}

        <MapNote className="orbit-note" ref={noteRef} label="How these positions were got" short={flyby ? "JPL" : "J2000"}>
          {flyby ? (
            <>
              Path and moons: JPL Horizons, hour by hour. Distances and globes are on one
              scale; the craft is drawn larger. A dot every six hours. Times are UTC, at
              the craft.
            </>
          ) : (<>
          Flyby positions are computed from J2000 mean-longitude orbital elements; the path
          between them is interpolated, not measured. Distances are compressed (the Orrery
          lens has the linear scale), planets are larger than scale, and the route is lifted
          over each one.{!flat && " Outer circle: heliocentric ecliptic longitude, J2000. Moons: circular orbits fitted to JPL Horizons, right to within 10°, drawn nearer and larger than scale. While the clock runs, only their orbits show. Stars: Hipparcos catalogue."}
          </>)}
        </MapNote>

        {current && panelOpen && (
          <DraggableWindow
            title={panelTitle}
            onClose={() => setPanelOpen(false)}
            initial={{ right: "var(--aim-clear)", top: 72 }}
            className={flyby && lens === "log" ? "is-flyby" : undefined}
          >
            {lens === "ask" ? (
              <PigafettaChat convo={pigafetta} />
            ) : lens === "carto" ? (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 12, color: "var(--brass)", letterSpacing: "0.08em" }}>
                    Orrery
                  </span>
                  <span className="conf-badge">{scaleMode}</span>
                </div>
                <h2 style={{ margin: "4px 0 6px", fontSize: "1.3rem" }}>Map layers &amp; scale</h2>
                <p style={{ fontSize: 13, lineHeight: 1.5, color: "var(--ink-soft)", margin: "0 0 10px" }}>
                  A log-radial projection compresses outer distances so Mercury through the
                  heliopause fit on one canvas. Switch to linear to see why that compression
                  is necessary — almost the whole tour collapses near the Sun.
                </p>
                <label className="hist-toggle">
                  <input type="checkbox" checked={showOrbits} onChange={(e) => setShowOrbits(e.target.checked)} />
                  {flat ? "Show orbits" : "Show orbits & degree circle"}
                </label>
                <label className="hist-toggle" style={{ marginTop: 8 }}>
                  <input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} />
                  Show planet labels
                </label>
                <div className="scale-toggle" role="radiogroup" aria-label="Distance scale">
                  <button
                    type="button"
                    className={`scale-opt ${scaleMode === "log" ? "active" : ""}`}
                    onClick={() => setScaleMode("log")}
                  >
                    Log scale
                  </button>
                  <button
                    type="button"
                    className={`scale-opt ${scaleMode === "linear" ? "active" : ""}`}
                    onClick={() => setScaleMode("linear")}
                  >
                    Linear scale
                  </button>
                </div>
                <p style={{ fontSize: 13, lineHeight: 1.5, color: "var(--ink-soft)", margin: "12px 0 0" }}>
                  <a href={solarMapPath({ date: new Date(t).toISOString().slice(0, 10) })}>
                    The solar system on this day, without the voyage →
                  </a>
                </p>
              </>
            ) : lens === "plates" ? (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 12, color: "var(--brass)", letterSpacing: "0.08em" }}>
                    Imagery
                  </span>
                  <span className="conf-badge">{plateWaypoints.length} flybys</span>
                </div>
                <h2 style={{ margin: "4px 0 6px", fontSize: "1.3rem" }}>Pictures from the mission</h2>
                {plateWaypoints.length === 0 ? (
                  <div style={{ fontSize: 12, color: "var(--ink-soft)", fontStyle: "italic" }}>
                    No imagery recorded for this voyage yet.
                  </div>
                ) : (
                  plateWaypoints.map((wp) => (
                    <div className="plates-group" key={wp.id}>
                      <h3 className="plates-place">{wp.body}</h3>
                      <div className="plates-grid">
                        {(wp.media ?? []).map((m, i) => (
                          <figure className="plates-thumb" key={i}>
                            <button
                              type="button"
                              className="plates-thumb-btn"
                              onClick={() => setLightbox({ item: m, place: wp.body })}
                              aria-label={`View larger: ${m.caption}`}
                            >
                              <img src={m.url} alt={m.caption} loading="lazy" />
                            </button>
                            <figcaption>
                              <div className="plates-caption">{m.caption}</div>
                              {m.credit && <div className="plates-credit">{m.credit}</div>}
                              {m.source_url && (
                                <a href={m.source_url} target="_blank" rel="noreferrer" className="plates-source">
                                  source
                                </a>
                              )}
                            </figcaption>
                          </figure>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </>
            ) : (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 12, color: "var(--brass)", letterSpacing: "0.08em" }}>
                    Milestone {current.seq}
                  </span>
                  <span className="conf-badge">{current.confidence}</span>
                </div>
                <h2 style={{ margin: "4px 0 2px", fontSize: "1.3rem" }}>{bodyName}</h2>

                {lens === "log" ? (
                  <>
                    <div style={{ color: "var(--ink-soft)", fontSize: 13, fontStyle: "italic" }}>
                      {fmtAu(current.r_au)} from the Sun · θ {current.theta_deg.toFixed(1)}°
                    </div>
                    <div style={{ color: "var(--ink-soft)", fontSize: 13, margin: "6px 0" }}>
                      {formatRange(current)}
                    </div>
                    {current.event && <p style={{ margin: "8px 0", lineHeight: 1.5 }}>{current.event}</p>}

                    {flyby ? (
                      <FlybyLog
                        flyby={flyby}
                        t={hour}
                        onMoment={(at) => {
                          setPlaying(false);
                          setHour(at);
                        }}
                        onLeave={leaveFlyby}
                      />
                    ) : (
                      !flat &&
                      current.is_flyby &&
                      hasFlyby(voyage.slug, planetOf(current.body)) && (
                        <FlybyDoor body={current.body} onOpen={() => void openFlyby(milestoneLegs[missionIdx])} />
                      )
                    )}

                    {current.diary_excerpt ? (
                      <>
                        <blockquote
                          style={{
                            margin: "12px 0 6px",
                            paddingLeft: 12,
                            borderLeft: "3px solid var(--brass)",
                            fontStyle: "italic",
                            lineHeight: 1.55,
                          }}
                        >
                          “{current.diary_excerpt}”
                        </blockquote>
                        {current.diary_source_citation && (
                          <div style={{ fontSize: 12, color: "var(--ink-soft)" }}>
                            —{" "}
                            {current.diary_source_url ? (
                              <a href={current.diary_source_url} target="_blank" rel="noreferrer">
                                {current.diary_source_citation}
                              </a>
                            ) : (
                              current.diary_source_citation
                            )}
                          </div>
                        )}
                      </>
                    ) : (
                      <div style={{ fontSize: 12, color: "var(--ink-soft)", fontStyle: "italic" }}>
                        No verified mission note for this flyby yet.
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="instruments">
                      <div>
                        <span>Distance from Sun</span>
                        <strong>{fmtAu(rNow)}</strong>
                      </div>
                      <div>
                        <span>One-way light time</span>
                        <strong>{fmtLightTime(rNow)}</strong>
                      </div>
                      <div>
                        <span>Days since launch</span>
                        <strong>{daysSince.toLocaleString("en-GB")}</strong>
                      </div>
                      <div>
                        <span>Distance flown</span>
                        <strong>{fmtAu(totalAu)}</strong>
                      </div>
                      <div>
                        <span>Flybys made</span>
                        <strong>
                          {flybysMade} / {flybyLegs.length}
                        </strong>
                      </div>
                      <div>
                        <span>Position certainty</span>
                        <strong style={{ textTransform: "capitalize" }}>{current.confidence}</strong>
                      </div>
                    </div>
                    {current.date_note && <p className="surveyor-note">Mission note: {current.date_note}</p>}
                  </>
                )}
              </>
            )}

            {/* The controls the bar gave up. On a phone the log is a page, so
                it is where you already are when the mission stops — which
                makes it the home for stepping between flybys and the only
                honest place for the one that carries on. */}
            {isMobile && lens === "log" && !flyby && (
              <div className="log-actions">
                <button className="vt-step" onClick={() => stepStop(-1)} aria-label="Previous flyby">
                  <Icon name="stage-prev" size={18} />
                </button>
                <button
                  className="log-sail"
                  onClick={() => {
                    setPausedAt(null);
                    setPanelOpen(false);
                    resume();
                  }}
                >
                  Carry on
                  <Icon name="stage-next" size={16} />
                </button>
              </div>
            )}
          </DraggableWindow>
        )}
      </div>

      <TransportBar
        barRef={barRef}
        head={isMobile ? instruments : undefined}
        playing={playing}
        onTogglePlay={togglePlay}
        dateLabel={flyby ? flybyClock(hour) : dateLabel}
        tail={flyby ? (
          <button type="button" className="flyby-leave" onClick={leaveFlyby}>
            <Icon name="stage-prev" size={16} />
            Back to the voyage
          </button>
        ) : undefined}
        tracks={flyby ? [{
          key: "flyby",
          tab: "Flyby",
          plain: true,
          caption: `Past ${bodyName}`,
          marks: flyby.moments.map((m) => ({ id: m.t, at: m.t, label: momentName(m, flyby.planet) })),
          onMark: (at) => {
            setPlaying(false);
            setHour(at);
          },
        }] : [
          {
            key: "voyage",
            tab: "Mission",
            caption: bodyName ? `Near ${bodyName}` : "",
            marks: milestoneLegs.map((l) => ({ id: l.wp.id, at: l.arrival, label: l.wp.body })),
            segmented: true,
            onMark: (at) => {
              setPlaying(false);
              openLog(at);
            },
          },
          ...(isMobile
            ? [
                {
                  key: "world",
                  tab: "World",
                  caption: worldNow ? worldNow.title : "",
                  marks: events.map((ev) => ({
                    id: ev.title,
                    at: ev.time,
                    label: ev.title,
                    className: `cat-${ev.category}`,
                  })),
                },
              ]
            : []),
        ]}
        activeTrack={track}
        onTrack={setTrack}
        t={flyby ? hour : t}
        min={flyby ? flyby.start : minTime}
        max={flyby ? flyby.end : maxTime}
        step={flyby ? 60_000 : DAY}
        onScrub={(next) => {
          setPlaying(false);
          if (flyby) setHour(next);
          else setT(next);
        }}
        autopause={autopause}
        onAutopause={setAutopause}
        lexicon={{
          timeline: flyby ? "Flyby timeline" : "Mission timeline",
          autopause: "Pause at each flyby & event",
        }}
        phone={isMobile}
      />

      {lightbox && (
        <div className="plates-lightbox" onClick={() => setLightbox(null)}>
          <div className="plates-lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <button
              className="plates-lightbox-close"
              onClick={() => setLightbox(null)}
              aria-label="Close"
              title="Close"
            >
              ×
            </button>
            <img src={lightbox.item.url} alt={lightbox.item.caption} />
            <div className="plates-lightbox-cap">
              <div>
                <strong>{lightbox.place}</strong> — {lightbox.item.caption}
              </div>
              {lightbox.item.credit && <div className="plates-lightbox-credit">{lightbox.item.credit}</div>}
              {lightbox.item.source_url && (
                <a href={lightbox.item.source_url} target="_blank" rel="noreferrer">
                  source
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
