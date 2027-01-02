"use client";

/**
 * PROTOTYPE of the second map of the Cassini voyage: thirteen years round
 * Saturn, with nine of its stages. It belongs to no published voyage yet, so
 * app/prototype/cassini answers only off the live site, and nothing links to it.
 *
 * The figures are measured; the accounts are drafts, each on its named sources
 * (lib/cassini-stages.ts), and the panel says so.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import AtlasBrowser from "@/components/AtlasBrowser";
import DraggableWindow from "@/components/DraggableWindow";
import Icon from "@/components/Icon";
import { flybyClock } from "@/components/map/FlybyLog";
import MapNote from "@/components/map/MapNote";
import MapTop from "@/components/map/MapTop";
import TransportBar from "@/components/map/TransportBar";
import { CASSINI_STAGES, type StageParagraph } from "@/lib/cassini-stages";
import { useLayoutMode } from "@/lib/layout";
import { apart } from "@/lib/flybys";
import { formatKm } from "@/lib/moon-ephemeris";
import { REALMS } from "@/lib/realms";
import { billionKm, loadTour, nameOf, ridePace, tourPace, type Ride, type Tour } from "@/lib/tours";
import { useEdgeStack } from "@/lib/useEdgeStack";
import { PLAYBACK_TICK_MS } from "@/lib/voyage-motion";

const SaturnTour = dynamic(() => import("@/components/SaturnTour"), { ssr: false });

const SPACE = REALMS.find((r) => r.id === "space")!;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const PANEL_PX = 360;
const ZOOM_STEP = 1.45;
const WHOLE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** How fast the clock runs, in words: the reader is told when it jumps. */
function paceWords(msPerSecond: number): string {
  const days = msPerSecond / DAY;
  if (days >= 45) return "Two months a second";
  if (days >= 1.5) return `${Math.round(days)} days a second`;
  const minutes = msPerSecond / 60_000;
  if (minutes >= 50) return minutes < 75 ? "An hour a second" : `${(minutes / 60).toFixed(1)} hours a second`;
  return minutes < 1.5 ? "A minute a second" : `${Math.round(minutes)} minutes a second`;
}

const CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

/** A paragraph of the account, and the numbers of the sources it rests on. */
function Told({ text, from }: StageParagraph) {
  return (
    <p className="tour-told">
      {text} <span className="tour-refs">[{from.map((n) => n + 1).join(", ")}]</span>
    </p>
  );
}

/** What was measured at a meeting: how near, and how fast. */
function figuresOf({ stop, craftAt, look, end }: Ride): [string, string][] {
  if (look)
    return [
      ["From Saturn", formatKm(stop.km)],
      ["From Earth", billionKm(apart(look.earthAt(stop.at), craftAt(stop.at)))],
    ];
  const planet = stop.body === "saturn";
  return [
    [stop.at > end - 60_000 ? "Above the clouds" : planet ? "Nearest the clouds" : "Nearest the ground", formatKm(stop.aboveKm)],
    [`Speed past ${nameOf(stop.body)}`, `${stop.kmS.toFixed(1)} km/s`],
  ];
}

export default function SaturnTourExperience() {
  const [data, setData] = useState<{ tour: Tour; rides: Ride[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [t, setT] = useState(0);
  const [ride, setRide] = useState<Ride | null>(null);
  const [playing, setPlaying] = useState(false);
  /** The meeting the log is open at: its stage may tell another beside it. */
  const [told, setTold] = useState(0);
  const [panel, setPanel] = useState(true);
  const [free, setFree] = useState(false);
  const [viewSeq, setViewSeq] = useState(0);
  const [zoom, setZoom] = useState({ seq: 0, factor: 1 });
  const [pickerOpen, setPickerOpen] = useState(false);
  const phone = useLayoutMode() === "phone";
  const barRef = useRef<HTMLDivElement | null>(null);
  const noteRef = useRef<HTMLDivElement | null>(null);
  useEdgeStack({ bar: barRef, note: noteRef });

  const lookAgain = useCallback(() => {
    setFree(false);
    setViewSeq((n) => n + 1);
  }, []);
  const enter = useCallback(
    (next: Ride, all: Ride[], play: boolean) => {
      setRide(next);
      setTold(all.indexOf(next));
      setT(next.start);
      setPlaying(play);
      lookAgain();
    },
    [lookAgain]
  );
  const leave = useCallback(
    (from: Ride) => {
      setRide(null);
      setT(from.stop.at);
      setPlaying(false);
      setPanel(true);
      lookAgain();
    },
    [lookAgain]
  );

  /* The address may ask for a stage, and to open inside it. */
  useEffect(() => {
    loadTour().then((got) => {
      setData(got);
      const ask = new URLSearchParams(window.location.search);
      const i = Math.max(0, got.rides.findIndex((r) => r.stop.key === ask.get("stage") || r.stop.stage === ask.get("stage")));
      setTold(i);
      setT(got.rides[i].stop.at);
      if (ask.has("ride")) {
        enter(got.rides[i], got.rides, false);
        const at = Date.parse(ask.get("ride") ?? "");
        if (at >= got.rides[i].start && at <= got.rides[i].end) setT(at);
      }
    }, () => setFailed(true));
  }, [enter]);

  const pace = !data ? 0 : ride ? ridePace(ride, t) * HOUR : tourPace(data.rides, t) * DAY;
  const clock = useRef({ t, pace });
  clock.current = { t, pace };
  useEffect(() => {
    if (!playing || !data) return;
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      const passed = Math.min(0.25, (now - last) / 1000) * clock.current.pace;
      last = now;
      const was = clock.current.t;
      const to = was + passed;
      if (ride) {
        setT(Math.min(ride.end, to));
        if (to >= ride.end) {
          // Out of the meeting and on with the years.
          setRide(null);
          lookAgain();
        }
        return;
      }
      const next = data.rides.find((r) => was < r.start && to >= r.start);
      if (next) return enter(next, data.rides, true);
      setT(Math.min(data.tour.end, to));
      if (to >= data.tour.end) setPlaying(false);
    }, PLAYBACK_TICK_MS);
    return () => clearInterval(id);
  }, [playing, data, ride, enter, lookAgain]);

  const togglePlay = () => {
    if (!data) return;
    if (playing) return setPlaying(false);
    if (ride) {
      if (t >= ride.end) setT(ride.start);
    } else {
      // From a stage, its meeting; from the end, the beginning.
      const here = data.rides.find((r) => t >= r.start && t < r.end);
      if (here) return enter(here, data.rides, true);
      if (t >= data.tour.end) setT(data.tour.start);
    }
    setPlaying(true);
  };
  const toStage = (i: number) => {
    if (!data) return;
    setPlaying(false);
    setRide(null);
    setTold(i);
    setT(data.rides[i].stop.at);
    setPanel(true);
    lookAgain();
  };

  const stage = data?.rides[told];
  const words = stage && CASSINI_STAGES[stage.stop.stage];
  const met = ride && nameOf(ride.stop.body);
  const passes = data?.rides.filter((r) => r.stop.stage === stage?.stop.stage) ?? [];
  const stages = data?.rides.filter((r, i) => data.rides.findIndex((o) => o.stop.stage === r.stop.stage) === i) ?? [];
  const years = data ? Math.floor((data.tour.end - data.tour.start) / (365.25 * DAY)) : 0;
  const leaveDoor = ride && (
    <button type="button" className="flyby-leave" onClick={() => leave(ride)}>
      <Icon name="stage-prev" size={16} />
      Back to the whole tour
    </button>
  );

  return (
    <div className={SPACE.register} style={{ position: "relative", height: "100dvh", overflow: "hidden" }}>
      <h1 className="sr-only">Cassini round Saturn, a prototype — Terraveler</h1>
      <MapTop
        title="Cassini at Saturn, a prototype"
        realm={SPACE.label}
        pickerOpen={pickerOpen}
        onTogglePicker={() => setPickerOpen((o) => !o)}
      />
      {pickerOpen && <AtlasBrowser onClose={() => setPickerOpen(false)} />}

      <div className={`sky-stage${phone && panel ? " has-sheet" : ""}`}>
        {data && (
          <SaturnTour
            tour={data.tour}
            rides={data.rides}
            ride={ride}
            t={t}
            free={free}
            onFree={() => setFree(true)}
            viewSeq={viewSeq}
            zoom={zoom}
            covered={panel && !phone ? PANEL_PX + 24 : 0}
          />
        )}
        {failed && <p className="tour-flat">The path of Cassini did not arrive. Reload the page to try again.</p>}
      </div>

      {phone ? (
        (free || ride) && (
          <button type="button" className="aim-one" onClick={free ? lookAgain : () => leave(ride!)}>
            <Icon name={free && ride ? "voyager" : "saturn"} size={18} />
            {free && ride ? "Ride along" : "Whole tour"}
          </button>
        )
      ) : (
        <div className="aim-rail" role="group" aria-label="View">
          <div className="aim-zoom">
            <button type="button" className="aim-btn" aria-label="Zoom in" onClick={() => setZoom((z) => ({ seq: z.seq + 1, factor: 1 / ZOOM_STEP }))}>
              <Icon name="plus" size={18} />
            </button>
            <button type="button" className="aim-btn" aria-label="Zoom out" onClick={() => setZoom((z) => ({ seq: z.seq + 1, factor: ZOOM_STEP }))}>
              <Icon name="minus" size={18} />
            </button>
          </div>
          <button type="button" className="aim-btn" aria-pressed={!ride && !free} onClick={() => (ride ? leave(ride) : lookAgain())}>
            <Icon name="saturn" size={20} />
            <span>Whole tour</span>
          </button>
          <button
            type="button"
            className="aim-btn"
            aria-pressed={!!ride && !free}
            disabled={!stage}
            onClick={() => (ride ? lookAgain() : enter(stage!, data!.rides, true))}
          >
            <Icon name="voyager" size={20} />
            <span>Ride along</span>
          </button>
        </div>
      )}

      <MapNote className="orbit-note" ref={noteRef} label="How these positions were got" short="JPL">
        {ride ? (
          <>
            {ride.look
              ? "Seen from where Cassini was, through a long lens. Saturn, Earth and the Sun from JPL Horizons. Light that left Earth at 21:27 UTC, the hour of the picture, came at 22:47. The Moon is too near Earth to be told apart. Saturn’s other moons are within 5° of their places."
              : `Path of the craft${met === "Saturn" ? "" : ` and place of ${met}`} from JPL Horizons, one scale for all.`}
            {ride.burn && " The engine was on where the record shows the craft losing speed that Saturn did not take."}
            {ride.stop.body === "phoebe" && " We have no map of Phoebe: its globe is plain, and rounder than it is."}
            {ride.lander?.predicted &&
              ` Huygens is on the path foreseen for it on 6 January 2005, which comes down at ${CLOCK.format(ride.lander.down)} UTC: Horizons does not hold the one it flew. It touched the ground at ${CLOCK.format(ride.lander.touched)}.`}
            {!ride.look && " The craft is drawn far larger than it is."}
          </>
        ) : (
          <>
            {years} years of Cassini’s path from JPL Horizons, and one scale for every distance and size: a dot marks a moon
            too small to be drawn. Moons on circles fitted to Horizons, within 5°, and where Horizons has them when they are
            met. Phoebe is shown only on the way in.
          </>
        )}
      </MapNote>

      {panel && data && stage && words && (
        <DraggableWindow
          title="Mission Log"
          className={phone ? "is-body" : "is-flyby"}
          width={PANEL_PX}
          onClose={() => setPanel(false)}
          initial={{ right: "var(--aim-clear)", top: 72 }}
        >
          <div className="flyby-log">
            <p className="tour-date">{WHOLE.format(stage.stop.at)}</p>
            <h2 className="tour-title">{words.title}</h2>
            <p>{words.told}</p>
            <div className="instruments">
              {figuresOf(stage).map(([what, much]) => (
                <div key={what}>
                  <span>{what}</span>
                  <strong>{much}</strong>
                </div>
              ))}
            </div>
            {!ride &&
              passes.map((r) => (
                <button key={r.stop.key} type="button" className="flyby-door" onClick={() => enter(r, data.rides, true)}>
                  <Icon name="voyager" size={22} />
                  <span>
                    <strong>{words.doors[r.stop.key].label}</strong>
                    {words.doors[r.stop.key].how}
                  </span>
                  <Icon name="stage-next" size={16} />
                </button>
              ))}
            {words.account.map((p) => (
              <Told key={p.text} {...p} />
            ))}
            {words.lost && (
              <section className="tour-lost">
                <h3>What was lost</h3>
                <Told {...words.lost} />
              </section>
            )}
            <h3 className="tour-head">Sources</h3>
            <ol className="tour-sources">
              {words.sources.map((s) => (
                <li key={s.url}>
                  <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a>, {s.rights}
                </li>
              ))}
            </ol>
            <h3 className="tour-head">Stages</h3>
            <ol className="flyby-moments">
              {stages.map((r) => (
                <li key={r.stop.stage}>
                  <button
                    type="button"
                    data-past=""
                    aria-current={r.stop.stage === stage.stop.stage ? "step" : undefined}
                    onClick={() => toStage(data.rides.indexOf(r))}
                  >
                    <time dateTime={new Date(r.stop.at).toISOString()}>{new Date(r.stop.at).toISOString().slice(0, 10)}</time>
                    <span>{CASSINI_STAGES[r.stop.stage].title}</span>
                  </button>
                </li>
              ))}
            </ol>
            <p className="tour-owed">
              Prototype, with the nine stages round Saturn of the twelve proposed. The accounts are drafts: no editor has
              checked them yet, and no quotation has been chosen.
            </p>
          </div>
        </DraggableWindow>
      )}

      {/* There from the first paint: the edge of the map is measured on it. */}
      <TransportBar
        barRef={barRef}
        playing={playing}
        onTogglePlay={togglePlay}
        dateLabel={!data ? "" : ride ? flybyClock(t) : WHOLE.format(t)}
        tracks={[
          {
            key: ride ? "ride" : "tour",
            tab: "Mission",
            plain: true,
            caption: playing ? paceWords(pace) : ride ? `At ${met}` : "Round Saturn",
            marks: (ride ? [ride] : data?.rides ?? []).map((r) => ({ id: r.stop.key, at: r.stop.at, label: CASSINI_STAGES[r.stop.stage].title })),
            onMark: (at) => (ride ? setT(at) : toStage(data!.rides.findIndex((r) => r.stop.at === at))),
          },
        ]}
        activeTrack="tour"
        onTrack={() => {}}
        t={t}
        min={ride ? ride.start : data?.tour.start ?? 0}
        max={ride ? ride.end : data?.tour.end ?? 0}
        step={ride ? 10_000 : DAY}
        onScrub={(next) => {
          setPlaying(false);
          // Whole days from the start never land on the last hour.
          setT(!ride && data && next > data.tour.end - DAY ? data.tour.end : next);
        }}
        autopause={false}
        onAutopause={() => {}}
        tail={
          leaveDoor ?? (
            <button type="button" className="flyby-leave" onClick={() => setPanel((o) => !o)}>
              {panel ? "Close the log" : "Open the log"}
            </button>
          )
        }
        head={
          phone ? (
            <div className="rail-tabs" role="group" aria-label="Instruments">
              <button type="button" className={`rail-tab${panel ? " active" : ""}`} aria-expanded={panel} onClick={() => setPanel((o) => !o)}>
                <Icon name="voyager" size={17} />
                <span className="rail-label">Log</span>
              </button>
            </div>
          ) : undefined
        }
        lexicon={{ timeline: ride ? "Timeline of the meeting" : "Timeline of the tour", autopause: "" }}
        phone={phone}
      />
    </div>
  );
}
