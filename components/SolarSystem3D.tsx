"use client";

/**
 * SolarSystem3D — the immersive three.js orrery. It is a map, and neutral: the
 * Sun, the planets, their moons and the sky, on any day. A journey is one
 * optional prop, `voyage`, and everything drawn for it comes from
 * components/solar/voyage-layer.ts (docs/NEUTRAL_MAP.md).
 *
 * The bodies stand in two different sets of places. Under a voyage they follow
 * the round mean-longitude law its own waypoints were computed with, so the
 * route meets its planets. On the neutral map, where the reader picks the day,
 * they follow their true ellipses (lib/solar-ephemeris.ts).
 *
 * Without WebGL it falls back to components/SolarSystemMap.tsx, a flat SVG.
 *
 * What is where:
 *  - lib/orrery-camera.ts        where the camera stands (pure, tested)
 *  - components/solar/bodies.ts  what the Sun, planets, rings and probe look like
 *  - components/solar/degree-circle.ts  the graduated brass circle round them
 *  - components/solar/sky.ts     the stars behind, and the constellations
 *  - lib/orrery-truth.ts         from drawn sizes to true ones
 *  - here                        the scene, the clock, the pointer, the labels
 *
 * The scene was first adapted from N3rson/Solar-System-3D (MIT); see
 * public/textures/CREDITS.md for texture + rendering credits. Its bloom and
 * outline passes are gone: they hid the Sun's disc, painted over the stars and
 * cost the canvas its antialiasing. The scene is drawn straight to the canvas.
 *
 * Vanilla three.js (NOT react-three-fiber): the scene is built exactly once,
 * inside a single mount-effect. Every prop that changes over the component's
 * life (t, scale, showOrbits, showLabels, activeArrival, view, zoom, the
 * path arrays, ...) is written into `propsRef` on every render and read back
 * inside the rAF loop — so prop changes never tear down or rebuild the
 * scene, they just change what the next frame draws.
 */
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import SolarSystemMap from "@/components/SolarSystemMap";
import {
  buildBelt,
  buildCircle,
  buildOrbit,
  buildPins,
  buildPlanet,
  buildSun,
  eclipticToWorld,
  ORBIT_STEPS,
  type Orbit,
  type PlanetModel,
} from "@/components/solar/bodies";
import { buildDegreeCircle } from "@/components/solar/degree-circle";
import { aroundPlanet } from "@/components/solar/flyby-path";
import { buildSky } from "@/components/solar/sky";
import { buildVoyageLayer, planetOf, type VoyageDrawing } from "@/components/solar/voyage-layer";
import { R_SUN, HELIOPAUSE_AU, REF_PLANETS, projectRadius, type ScaleMode } from "@/lib/orrery-scale";
import {
  CAMERA_FOV,
  PLANET_RADII,
  PLANET_REACH,
  FARTHEST,
  bodyScale,
  cameraPosition,
  deepFlightLength,
  deepFlightShot,
  flightShot,
  flybyCloseness,
  followShot,
  moonShot,
  bodyAt,
  nearestLook,
  overviewShot,
  passShot,
  planetShot,
  rideShot,
  shortestTurn,
  sunShot,
  zoomShot,
  type Encounter,
  type OnScreen,
  type OrreryView,
  type Shot,
} from "@/lib/orrery-camera";
import { buildMoons, MOON_BLANKS, MOON_TEXTURES, type MoonModel, type MoonSystem } from "@/components/solar/moons";
import {
  formatKm,
  isMoon,
  moonMoment,
  moonPeriodDays,
  MOONS,
  moonsOf,
  visitOn,
  type MoonName,
} from "@/lib/moon-ephemeris";
import { moonExtent, MOONS_FROM_PX, MOONS_FULL_PX, PLANET_RADIUS_KM } from "@/lib/orrery-moons";
import { bodyRadiusAt, orbitAt, reachAt, stretchAt } from "@/lib/orrery-truth";
import { ALL_PLANETS, planetPositionAu } from "@/lib/planet-ephemeris";
import { apart, nearestMoon, type Flyby } from "@/lib/flybys";
import { nameOf } from "@/lib/solar-bodies";
import { ALL_BODIES, heliocentricAu, isPlanetName, orbitAu, type Au, type BodyName } from "@/lib/solar-ephemeris";

export type CameraMode = "cinematic" | "free";

type Props = {
  /** The journey drawn over the map. Without one the map is neutral: no route,
   *  no craft, no mark of anything that happened. Read once, at mount. */
  voyage?: VoyageDrawing;
  scale: ScaleMode;
  showOrbits: boolean;
  showLabels: boolean;
  /** One scale for every distance and size. The neutral map only. */
  trueScale?: boolean;
  showConstellations?: boolean;
  /** Scrubber time (ms, same axis as everywhere else in the app). */
  t: number;
  /** What the camera frames. Changing it flies there. */
  view: OrreryView;
  /** Rises when the reader asks for a view, even the one already in force:
   *  that is how a view is had back after looking around by hand. */
  viewSeq: number;
  /** "free" while the reader's own hand holds the camera. It stays so until
   *  they ask for a view: nothing here takes the camera back on its own. */
  cameraMode: CameraMode;
  /** The reader dragged, scrolled or pinched. */
  onCameraModeChange?: (mode: CameraMode) => void;
  /** One press of a zoom button; applied once for each new `seq`. */
  zoom: { seq: number; factor: number };
  /** Optional: a planet or the Sun was clicked in the scene. */
  onBodyClick?: (view: OrreryView) => void;
  /** Is the timeline advancing on its own? */
  playing?: boolean;
  /** The clock runs so slowly that moons can be watched going round. */
  slow?: boolean;
  /** Pixels of the right side taken by a panel: what is looked at stands in the
   *  middle of the rest. */
  covered?: number;
  /** Called once if there is no WebGL and the flat drawing stands in. */
  onFlat?: () => void;
};

const TEXTURE_BASE = "/textures/";
const PLANET_TEXTURES: Record<BodyName, string> = {
  mercury: "2k_mercury.jpg",
  venus: "2k_venus_atmosphere.webp",
  earth: "2k_earth_daymap.jpg",
  mars: "2k_mars.jpg",
  jupiter: "2k_jupiter.jpg",
  saturn: "2k_saturn.jpg",
  uranus: "2k_uranus.jpg",
  neptune: "2k_neptune_recoloured.webp",
  ceres: "2k_ceres.webp",
  pluto: "2k_pluto.webp",
};
/** Fetched only once a planet stands large in the frame. The cloudy
 *  ones have no finer map, and 2K already holds what there is of them. */
const NEAR_TEXTURES: Partial<Record<BodyName, string>> = {
  mercury: "4k_mercury.webp",
  earth: "4k_earth_daymap.webp",
  mars: "4k_mars.webp",
  jupiter: "4k_jupiter.webp",
  saturn: "4k_saturn.webp",
};
const NEAR_RADIUS_PX = 44; // drawn radius past which a 2K map starts to show

/** Hours for one turn. Only their order survives on screen — see spinOf. */
const DAY_HOURS: Record<BodyName, number> = {
  mercury: 1408,
  venus: 5833,
  earth: 23.9,
  mars: 24.6,
  jupiter: 9.9,
  saturn: 10.7,
  uranus: 17.2,
  neptune: 16.1,
  ceres: 9.1,
  pluto: 153,
};
/** Radians per second: compressed hard, so Jupiter is quick and Venus barely
 *  moves without either being a blur or a still. */
const spinOf = (key: BodyName) =>
  (BACKWARD.has(key) ? -0.16 : 0.16) * Math.pow(10 / DAY_HOURS[key], 0.45);
/** Seen from their north, by the IAU's rule for it, these two turn clockwise. */
const BACKWARD = new Set<BodyName>(["venus", "uranus"]);

// --- Clock and hand-off ----------------------------------------------------
const SWAY_PERIOD_S = 70; // one slow swing of the camera, there and back
const TARGET_TAU = 0.5; // s — the look-at point eases toward the live probe
const SHOT_TAU = 1.3; // s — distance and angles ease toward the wanted shot
const FLIGHT_MS = 2400; // from one view to another
const ZOOM_TAU = 0.18; // s — a press of a zoom button eases in
const DRAG_THRESHOLD_PX = 6;
const CAPTION_RADIUS_PX = 16; // drawn radius past which a planet's label gives its position
const MOON_TOUCH_PX = 13; // a moon answers to a finger, however small it is drawn
const TAP_REACH_PX = 24; // a fingertip covers 44 pixels and hides what it aims at
const PIN_REACH_PX = 9; // a mouse aims better
const PINCH_REACH_PX = 44; // two fingers never meet on the thing itself
const TRUTH_MS = 3200; // from the drawn proportions to the true ones
const RETICLE_PX = 9; // the ring round a pin under the pointer
const PIN_BELOW_PX = 1; // drawn radius under which a globe gives way to a pin
const ORBIT_KEEPS_MS = 2 * 365.25 * 86_400_000; // an ellipse turns too slowly to see
/** Where the neutral map is first seen from. In the 2020s and 30s it leaves
 *  the outer planets clear of the instruments at the edges. */
const OPENING_SIDE = { x: -0.17, z: 0.98 };
/** Edges of the main belt, AU: where Jupiter's pull clears it, at the 4:1 and
 *  2:1 resonances. */
const BELT_AU = [2.06, 3.27] as const;
const DWARF_COLORS = { ceres: "#a9a49b", pluto: "#cbb08f" } as const;
const AMBIENT_FRAME_MS = 32; // ~30fps when nothing but the scene is moving

/** What stands over the canvas and must not have a label behind it. */
const CHROME =
  ".map-wordmark, .map-atlas-door, .transport-bar, .world-strip, .orbit-note, .lens-rail, .aim-rail, .aim-one, .win";

function detectWebGL(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl2") || canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
    return !!gl;
  } catch {
    return false;
  }
}

function expSmooth(current: number, target: number, dtSec: number, tau: number): number {
  return current + (target - current) * (1 - Math.exp(-dtSec / tau));
}

/** What the graduated circle says of a planet, in figures. */
function positionNote([x, y, z]: Au): string {
  const longitude = Math.round((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  return `${longitude}° · ${Math.hypot(x, y, z).toFixed(2)} AU`;
}

/** What is known of a moon, in figures: how far out and how long a turn; or on
 *  the day of a flyby, how near the craft came to it. */
function moonNote(key: MoonName, pass: number | undefined, craft: string): string {
  if (pass !== undefined) return `${craft} at ${formatKm(pass)}`;
  const days = moonPeriodDays(key);
  return `${formatKm(MOONS[key].a_km, 4)} · ${days < 10 ? days.toFixed(2) : days.toFixed(1)} d`;
}

/** Beside the craft during a flyby: how far from the planet, and how fast. */
function craftNote(flyby: Flyby, t: number): string {
  const km = Math.hypot(...flyby.craftAt(t));
  return `${formatKm(km)} from ${nameOf(flyby.planet)}\n${flyby.speedsAt(t).planet.toFixed(1)} km/s`;
}

/** Where a body is, on the law the map in force keeps to. */
function placeUnderVoyage(key: BodyName, t: number): Au {
  if (!isPlanetName(key)) return heliocentricAu(key, t);
  const { x, y } = planetPositionAu(key, t);
  return [x, y, 0];
}

export default function SolarSystem3D(props: Props) {
  // Only the props the flat-SVG fallback JSX needs (below) or the one-time
  // scene setup needs are pulled out as locals; everything else (t, scale,
  // cameraMode, showOrbits, ...) is read every frame from `propsRef` inside
  // the mount-effect, so it's deliberately NOT destructured here.
  const { voyage, scale, showOrbits, showLabels } = props;

  const mountRef = useRef<HTMLDivElement>(null);
  const [webglOk, setWebglOk] = useState<boolean | null>(null);

  // Every prop the render loop needs, mirrored into a ref every render so
  // the mount-effect (which runs once) always reads the latest values.
  const propsRef = useRef(props);
  propsRef.current = props;

  // The render-on-demand loop below skips rendering when there is nothing new
  // to draw. A prop change while paused (a scrub, a toggle) is something new:
  // this deps-less effect asks for a frame after every React render.
  const wakeRef = useRef<() => void>(() => {});
  useEffect(() => {
    wakeRef.current();
  });

  useEffect(() => {
    const ok = detectWebGL();
    setWebglOk(ok);
    if (!ok) propsRef.current.onFlat?.();
  }, []);

  useEffect(() => {
    if (webglOk !== true) return;
    const mount = mountRef.current;
    if (!mount) return;

    let disposed = false;
    let needsRender = true;
    let chromeMoved = true;
    wakeRef.current = () => {
      needsRender = true;
      chromeMoved = true; // a panel may have opened over the scene
    };

    // --- environment ---------------------------------------------------
    const isTouch = window.matchMedia("(pointer: coarse)").matches;
    const lowPower = isTouch || (navigator.hardwareConcurrency ?? 8) <= 4;
    const reducedMotionMq = window.matchMedia("(prefers-reduced-motion: reduce)");
    let prefersReducedMotion = reducedMotionMq.matches;
    const onReducedMotionChange = (e: MediaQueryListEvent) => {
      prefersReducedMotion = e.matches;
      needsRender = true;
    };
    reducedMotionMq.addEventListener("change", onReducedMotionChange);

    const widthOf = () => Math.max(1, mount.clientWidth || window.innerWidth);
    const heightOf = () => Math.max(1, mount.clientHeight || window.innerHeight);

    // A canvas cannot read the cascade, so the register's own colours are read
    // off the container once and handed over.
    const css = getComputedStyle(mount);
    const token = (name: string, fallback: string) =>
      new THREE.Color(css.getPropertyValue(name).trim() || fallback);
    const routeColor = token("--route", "#6fd1ff");
    const brassColor = token("--brass", "#d8b25c");
    const brassTextColor = token("--brass-text", "#d8b25c");

    // --- renderer / scene / camera --------------------------------------
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(widthOf(), heightOf());
    renderer.setClearColor(0x05070d, 1); // the ground of .space::before
    renderer.domElement.style.position = "absolute";
    renderer.domElement.style.left = "0";
    renderer.domElement.style.top = "0";
    renderer.domElement.style.touchAction = "none";
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(CAMERA_FOV, widthOf() / heightOf(), 0.5, 4000);

    // --- lighting --------------------------------------------------------
    // The Sun lights everything alike: a real inverse square would leave
    // Neptune black. The faint lamp at the camera keeps night sides legible.
    scene.add(new THREE.AmbientLight(0x9fb2e0, 0.22));
    scene.add(new THREE.PointLight(0xfff4e2, 2.4, 0, 0));
    const readingLamp = new THREE.PointLight(0xaebfe8, 0.42, 0, 0);
    scene.add(readingLamp);

    const sky = buildSky({
      pixelRatio,
      // Cold where the orbits are brass: one is measured, the other a custom.
      line: token("--ink-soft", "#8b96b3"),
      onChange: () => {
        needsRender = true;
      },
    });
    scene.add(sky.group);
    // --- whose map it is -------------------------------------------------
    const neutral = !propsRef.current.voyage;
    const bodies: BodyName[] = neutral ? ALL_BODIES : ALL_PLANETS;
    /** A flyby is told on the planet's true place, the rest of a voyage on the
     *  circles its stages were placed by, and the map glides between the two. */
    const placeOf = (key: BodyName, t: number): Au => {
      if (neutral) return heliocentricAu(key, t);
      const drawn = placeUnderVoyage(key, t);
      if (truth === 0) return drawn;
      const real = heliocentricAu(key, t);
      return [0, 1, 2].map((i) => drawn[i] + (real[i] - drawn[i]) * truth) as unknown as Au;
    };
    const colorOf = (key: BodyName) =>
      REF_PLANETS.find((p) => p.name.toLowerCase() === key)?.color ?? DWARF_COLORS[key as keyof typeof DWARF_COLORS];
    /** 0 as drawn, 1 as it is; in between while it passes from one to the other. */
    let truth = neutral && propsRef.current.trueScale ? 1 : 0;
    let truthAt = truth;
    /** The flyby in the scene: the one that is open, and after it is closed the
     *  same one until the proportions are back. */
    let flown: Flyby | null = null;
    /** From AU to the scene, on the scale of the moment. */
    function toWorld(au: Au, out = new THREE.Vector3()): THREE.Vector3 {
      const r = Math.hypot(...au);
      return eclipticToWorld(au, out).multiplyScalar(orbitAt(r, propsRef.current.scale, truth) / r);
    }

    const sun = buildSun(R_SUN);
    scene.add(sun.group);
    const degrees = buildDegreeCircle({
      brass: brassColor,
      brassText: brassTextColor,
      route: routeColor,
      planetColors: bodies.map(colorOf),
      sunRadius: R_SUN,
    });
    scene.add(degrees.group);

    // --- planets -----------------------------------------------------------
    interface PlanetEntry extends PlanetModel {
      key: BodyName;
      displayName: string;
      /** Its radius as drawn now, in world units. */
      radius: number;
      /** Where it stands, AU. */
      au: Au;
      spin: number;
      /** The finer map has been asked for. */
      detailed: boolean;
      moons: MoonSystem | null;
      /** 0 to 1: how far its moons have come into view. */
      presence: number;
      /** Their maps have been asked for. */
      moonsMapped: boolean;
    }
    const planetHitObjects: THREE.Object3D[] = [];
    const planetEntries: PlanetEntry[] = bodies.map((key) => {
      const model = buildPlanet(key, PLANET_RADII[key], colorOf(key));
      model.mesh.userData = { kind: "body", view: key };
      scene.add(model.pivot);
      planetHitObjects.push(model.mesh);
      const moons = isPlanetName(key) ? buildMoons(key, brassColor) : null;
      if (moons) model.pivot.add(moons.group);
      return {
        ...model,
        key,
        displayName: nameOf(key),
        radius: PLANET_RADII[key],
        au: [1, 0, 0],
        spin: spinOf(key),
        detailed: false,
        moons,
        presence: 0,
        moonsMapped: false,
      };
    });
    interface MoonEntry extends MoonModel {
      home: PlanetEntry;
    }
    const moonEntries: MoonEntry[] = planetEntries.flatMap(
      (home) => home.moons?.moons.map((m) => Object.assign(m, { home })) ?? []
    );
    /** Where a moon stands in the scene; its own position is in its planet's. */
    const moonAt = (m: MoonEntry, out = new THREE.Vector3()) =>
      out.copy(m.mesh.position).multiplyScalar(m.home.pivot.scale.x).add(m.home.pivot.position);

    /** The Sun's radius as drawn now. */
    let sunNow = R_SUN;
    const sunHit = new THREE.Mesh(new THREE.SphereGeometry(R_SUN, 24, 16), new THREE.MeshBasicMaterial());
    sunHit.visible = false; // the raycaster still finds it
    sunHit.userData = { kind: "body", view: "sun" };
    sun.group.add(sunHit);
    planetHitObjects.push(sunHit);

    // --- orbits: round under a voyage, true ellipses on the neutral map -------
    const orbits: Orbit[] = bodies.map((key) => buildOrbit(colorOf(key), brassColor));
    const orbitGroup = new THREE.Group();
    orbitGroup.add(...orbits.map((o) => o.line));
    // Dashed, because it is a boundary somebody inferred and not a road.
    const heliopause = buildCircle(
      1,
      new THREE.LineDashedMaterial({ color: brassColor, transparent: true, opacity: 0.5, dashSize: 1, gapSize: 1 }),
      256
    );
    orbitGroup.add(heliopause);
    const belt = neutral ? buildBelt(brassColor) : null;
    if (belt) orbitGroup.add(belt.mesh);
    scene.add(orbitGroup);
    /** The ellipses themselves, in AU: only their projection changes often. */
    let ellipses: Au[][] = [];
    let ellipsesOf = NaN;
    const orbitPoints = Array.from({ length: ORBIT_STEPS + 1 }, () => new THREE.Vector3());
    function layOrbits() {
      const { scale: scaleMode } = propsRef.current;
      bodies.forEach((key, i) => {
        if (neutral) ellipses[i].forEach((au, s) => toWorld(au, orbitPoints[s]));
        else {
          const r = projectRadius(REF_PLANETS[i].r_au, scaleMode);
          orbitPoints.forEach((p, s) => {
            const a = (s / ORBIT_STEPS) * Math.PI * 2;
            p.set(r * Math.cos(a), 0, -r * Math.sin(a));
          });
        }
        orbits[i].shape(orbitPoints);
      });
      const edge = orbitAt(HELIOPAUSE_AU, scaleMode, truth);
      heliopause.scale.setScalar(edge);
      const dashes = heliopause.material as THREE.LineDashedMaterial;
      dashes.dashSize = dashes.gapSize = 5 / edge;
      belt?.reach(orbitAt(BELT_AU[0], scaleMode, truth), orbitAt(BELT_AU[1], scaleMode, truth));
    }

    // --- the journey, if there is one -----------------------------------------
    const layer = propsRef.current.voyage
      ? buildVoyageLayer(propsRef.current.voyage.waypoints, { route: routeColor, brass: brassColor }, scene)
      : null;
    const marks = layer?.marks ?? [];
    const waypointHitObjects = marks.map((m) => m.hit);
    degrees.probeShown(!!layer);

    // --- pins: what stands for a globe too small to draw ----------------------
    const pins = buildPins(
      [
        { color: "#ffd27a", px: 5 },
        ...bodies.map((key) => ({ color: colorOf(key), px: 4 })),
        ...moonEntries.map(() => ({ color: brassTextColor, px: 3 })),
      ],
      pixelRatio
    );
    scene.add(pins.points);

    // --- hover reticle ---------------------------------------------------------
    const reticle = buildCircle(1, new THREE.LineBasicMaterial({ color: brassColor }));
    reticle.geometry.rotateX(Math.PI / 2); // upright, so lookAt faces it to the camera
    reticle.visible = false;
    scene.add(reticle);

    // --- DOM labels (imperative, not React state) ----------------------------
    const labelLayer = document.createElement("div");
    labelLayer.className = "orrery3d-labels";
    mount.appendChild(labelLayer);

    interface Label {
      el: HTMLDivElement;
      /** The second line: a position, shown only where there is room to care. */
      note: HTMLSpanElement;
      /** Which side of the thing it stands on, so neighbours do not fight. */
      side: "above" | "below" | "right";
      w: number;
      h: number;
      /** Where it is printed now, which answers to a tap like the thing does. */
      box?: { l: number; t: number; r: number; b: number } | null;
    }
    function makeLabel(text: string, voice: "planet" | "encounter" | "probe" | "moon" | "zone" | "sky", side: Label["side"]): Label {
      const el = document.createElement("div");
      el.className = `orrery3d-label is-${voice}`;
      const note = document.createElement("span");
      note.className = "orrery3d-label-note";
      el.append(text, note);
      labelLayer.appendChild(el);
      return { el, note, side, w: 0, h: 0 };
    }
    function setNote(label: Label, text: string) {
      if (label.note.textContent === text) return;
      label.note.textContent = text;
      label.w = 0; // measured again
    }
    const planetLabels = planetEntries.map((p) => makeLabel(p.displayName, "planet", "below"));
    const waypointLabels = marks.map((m) => makeLabel(m.text, "encounter", "above"));
    const moonLabels = moonEntries.map((m) => makeLabel(MOONS[m.key].name, "moon", "below"));
    const probeLabel = makeLabel(propsRef.current.voyage?.probeName ?? "", "probe", "right");
    const sunLabel = makeLabel(nameOf("sun"), "planet", "below");
    const beltLabel = makeLabel(belt ? "Asteroid belt" : "", "zone", "below");
    /** Made when the constellations are first asked for. */
    let skyLabels: Label[] = [];
    const allLabels = [probeLabel, sunLabel, beltLabel, ...waypointLabels, ...planetLabels, ...moonLabels];
    // The face arrives after the first frame and changes every width.
    const machineFace = css.getPropertyValue("--font-mono").trim() || "monospace";
    degrees.letter(machineFace);
    void document.fonts?.ready.then(() => {
      if (disposed) return;
      for (const l of [...allLabels, ...skyLabels]) l.w = 0;
      degrees.letter(machineFace);
      needsRender = true;
    });

    interface Box {
      l: number;
      t: number;
      r: number;
      b: number;
    }
    /** The instruments are translucent, so a label behind one reads through it
     *  and spoils both. Their ground counts as taken before any label asks. */
    let chrome: Box[] = [];
    function measureChrome() {
      chromeMoved = false;
      const o = mount!.getBoundingClientRect();
      chrome = [...document.querySelectorAll(CHROME)].map((el) => {
        const r = el.getBoundingClientRect();
        return { l: r.left - o.left, t: r.top - o.top, r: r.right - o.left, b: r.bottom - o.top };
      });
    }

    const projected = new THREE.Vector3();
    const taken: Box[] = [];
    const PX = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2));
    /** CSS pixels covered by `size` world units standing at `at`. */
    const pixels = (size: number, at: THREE.Vector3) => (size * heightOf()) / 2 / PX / camera.position.distanceTo(at);
    const sight = new THREE.Vector3();
    const toBody = new THREE.Vector3();
    const hiding = new THREE.Vector3();
    /** Is there a globe between the eye and this point? A name printed on the
     *  Sun for a planet behind it names the wrong thing. */
    function hidden(at: THREE.Vector3): boolean {
      sight.subVectors(at, camera.position);
      const far = sight.length();
      sight.divideScalar(far);
      const blocks = (centre: THREE.Vector3, r: number) => {
        toBody.subVectors(centre, camera.position);
        const along = toBody.dot(sight);
        return along > 0 && along < far - r && toBody.lengthSq() - along * along < r * r;
      };
      return (
        blocks(sun.group.position, sunNow) ||
        planetEntries.some((e) => blocks(e.pivot.position, e.radius)) ||
        moonEntries.some(
          (m) => m.mesh.visible && m.home.moons!.group.visible && blocks(moonAt(m, hiding), m.radius)
        )
      );
    }
    function unprint(label: Label) {
      label.el.style.opacity = "0";
      label.box = null;
    }
    /** Labels are placed in order of importance; one that would land on a
     *  label already standing stays out. */
    function placeLabel(label: Label, at: THREE.Vector3, radius: number, w: number, h: number) {
      const hide = () => unprint(label);
      projected.copy(at).project(camera);
      if (projected.z > 1 || !label.el.textContent || hidden(at)) return hide();
      if (label.w === 0) {
        label.w = label.el.offsetWidth;
        label.h = label.el.offsetHeight;
      }
      const px = (projected.x * 0.5 + 0.5) * w;
      const py = (-projected.y * 0.5 + 0.5) * h;
      const gap = pixels(radius, at) + 5;
      if (px < 0 || px > w || py < 0 || py > h) return hide();
      // With no room beside the thing it names, a name goes under it.
      const side = label.side === "right" && px + gap + label.w > w - 4 ? "below" : label.side;
      const wanted = side === "right" ? px + gap : px - label.w / 2;
      const left = Math.max(4, Math.min(w - label.w - 4, wanted)); // never cut by the edge
      const top = side === "above" ? py - gap - label.h : side === "below" ? py + gap : py - label.h / 2;
      const box = { l: left - 3, t: top - 1, r: left + label.w + 3, b: top + label.h + 1 };
      if (taken.some((o) => box.l < o.r && box.r > o.l && box.t < o.b && box.b > o.t)) return hide();
      taken.push(box);
      label.box = box;
      label.el.style.opacity = "1";
      label.el.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
    }

    // --- lazy texture loading: colored spheres first, textures swapped in ---
    function scheduleIdle(fn: () => void) {
      const ric = (
        window as unknown as { requestIdleCallback?: (cb: () => void, opts: { timeout: number }) => number }
      ).requestIdleCallback;
      // With a deadline: a scene that never stops moving may leave a slow
      // machine no idle moment at all, and the planets would stay blank.
      if (ric) ric(fn, { timeout: 800 });
      else setTimeout(fn, 50);
    }
    scheduleIdle(() => {
      if (disposed) return;
      const loader = new THREE.TextureLoader();
      const maxAniso = renderer.capabilities.getMaxAnisotropy();
      const load = (file: string, onDone: (tex: THREE.Texture) => void) => {
        loader.load(
          TEXTURE_BASE + file,
          (tex) => {
            if (disposed) {
              tex.dispose();
              return;
            }
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.anisotropy = maxAniso;
            onDone(tex);
            // The scene is usually at rest by now, and a texture that arrives
            // in a scene at rest is never seen unless it asks to be.
            needsRender = true;
          },
          undefined,
          () => {
            /* texture missing/blocked — keep the flat schematic color, no crash */
          }
        );
      };
      load("2k_sun.jpg", (tex) => sun.setMap(tex));
      for (const entry of planetEntries) {
        load(PLANET_TEXTURES[entry.key], (tex) => {
          if (entry.mesh.material.map) return tex.dispose(); // the finer one won
          entry.mesh.material.map = tex;
          entry.mesh.material.color.set(0xffffff); // the map brings its own colour
          entry.mesh.material.needsUpdate = true;
        });
        const ring = entry.ring;
        if (ring) {
          load("4k_saturn_ring_alpha.png", (tex) => {
            // One row of pixels read along its length: anisotropic filtering
            // sees no height in that and picks a level far too fine.
            tex.anisotropy = 1;
            ring.material.uniforms.uMap.value = tex;
            ring.material.uniforms.uReady.value = 1;
          });
        }
      }
    });

    // --- finer maps, for a planet that has come near -------------------------
    const saveData = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;
    const canDetail = renderer.capabilities.maxTextureSize >= 4096 && !saveData;
    /* Decoded off the main thread: a 4K map decoded on it would stall the very
       flight that brings the planet near. */
    const bitmaps = new THREE.ImageBitmapLoader();
    bitmaps.setOptions({ imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" });
    function loadFine(file: string, onDone: (tex: THREE.Texture) => void, colorSpace: string = THREE.SRGBColorSpace) {
      bitmaps.load(
        TEXTURE_BASE + file,
        (bitmap) => {
          if (disposed) return bitmap.close();
          const tex = new THREE.Texture(bitmap as unknown as HTMLImageElement);
          tex.flipY = false; // already turned while decoding
          tex.colorSpace = colorSpace as THREE.ColorSpace;
          tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
          tex.needsUpdate = true;
          onDone(tex);
          needsRender = true;
        },
        undefined,
        () => {
          /* the 2K map stays: coarser, never blank */
        }
      );
    }
    function detail(entry: PlanetEntry) {
      entry.detailed = true;
      const file = NEAR_TEXTURES[entry.key];
      if (!canDetail || !file) return;
      loadFine(file, (tex) => {
        entry.mesh.material.map?.dispose();
        entry.mesh.material.map = tex;
        entry.mesh.material.color.set(0xffffff);
        entry.mesh.material.needsUpdate = true;
      });
      const { earth } = entry;
      if (!earth) return;
      loadFine("4k_earth_nightmap.webp", (tex) => earth.setNight(tex));
      loadFine(
        "4k_earth_clouds.webp",
        (tex) => {
          earth.clouds.material.alphaMap = tex;
          earth.clouds.material.needsUpdate = true;
          earth.clouds.visible = true;
        },
        THREE.NoColorSpace
      );
    }

    function mapMoons(entry: PlanetEntry) {
      entry.moonsMapped = true;
      if (saveData) return; // their plain tones stand
      for (const moon of entry.moons?.moons ?? []) {
        const file = MOON_TEXTURES[moon.key];
        if (!file) continue;
        loadFine(file, (tex) => {
          moon.mesh.material.map = tex;
          moon.mesh.material.color.set(0xffffff);
          moon.mesh.material.needsUpdate = true;
        });
      }
    }

    // --- camera state (plain closure vars — not React state; this whole loop
    // lives inside one effect that owns them for its lifetime) ----------------
    let effectiveMode: CameraMode = propsRef.current.cameraMode;
    const pose: Shot = { target: { x: 0, y: 0, z: 0 }, distance: 1, azimuth: 0, elevation: 0 };
    const targetVec = new THREE.Vector3();
    let swayClock = 0;
    let aimed = { view: propsRef.current.view, seq: propsRef.current.viewSeq };
    let flight: { from: Shot; start: number; deep: boolean; ms?: number } | null = null;
    /** What the flown camera was about, and where that stood a frame ago. */
    let rode: OrreryView | null = null;
    const ridden = new THREE.Vector3();
    /** Zoom buttons: how much nearer or further than the shot's own distance. */
    let zoom = 1;
    let zoomWanted = 1;
    let zoomSeq = propsRef.current.zoom.seq;
    /** The same press while the hand holds the camera: what is left to dolly. */
    let dolly = 0;

    /** What the reader's fingers took hold of, which need not be what the last
     *  view was about: a pinch on Titan is about Titan, though Saturn was asked
     *  for. Only free look has it. */
    let held: OrreryView | null = null;
    const regarded = () => held ?? aimed.view;

    /** The thing a view is about, and how large it is. */
    const subject = new THREE.Vector3();
    function measureSubject(view: OrreryView, probeAt: THREE.Vector3): number {
      const p = propsRef.current;
      if (flown && (view === "probe" || view === "system")) {
        const home = homeOf(flown);
        subject.copy(home.pivot.position);
        return home.radius;
      }
      if (view === "probe" && layer) {
        subject.copy(probeAt);
        const near = prefersReducedMotion ? { amount: 0, at: null } : flybyCloseness(p.t, layer.flybys);
        if (near.at && near.amount > 0) {
          subject.lerp(new THREE.Vector3(near.at.x, near.at.radius * 0.7, near.at.z), near.amount);
          if (near.amount > 0.5) return near.at.radius;
        }
        return 5 * bodyScale(p.scale);
      }
      const moon = moonEntries.find((m) => m.key === view);
      if (moon) {
        moonAt(moon, subject);
        return moon.radius;
      }
      const entry = planetEntries.find((e) => e.key === view);
      if (entry) {
        subject.copy(entry.pivot.position);
        return entry.radius;
      }
      subject.set(0, 0, 0);
      return sunNow;
    }

    function wantedShot(view: OrreryView, probeAt: THREE.Vector3): Shot {
      const p = propsRef.current;
      const aspect = camera.aspect;
      const sway = prefersReducedMotion ? 0 : Math.sin((swayClock / SWAY_PERIOD_S) * Math.PI * 2);
      const launch = layer?.encounters[0] ?? OPENING_SIDE;
      if (view === "sun") return sunShot(launch, sunNow, aspect, sway);
      if (flown && (view === "probe" || view === "system")) {
        const home = homeOf(flown);
        const planet = home.pivot.position;
        const pass = { planet, radius: home.radius, craft: new THREE.Vector3().subVectors(probeAt, planet) };
        // Of the width, only what no panel lies over.
        const clear = (widthOf() - (propsRef.current.covered ?? 0)) / heightOf();
        if (view === "probe") return rideShot(pass, clear, sway);
        // A little beyond the sixth of the large moons, where the pass is decided.
        return passShot(pass, reachAt(flown.planet, moonsWithin(flown), truth) * 1.12, clear, sway);
      }
      if (view === "probe" && layer) {
        const near = prefersReducedMotion ? { amount: 0, at: null } : flybyCloseness(p.t, layer.flybys);
        return followShot(probeAt, near, aspect, sway);
      }
      const moon = moonEntries.find((m) => m.key === view);
      const entry = moon?.home ?? planetEntries.find((e) => e.key === view);
      if (!entry) return overviewShot(launch, aspect, sway, stretchAt(truth));
      // The shots are composed on the ecliptic, and then raised to where the
      // planet's own orbit has carried it.
      const at = entry.pivot.position;
      const raised = (shot: Shot): Shot => ({ ...shot, target: { ...shot.target, y: shot.target.y + at.y } });
      if (moon) {
        const own = moonAt(moon);
        own.y -= at.y;
        return raised(moonShot(at, own, moon.radius, aspect, sway));
      }
      // At true proportions the moons are too far out to be made room for.
      const room = entry.moons && isPlanetName(entry.key) ? moonExtent(entry.key) : undefined;
      const drawn = entry.pivot.scale.x * (1 - truth);
      const near: Encounter = {
        x: at.x,
        z: at.z,
        radius: entry.radius,
        arrival: 0,
        moons: room && { across: room.across * drawn, up: room.up * drawn },
      };
      return raised(planetShot(near, PLANET_REACH[entry.key] ?? 1, aspect, sway));
    }
    const homeOf = (f: Flyby) => planetEntries.find((e) => e.key === f.planet)!;
    /** How far out the whole pass is shown, km: to the last of the planet's
     *  moons, unless it goes round as far out as Iapetus. */
    const moonsWithin = (f: Flyby) =>
      Math.max(...moonsOf(f.planet).map((key) => MOONS[key].a_km).filter((km) => km < 30 * PLANET_RADIUS_KM[f.planet]));
    /** Where the planet of a flyby stood a frame ago, and how large. */
    const homeWas = { at: new THREE.Vector3(), radius: 0 };
    /** The planet covers eighty of its own radii during a flyby, and shrinks a
     *  thousandfold as it opens. The camera is carried along with both. */
    function carry(shot: Shot, from: THREE.Vector3, to: THREE.Vector3, by: number) {
      shot.target.x = to.x + (shot.target.x - from.x) * by;
      shot.target.y = to.y + (shot.target.y - from.y) * by;
      shot.target.z = to.z + (shot.target.z - from.z) * by;
      shot.distance *= by;
    }
    function setPose(shot: Shot) {
      pose.target = { ...shot.target };
      pose.distance = shot.distance;
      pose.azimuth = shot.azimuth;
      pose.elevation = shot.elevation;
    }
    function applyCamera() {
      const at = cameraPosition(pose);
      targetVec.set(pose.target.x, pose.target.y, pose.target.z);
      camera.position.set(at.x, at.y, at.z);
      camera.lookAt(targetVec);
    }

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxDistance = FARTHEST;
    controls.enabled = false;
    controls.zoomToCursor = true; // and seize() sets how far away that is

    /** While the hand holds the camera it still travels with what it was
     *  looking at, or a playing timeline would carry the thing off screen. */
    const carried = new THREE.Vector3();
    let subjectRadius = sunNow;
    function armControls() {
      controls.target.copy(targetVec);
      controls.minDistance = nearestLook(subjectRadius, pose.distance);
      controls.enabled = true;
    }
    function switchToFree() {
      if (effectiveMode === "free") return;
      armControls();
      controls.update();
      flight = null;
      dolly = 0;
      carried.copy(subject);
      effectiveMode = "free";
      propsRef.current.onCameraModeChange?.("free");
    }
    /** Every globe in the frame that nothing stands in front of. */
    function bodiesOnScreen(): OnScreen[] {
      const w = widthOf();
      const h = heightOf();
      const out: OnScreen[] = [];
      const add = (view: OrreryView, at: THREE.Vector3, radius: number, moon: boolean) => {
        projected.copy(at).project(camera);
        if (projected.z > 1 || Math.abs(projected.x) > 1.2 || Math.abs(projected.y) > 1.2 || hidden(at)) return;
        out.push({ view, x: (projected.x * 0.5 + 0.5) * w, y: (-projected.y * 0.5 + 0.5) * h, r: pixels(radius, at), moon });
      };
      add("sun", sun.group.position, sunNow, false);
      for (const e of planetEntries) add(e.key, e.pivot.position, e.radius, false);
      for (const m of moonEntries) if (m.home.moons!.group.visible && m.mesh.visible) add(m.key, moonAt(m), m.radius, true);
      return out;
    }
    /**
     * A zoom is about what is under it. OrbitControls closes in on its target,
     * and stops short of it by the size of the last thing looked at, so a pinch
     * on a moon ran into Saturn and the moon slid off the screen. The target
     * moves along the line of sight to the depth of the thing: nothing on the
     * screen shifts, and the zoom then ends at that thing.
     */
    function seize(clientX: number, clientY: number) {
      const rect = renderer.domElement.getBoundingClientRect();
      const found = bodyAt(clientX - rect.left, clientY - rect.top, bodiesOnScreen(), PINCH_REACH_PX);
      if (!found) return;
      const radius = measureSubject(found.view, probeWorld);
      const ahead = camera.getWorldDirection(new THREE.Vector3());
      const depth = new THREE.Vector3().subVectors(subject, camera.position).dot(ahead);
      if (depth <= 0) return;
      held = found.view;
      carried.copy(subject);
      subjectRadius = radius;
      controls.target.copy(camera.position).addScaledVector(ahead, depth);
      controls.minDistance = nearestLook(radius, depth);
      dolly = 0;
    }
    /** The hand may go anywhere but inside a globe. */
    function keepOutside() {
      const out = new THREE.Vector3();
      const push = (at: THREE.Vector3, radius: number) => {
        out.subVectors(camera.position, at);
        const d = out.length();
        const least = radius * 1.25;
        if (d >= least || d === 0) return;
        out.multiplyScalar(least / d - 1);
        camera.position.add(out);
        controls.target.add(out);
      };
      push(sun.group.position, sunNow);
      for (const e of planetEntries) push(e.pivot.position, e.radius);
      for (const m of moonEntries) if (m.home.moons!.group.visible && m.mesh.visible) push(moonAt(m), m.radius);
    }
    function switchToCinematic() {
      held = null;
      if (effectiveMode === "cinematic") return;
      const from = camera.position.clone().sub(controls.target);
      pose.target = { x: controls.target.x, y: controls.target.y, z: controls.target.z };
      pose.distance = Math.max(0.001, from.length());
      pose.azimuth = Math.atan2(from.z, from.x);
      pose.elevation = Math.asin(THREE.MathUtils.clamp(from.y / pose.distance, -1, 1));
      controls.enabled = false;
      // Only free look spends it: left over, it would keep the loop drawing.
      dolly = 0;
      effectiveMode = "cinematic";
    }

    // --- pointer interaction: drag threshold, click-to-select, hover --------
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let pointerDown: { x: number; y: number } | null = null;
    let wasDrag = false;
    let hovered: THREE.Object3D | null = null;

    function hitTest(e: PointerEvent): THREE.Object3D | null {
      const rect = renderer.domElement.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      // A name is part of the thing it names.
      if (propsRef.current.showLabels) {
        const on = ({ box }: Label) => !!box && x >= box.l && x <= box.r && y >= box.t && y <= box.b;
        const moon = moonEntries.find((m, i) => on(moonLabels[i]) && m.mesh.visible && m.home.moons!.group.visible);
        if (moon) return moon.hit;
        const planet = planetEntries.find((_, i) => on(planetLabels[i]));
        if (planet) return planet.mesh;
      }
      if (truth > 0) {
        // Nothing here is a pixel wide, and a pin answers for the whole world.
        const found = bodyAt(x, y, bodiesOnScreen(), e.pointerType === "touch" ? TAP_REACH_PX : PIN_REACH_PX);
        if (!found) return null;
        if (found.view === "sun") return sunHit;
        return planetEntries.find((p) => p.key === found.view)?.mesh ?? moonEntries.find((m) => m.key === found.view)?.hit ?? null;
      }
      if (e.pointerType === "touch") {
        const found = bodyAt(x, y, bodiesOnScreen(), TAP_REACH_PX);
        const moon = found?.moon ? moonEntries.find((m) => m.key === found.view) : undefined;
        if (moon) return moon.hit;
      }
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const moons = moonEntries.filter((m) => m.home.moons!.group.visible && m.mesh.visible).map((m) => m.hit);
      const hits = raycaster.intersectObjects([...planetHitObjects, ...moons, ...waypointHitObjects], false);
      // At a flyby the mark of the meeting surrounds the inner moons. It is the
      // larger target by far, so a moon in front of the globe goes first.
      const body = hits.find((h) => h.object.userData.kind === "body");
      if (body && isMoon(body.object.userData.view)) return body.object;
      return hits.length ? hits[0].object : null;
    }
    function setHovered(next: THREE.Object3D | null) {
      if (next === hovered) return;
      hovered = next;
      needsRender = true;
      renderer.domElement.style.cursor = hovered ? "pointer" : "";
    }

    /* Capture phase, so this runs before OrbitControls sees the same event: it
       ignores a press or a wheel turn that arrives while it is disabled, which
       is why the first drag and every scroll used to do nothing. */
    const fingers = new Map<number, { x: number; y: number }>();
    function onPointerDown(e: PointerEvent) {
      if (e.isPrimary) fingers.clear(); // one whose lifting was never heard
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.size > 1) {
        // Two fingers are a pinch from the first moment, and never a tap.
        const [a, b] = [...fingers.values()];
        pointerDown = { x: e.clientX, y: e.clientY };
        wasDrag = true;
        setHovered(null);
        switchToFree();
        seize((a.x + b.x) / 2, (a.y + b.y) / 2);
        needsRender = true;
        return;
      }
      pointerDown = { x: e.clientX, y: e.clientY };
      wasDrag = false;
      if (effectiveMode === "cinematic") armControls();
    }
    function onWheel(e: WheelEvent) {
      switchToFree();
      if (e.deltaY < 0) seize(e.clientX, e.clientY);
      needsRender = true;
    }
    function onPointerMove(e: PointerEvent) {
      if (fingers.has(e.pointerId)) fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointerDown && !wasDrag) {
        if (Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y) > DRAG_THRESHOLD_PX) {
          wasDrag = true;
          setHovered(null);
          switchToFree();
        }
      }
      if (!pointerDown) setHovered(hitTest(e));
    }
    function onPointerUp(e: PointerEvent) {
      fingers.delete(e.pointerId);
      if (!pointerDown) return; // a press that began on the chrome, not here
      const drag = wasDrag;
      pointerDown = null;
      wasDrag = false;
      if (effectiveMode === "cinematic") controls.enabled = false;
      if (drag || e.type === "pointercancel") return;
      const obj = hitTest(e);
      if (!obj) return;
      if (obj.userData.kind === "waypoint") {
        propsRef.current.voyage?.onWaypointClick(obj.userData.arrival as number);
      } else {
        propsRef.current.onBodyClick?.(obj.userData.view as OrreryView);
      }
    }
    function onPointerLeave() {
      setHovered(null);
    }
    const canvas = renderer.domElement;
    canvas.addEventListener("pointerdown", onPointerDown, true);
    canvas.addEventListener("wheel", onWheel, { capture: true, passive: true });
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerleave", onPointerLeave);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);

    // --- resize ---------------------------------------------------------------
    const resizeObserver = new ResizeObserver(() => {
      camera.aspect = widthOf() / heightOf();
      frame();
      renderer.setSize(widthOf(), heightOf());
      needsRender = true;
      chromeMoved = true;
    });
    resizeObserver.observe(mount);

    // --- visibility: pause rAF entirely while the tab is hidden -----------------
    let rafId = 0;
    let lastTime = performance.now();
    function onVisibilityChange() {
      cancelAnimationFrame(rafId);
      if (!document.hidden) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(loop);
      }
    }
    document.addEventListener("visibilitychange", onVisibilityChange);

    /** Pixels the picture is moved to the left by. */
    let shifted = 0;
    const frame = () => camera.setViewOffset(widthOf(), heightOf(), shifted, 0, widthOf(), heightOf());
    let drawnScale: ScaleMode | null = null;
    let drawnTruth = truth;
    let farthest = FARTHEST;
    let sceneSeconds = 0;
    let opened = false;
    const probeWorld = new THREE.Vector3();
    const lastCamera = new THREE.Vector3();

    function loop(now: number) {
      rafId = requestAnimationFrame(loop);
      const p = propsRef.current;

      const opening = p.voyage?.flyby ?? null;
      if (opening) {
        if (!flown) {
          const home = homeOf(opening);
          homeWas.at.copy(home.pivot.position);
          homeWas.radius = home.radius;
        }
        flown = opening;
      } else if (truth === 0) flown = null;
      const wantedTruth = (neutral ? p.trueScale : opening) ? 1 : 0;

      // A capable machine keeps the scene gently alive; a phone, a small
      // laptop or a reader who asked for less motion gets a still one.
      const ambient = !lowPower && !prefersReducedMotion;
      const urgent =
        !!p.playing || pointerDown !== null || needsRender || flight !== null || dolly !== 0 || truth !== wantedTruth;
      if (!urgent && !(ambient && now - lastTime >= AMBIENT_FRAME_MS)) return;
      needsRender = false;
      const dtSec = Math.min(Math.max(0, now - lastTime), 100) / 1000; // clamp big gaps
      lastTime = now;
      const moving = ambient || (!!p.playing && !prefersReducedMotion);
      if (moving) {
        swayClock += dtSec;
        sceneSeconds += dtSec;
      }

      // --- everything that depends on the scale ---
      if (truth !== wantedTruth) {
        const step = (dtSec * 1000) / TRUTH_MS;
        truthAt = prefersReducedMotion ? wantedTruth : THREE.MathUtils.clamp(truthAt + (wantedTruth ? step : -step), 0, 1);
        truth = truthAt * truthAt * (3 - 2 * truthAt);
        needsRender = true;
      }
      const stretched = stretchAt(truth);
      const fitted = p.scale !== drawnScale || truth !== drawnTruth;
      /** How much wider the whole system has just become. */
      const widened = drawnScale === null ? 1 : stretched / stretchAt(drawnTruth);
      const size = bodyScale(p.scale); // the voyage's own things
      if (fitted) {
        const radiusOf = (key: BodyName | "sun") => bodyRadiusAt(key, truth) * (truth > 0 ? 1 : size);
        sunNow = radiusOf("sun");
        sun.group.scale.setScalar(sunNow / R_SUN);
        for (const entry of planetEntries) {
          entry.radius = radiusOf(entry.key);
          const within = entry.radius / PLANET_RADII[entry.key];
          entry.pivot.scale.setScalar(within);
          entry.moons?.fit(truth, within);
        }
        degrees.group.scale.setScalar(stretched);
        farthest = FARTHEST * stretched;
        controls.maxDistance = farthest;
      }
      if (neutral && !(Math.abs(p.t - ellipsesOf) < ORBIT_KEEPS_MS)) {
        ellipses = bodies.map((key) => orbitAu(key, p.t, ORBIT_STEPS));
        ellipsesOf = p.t;
        layOrbits();
      } else if (fitted) layOrbits();
      drawnScale = p.scale;
      drawnTruth = truth;
      if (layer && p.voyage) {
        layer.draw(p.voyage, p.scale);
        layer.showRoute(!flown);
      }
      orbitGroup.visible = degrees.group.visible = p.showOrbits && !flown;
      sky.showFigures(!!p.showConstellations);

      // --- planets: live ephemeris position + decorative spin ---
      const visits = p.voyage?.moonVisits ?? [];
      const moonTime = moonMoment(p.t, visits);
      planetEntries.forEach((entry, i) => {
        entry.au = placeOf(entry.key, p.t);
        const at = toWorld(entry.au, entry.pivot.position);
        if (moving) entry.mesh.rotation.y += entry.spin * dtSec;
        if (flown?.planet === entry.key) {
          const { moonAt: seen } = flown;
          entry.moons?.place(p.t, (key) => seen(key, p.t));
        } else entry.moons?.place(moonTime);
        degrees.setPlanet(i, at.x, at.z);
        // Weather drifts a little against the ground it covers.
        if (entry.earth) entry.earth.clouds.rotation.y = entry.mesh.rotation.y * 1.12;
        if (entry.ring) {
          entry.ring.material.uniforms.uPlanet.value.copy(at);
          entry.ring.material.uniforms.uPlanetRadius.value = entry.radius;
        }
      });

      if (layer && p.voyage) {
        if (flown) {
          // From over the pole, where the route carries it, to where it was.
          const { radius, pivot } = homeOf(flown);
          aroundPlanet(flown, flown.craftAt(p.t), truth, probeWorld);
          const settled = THREE.MathUtils.smoothstep(truth, 0, 0.3);
          probeWorld.lerp(sight.set(0, radius * 1.75, 0), 1 - settled).add(pivot.position);
        } else layer.probeAt(p.voyage, p.scale, probeWorld);
        degrees.setProbe(probeWorld.x, probeWorld.z);
      }

      // --- camera ---
      const asked = p.viewSeq !== aimed.seq;
      if (asked || (p.view !== aimed.view && effectiveMode === "cinematic")) {
        // A view the reader asked for takes the camera back; one that merely
        // followed from pressing play does not.
        switchToCinematic();
        aimed = { view: p.view, seq: p.viewSeq };
        zoom = zoomWanted = 1;
        if (opened) flight = { from: { ...pose, target: { ...pose.target } }, start: now, deep: truth > 0.5 };
      }
      const radius = measureSubject(regarded(), probeWorld);
      if (flown) {
        const home = homeOf(flown);
        const by = home.radius / homeWas.radius;
        const at = home.pivot.position;
        if (flight) carry(flight.from, homeWas.at, at, by);
        // A moon goes round faster than the planet goes on: beside one, the
        // camera keeps to the moon.
        if (isMoon(aimed.view) && rode === aimed.view && !flight) carry(pose, ridden, subject, by);
        else carry(pose, homeWas.at, at, by);
        homeWas.at.copy(at);
        homeWas.radius = home.radius;
      }
      /** How much the thing in view has just grown: 1 on any frame but one on
       *  which the scale changes. */
      const grown = !fitted || !opened ? 1 : regarded() === "system" ? widened : radius / subjectRadius;
      if (p.zoom.seq !== zoomSeq) {
        zoomSeq = p.zoom.seq;
        if (effectiveMode === "free") dolly += Math.log(p.zoom.factor);
        else {
          const own = wantedShot(aimed.view, probeWorld).distance;
          zoomWanted = THREE.MathUtils.clamp(zoomWanted * p.zoom.factor, nearestLook(radius) / own, farthest / own);
        }
      }

      if (effectiveMode === "free") {
        carried.subVectors(subject, carried);
        controls.target.add(carried);
        camera.position.add(carried);
        carried.copy(subject);
        if (grown !== 1) {
          // The globe changes size at once. Close up, the camera's distance
          // changes with it, or a grown planet would close over the lens.
          controls.target.sub(subject).multiplyScalar(grown).add(subject);
          camera.position.sub(subject).multiplyScalar(grown).add(subject);
          controls.minDistance = nearestLook(radius);
        } else if (radius !== subjectRadius) {
          controls.minDistance = nearestLook(radius, controls.getDistance());
        }
        if (dolly !== 0) {
          const step = Math.abs(dolly) < 0.004 ? dolly : dolly * (1 - Math.exp(-dtSec / ZOOM_TAU));
          dolly -= step;
          camera.position.sub(controls.target).multiplyScalar(Math.exp(step)).add(controls.target);
        }
        controls.update(); // holds the limits
        keepOutside();
        targetVec.copy(controls.target);
        pose.distance = controls.getDistance();
      } else {
        const before = zoom;
        zoom = Math.abs(zoom - zoomWanted) < 0.002 ? zoomWanted : expSmooth(zoom, zoomWanted, dtSec, ZOOM_TAU);
        if (zoom !== zoomWanted) needsRender = true;
        // A pressed button answers at once; only the shot's own drift is slow.
        pose.distance *= zoom / before;
        const shot = zoomShot(wantedShot(aimed.view, probeWorld), zoom, subject, nearestLook(radius), farthest);
        // On the neutral map the camera rides with what it looks at: when the
        // day changes the thing may be half a turn of its orbit away.
        if (neutral && rode === aimed.view && !flight) {
          pose.target.x += subject.x - ridden.x;
          pose.target.y += subject.y - ridden.y;
          pose.target.z += subject.z - ridden.z;
        }
        rode = aimed.view;
        ridden.copy(subject);
        if (!opened) {
          // One opening move: arrive from a little further out and settle.
          setPose({ ...shot, distance: shot.distance * (prefersReducedMotion ? 1 : 1.3) });
          opened = true;
        } else if (flight) {
          flight.ms ??= flight.deep ? THREE.MathUtils.clamp(deepFlightLength(flight.from, shot) * 330, 1600, 6000) : FLIGHT_MS;
          const k = prefersReducedMotion ? 1 : Math.min(1, (now - flight.start) / flight.ms);
          setPose((flight.deep ? deepFlightShot : flightShot)(flight.from, shot, k));
          if (k === 1) flight = null;
        } else if (grown !== 1 && !flown) {
          setPose(shot); // the same framing at the new size, so nothing to ease
        } else {
          pose.target.x = expSmooth(pose.target.x, shot.target.x, dtSec, TARGET_TAU);
          pose.target.y = expSmooth(pose.target.y, shot.target.y, dtSec, TARGET_TAU);
          pose.target.z = expSmooth(pose.target.z, shot.target.z, dtSec, TARGET_TAU);
          pose.distance = expSmooth(pose.distance, shot.distance, dtSec, SHOT_TAU);
          pose.elevation = expSmooth(pose.elevation, shot.elevation, dtSec, SHOT_TAU);
          pose.azimuth += shortestTurn(pose.azimuth, shot.azimuth) * (1 - Math.exp(-dtSec / SHOT_TAU));
        }
        applyCamera();
      }
      if (effectiveMode === "free") rode = null;
      subjectRadius = radius;
      // Paused does not mean arrived. The loop used to stop on the first frame
      // after a change and leave the camera wherever that frame had put it.
      if (camera.position.distanceTo(lastCamera) > pose.distance * 2e-4) needsRender = true;
      lastCamera.copy(camera.position);
      const aside = (p.covered ?? 0) / 2;
      if (shifted !== aside) {
        shifted += (aside - shifted) * (prefersReducedMotion ? 1 : Math.min(1, dtSec * 5));
        if (Math.abs(aside - shifted) < 0.5) shifted = aside;
        needsRender = true;
        frame();
      }
      // Close work on the linear scale is done within a unit of the lens; the
      // whole system needs the depth precision that a near plane so close costs.
      const nearPlane = THREE.MathUtils.clamp(pose.distance * 0.02, truth > 0 ? 1e-9 : 0.004, 0.5);
      if (Math.abs(nearPlane - camera.near) > camera.near * 0.1) {
        camera.near = nearPlane;
        camera.updateProjectionMatrix();
      }
      camera.updateMatrixWorld(); // labels are projected before the render does it
      sky.group.position.copy(camera.position);
      readingLamp.position.copy(camera.position);
      sun.update(sceneSeconds, camera);

      // --- probe: grows with distance so it never vanishes, dish to Earth ---
      let probeSize = THREE.MathUtils.clamp(camera.position.distanceTo(probeWorld) / 75, 0.9, 2.3) * Math.max(size, 0.5);
      if (layer) {
        // Truly sized it would be a millionth of a pixel: the same on the
        // screen from any distance, it marks the place and claims no size.
        // On the way there the camera may pass close by: never a wall of it.
        if (flown) {
          const away = camera.position.distanceTo(probeWorld);
          probeSize = THREE.MathUtils.lerp(Math.min(probeSize, away / 50), away / 105, truth);
        }
        layer.probe.position.copy(probeWorld);
        layer.probe.scale.setScalar(probeSize);
        layer.probe.lookAt(planetEntries[bodies.indexOf("earth")].pivot.position);
      }

      // --- moons: of one planet at a time, since two systems at once are a
      // dozen orbits crossing and neither can be read. The planet asked for,
      // or the one being passed; failing both, the largest in the frame. ---
      const reachOf = (e: PlanetEntry) => e.moons?.moons.at(-1)?.orbit ?? 0;
      const drawn = planetEntries.map((e) => pixels(e.radius, e.pivot.position));
      // Jupiter's moons, truly placed, are all in the frame while Jupiter is
      // still a speck in it: there the width of the whole system decides.
      const standing = planetEntries.map(
        (e, i) => drawn[i] + (pixels(reachOf(e), e.pivot.position) / 3.2 - drawn[i]) * (e.moons ? truth : 0)
      );
      const on = regarded();
      const home = isMoon(on) ? MOONS[on].planet : on;
      const passing = home === "probe" && layer && !flown ? flybyCloseness(p.t, layer.flybys) : null;
      const met = passing && passing.amount > 0.5 ? marks.find((m) => m.mp.arrival === passing.at?.arrival) : undefined;
      const about = flown ? flown.planet : met ? planetOf(met.mp.wp.body) : home;
      // In the frame, or all round it: beside a moon, its planet may well be
      // out of sight, and the moon must not go out with it.
      const present = (e: (typeof planetEntries)[number]) => {
        if (camera.position.distanceTo(e.pivot.position) < reachOf(e) * 1.6) return true;
        projected.copy(e.pivot.position).project(camera);
        return projected.z <= 1 && Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1;
      };
      let lead = planetEntries.findIndex((e) => e.key === about);
      // The hand may have left the planet that was asked for.
      if (lead >= 0 && effectiveMode === "free" && !present(planetEntries[lead])) lead = -1;
      if (lead < 0) {
        planetEntries.forEach((e, i) => {
          if (!present(e)) return;
          if (lead < 0 || standing[i] > standing[lead]) lead = i;
        });
      }
      planetEntries.forEach((entry, i) => {
        if (!entry.moons) return;
        const due = i === lead ? THREE.MathUtils.smoothstep(standing[i], MOONS_FROM_PX, MOONS_FULL_PX) : 0;
        entry.presence = Math.abs(due - entry.presence) < 0.01 ? due : expSmooth(entry.presence, due, dtSec, 0.2);
        if (entry.presence !== due) needsRender = true;
        entry.moons.show(entry.presence, !!p.playing && !p.slow, p.showOrbits);
        if (due > 0 && (!p.playing || p.slow) && !flight && !entry.moonsMapped) mapMoons(entry);
      });
      for (const m of moonEntries) {
        if (!m.mesh.visible) continue;
        const touch = MOON_TOUCH_PX / pixels(1, moonAt(m, projected));
        m.hit.scale.setScalar(Math.max(m.radius, touch) / m.home.pivot.scale.x);
      }
      planetEntries.forEach((entry, i) => {
        // A line of straight pieces misses a true-sized globe by more than its
        // width, so it is gone by the time the globe can be seen.
        const fade = 1 - truth * THREE.MathUtils.smoothstep(drawn[i], 1.5, 8);
        // And close to, the line stops well short: coming on towards the camera
        // it would otherwise be ruled across the face of its own planet.
        const clear = 1 + 3.5 * THREE.MathUtils.smoothstep(drawn[i], 20, 90);
        orbits[i].setHead(entry.pivot.position, entry.radius * clear, fade);
      });
      pins.points.visible = truth > 0;
      if (truth > 0) {
        pins.points.position.copy(camera.position);
        const pin = (i: number, at: THREE.Vector3, radius: number, shown: boolean) => {
          const px = pixels(radius, at);
          const alpha = shown ? truth * (1 - THREE.MathUtils.smoothstep(px, PIN_BELOW_PX, PIN_BELOW_PX * 2)) : 0;
          pins.set(i, sight.subVectors(at, camera.position), alpha);
        };
        pin(0, sun.group.position, sunNow, true);
        planetEntries.forEach((e, i) => pin(1 + i, e.pivot.position, e.radius, true));
        moonEntries.forEach((m, i) =>
          pin(1 + planetEntries.length + i, moonAt(m, hiding), m.radius, m.mesh.visible && m.home.moons!.group.visible)
        );
      }

      // --- the true path, and a measure to the moon the craft is nearest ---
      const close = flown ? nearestMoon(flown, moonsOf(flown.planet), p.t) : null;
      if (layer) {
        layer.path.group.visible = !!flown && truth > 0.25;
        if (flown && close && layer.path.group.visible) {
          const home = homeOf(flown);
          const moon = moonEntries.find((m) => m.key === close.moon)!;
          layer.path.group.position.copy(home.pivot.position);
          layer.path.draw(flown, p.t, truth, moonAt(moon, hiding).sub(home.pivot.position));
        }
      }

      // --- encounter marks + hover reticle ---
      for (const we of marks) {
        const isHover = hovered === we.hit;
        const isActive = we.mp.arrival === p.voyage?.activeArrival;
        we.mat.opacity = isHover ? 1 : isActive ? 0.9 : 0.5;
        we.ring.scale.setScalar(size * (isHover ? 1.12 : 1));
      }
      const hoverPlanet = hovered ? planetEntries.find((e) => e.mesh === hovered) : undefined;
      reticle.visible = !!hoverPlanet;
      if (hoverPlanet) {
        reticle.position.copy(hoverPlanet.pivot.position);
        reticle.scale.setScalar(Math.max(hoverPlanet.radius * 1.35, (truth * RETICLE_PX) / pixels(1, reticle.position)));
        reticle.lookAt(camera.position);
      }
      const hoverMoon = hovered ? moonEntries.find((m) => m.hit === hovered) : undefined;
      if (hoverMoon) {
        reticle.visible = true;
        moonAt(hoverMoon, reticle.position);
        reticle.scale.setScalar(Math.max(hoverMoon.radius * 1.8, (truth * RETICLE_PX) / pixels(1, reticle.position)));
        reticle.lookAt(camera.position);
      }

      // --- a planet that stands large in the frame earns its finer map ---
      if (!flight)
        for (const entry of planetEntries)
          if (!entry.detailed && pixels(entry.radius, entry.pivot.position) > NEAR_RADIUS_PX) {
            projected.copy(entry.pivot.position).project(camera);
            if (projected.z < 1 && Math.abs(projected.x) < 1.2 && Math.abs(projected.y) < 1.2) detail(entry);
          }

      // --- labels, most important first ---
      labelLayer.style.display = p.showLabels ? "" : "none";
      if (p.showLabels) {
        const w = widthOf();
        const h = heightOf();
        if (chromeMoved) measureChrome();
        taken.length = 0;
        taken.push(...chrome);
        // No ink holds on the Sun's own face.
        const disc = pixels(sunNow, sun.group.position) * 0.8;
        projected.copy(sun.group.position).project(camera);
        if (projected.z <= 1) {
          const sx = (projected.x * 0.5 + 0.5) * w;
          const sy = (-projected.y * 0.5 + 0.5) * h;
          taken.push({ l: sx - disc, t: sy - disc, r: sx + disc, b: sy + disc });
        }
        // On the day of a flyby, the moon the craft came nearest is named first.
        const visit = flown ? null : visitOn(p.t, visits);
        const nearest = close
          ? close.moon
          : visit
          ? Object.entries(visit.moons).reduce((a, b) => (b[1].km < a[1].km ? b : a))[0]
          : null;
        const spoken = moonEntries
          .map((m, i) => {
            const at = moonAt(m);
            const told = hovered === m.hit || regarded() === m.key || nearest === m.key;
            return { m, i, at, told, shown: m.mesh.visible && m.home.moons!.group.visible };
          })
          .sort((a, b) => Number(b.told) - Number(a.told));
        // A globe is no ground for another's name: nothing is printed on a moon.
        for (const { m, at, shown } of spoken) {
          const r = pixels(m.radius, at);
          if (!shown || r < 6) continue;
          projected.copy(at).project(camera);
          if (projected.z > 1) continue;
          const mx = (projected.x * 0.5 + 0.5) * w;
          const my = (-projected.y * 0.5 + 0.5) * h;
          taken.push({ l: mx - r, t: my - r, r: mx + r, b: my + r });
        }
        if (layer) {
          setNote(probeLabel, flown ? craftNote(flown, p.t) : "");
          placeLabel(probeLabel, probeWorld, probeSize * 1.5, w, h);
          // The craft itself is ground too: nothing is printed across it.
          projected.copy(probeWorld).project(camera);
          const craft = pixels(probeSize * 1.6, probeWorld);
          const cx = (projected.x * 0.5 + 0.5) * w;
          const cy = (-projected.y * 0.5 + 0.5) * h;
          if (projected.z <= 1) taken.push({ l: cx - craft, t: cy - craft, r: cx + craft, b: cy + craft });
          marks.forEach((we, i) => {
            if (flown) unprint(waypointLabels[i]);
            else if (we.mp.arrival === p.voyage?.activeArrival) placeLabel(waypointLabels[i], we.ring.position, we.radius * size, w, h);
          });
        }
        // Drawn, the Sun needs no name; truly sized, it is one more speck.
        if (truth > 0.5 && disc < 6) placeLabel(sunLabel, sun.group.position, sunNow, w, h);
        else unprint(sunLabel);
        const speak = (list: typeof spoken) => {
          for (const { m, i, at, told, shown } of list) {
            if (!shown) {
              unprint(moonLabels[i]);
              continue;
            }
            moonLabels[i].el.classList.toggle("is-told", told);
            const pass = flown && m.home.key === flown.planet ? apart(flown.craftAt(p.t), flown.moonAt(m.key, p.t)) : visit?.moons[m.key]?.km;
            const note = moonNote(m.key, pass, p.voyage?.probeName ?? "");
            const blank = regarded() === m.key ? MOON_BLANKS[m.key] : undefined;
            setNote(moonLabels[i], !told ? "" : blank ? `${note}\n${blank}` : note);
            placeLabel(moonLabels[i], at, m.radius, w, h);
          }
        };
        speak(spoken.filter((s) => s.told));
        planetEntries.forEach((entry, i) => {
          const at = entry.pivot.position;
          const told =
            hovered === entry.mesh ||
            aimed.view === entry.key ||
            pixels(entry.radius, at) > CAPTION_RADIUS_PX;
          setNote(planetLabels[i], told ? positionNote(entry.au) : "");
          placeLabel(planetLabels[i], at, entry.radius, w, h);
        });
        // The rest of the moons stay off their planet's face, where ink so
        // small does not hold.
        if (lead >= 0) {
          const { pivot, radius: globe } = planetEntries[lead];
          const r = pixels(globe, pivot.position) * 0.8;
          projected.copy(pivot.position).project(camera);
          const gx = (projected.x * 0.5 + 0.5) * w;
          const gy = (-projected.y * 0.5 + 0.5) * h;
          if (projected.z <= 1) taken.push({ l: gx - r, t: gy - r, r: gx + r, b: gy + r });
        }
        speak(spoken.filter((s) => !s.told));
        marks.forEach((we, i) => {
          if (!flown && we.mp.arrival !== p.voyage?.activeArrival) placeLabel(waypointLabels[i], we.ring.position, we.radius * size, w, h);
        });
        if (belt && p.showOrbits && (regarded() === "system" || regarded() === "sun")) {
          // On the near side of the belt, a little to one hand.
          const a = Math.atan2(camera.position.z, camera.position.x) + 0.55;
          const mid = orbitAt((BELT_AU[0] + BELT_AU[1]) / 2, p.scale, truth);
          placeLabel(beltLabel, sight.set(mid * Math.cos(a), 0, mid * Math.sin(a)).clone(), 0, w, h);
        } else unprint(beltLabel);
        if (p.showConstellations && sky.names.length && skyLabels.length === 0)
          skyLabels = sky.names.map((n) => makeLabel(n.text, "sky", "below"));
        skyLabels.forEach((label, i) => {
          if (p.showConstellations) placeLabel(label, toBody.addVectors(camera.position, sky.names[i].from).clone(), 0, w, h);
          else unprint(label);
        });
      }

      renderer.render(scene, camera);
    }
    rafId = requestAnimationFrame(loop);

    // --- full teardown ------------------------------------------------------
    return () => {
      disposed = true;
      wakeRef.current = () => {};
      cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      reducedMotionMq.removeEventListener("change", onReducedMotionChange);
      resizeObserver.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown, true);
      canvas.removeEventListener("wheel", onWheel, true);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      controls.dispose();

      // Everything drawn is reachable from `scene`, so one traversal frees
      // every geometry, material and texture, including those in uniforms.
      scene.traverse((obj) => {
        const drawn = obj as THREE.Mesh;
        drawn.geometry?.dispose();
        const mats = Array.isArray(drawn.material) ? drawn.material : drawn.material ? [drawn.material] : [];
        for (const m of mats) {
          (m as THREE.MeshLambertMaterial).map?.dispose();
          const uMap = (m as THREE.ShaderMaterial).uniforms?.uMap?.value as THREE.Texture | null | undefined;
          uMap?.dispose();
          (m as THREE.MeshLambertMaterial).alphaMap?.dispose();
          m.dispose();
        }
      });

      for (const entry of planetEntries) entry.earth?.night.value.dispose();
      sky.dispose();
      renderer.dispose();
      if (canvas.parentNode === mount) mount.removeChild(canvas);
      if (labelLayer.parentNode === mount) mount.removeChild(labelLayer);
    };
    // Deliberately empty: the scene is built once; every prop is read back
    // out of propsRef inside the loop above, every frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webglOk]);

  if (webglOk === false) {
    return (
      <SolarSystemMap
        voyage={voyage}
        t={props.t}
        scale={scale}
        showOrbits={showOrbits}
        showLabels={showLabels}
        onBodyClick={props.onBodyClick}
      />
    );
  }

  if (webglOk === null) {
    // Feature-detecting — a cheap starfield skeleton, no canvas yet.
    return <div style={{ position: "absolute", inset: 0 }} />;
  }

  return (
    <div
      ref={mountRef}
      role="img"
      aria-label={voyage ? `Solar system orrery with the route of ${voyage.probeName}` : "The solar system"}
      style={{ position: "absolute", inset: 0 }}
    />
  );
}
