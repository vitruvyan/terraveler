"use client";

/**
 * SolarSystem3D — the immersive three.js orrery for the Voyager 2 space
 * voyage. Same prop contract as components/SolarSystemMap.tsx (the flat SVG
 * orrery, which this component falls back to when WebGL is unavailable),
 * plus `t`, `cameraMode` and a few optional callbacks.
 *
 * What is where:
 *  - lib/orrery-camera.ts        where the camera stands (pure, tested)
 *  - components/solar/bodies.ts  what the Sun, planets, rings and probe look like
 *  - here                        the scene, the clock, the pointer, the labels
 *
 * The scene was first adapted from N3rson/Solar-System-3D (MIT); see
 * public/textures/CREDITS.md for texture + rendering credits. Its bloom and
 * outline passes are gone: they hid the Sun's disc, painted over the stars and
 * cost the canvas its antialiasing. The scene is drawn straight to the canvas.
 *
 * Vanilla three.js (NOT react-three-fiber): the scene is built exactly once,
 * inside a single mount-effect. Every prop that changes over the component's
 * life (t, scale, showOrbits, showLabels, activeArrival, cameraMode, the
 * path arrays, ...) is written into `propsRef` on every render and read back
 * inside the rAF loop — so prop changes never tear down or rebuild the
 * scene, they just change what the next frame draws.
 */
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";

import SolarSystemMap from "@/components/SolarSystemMap";
import {
  buildCircle,
  buildOrbit,
  buildPlanet,
  buildProbe,
  buildStars,
  buildSun,
  type Orbit,
  type PlanetModel,
} from "@/components/solar/bodies";
import {
  CENTER,
  R_SUN,
  HELIOPAUSE_AU,
  REF_PLANETS,
  auToScreen,
  projectRadius,
  samplePath,
  type ScaleMode,
  type MilestonePoint,
} from "@/lib/orrery-scale";
import {
  CAMERA_FOV,
  PLANET_RADII,
  bodyScale,
  cameraPosition,
  flybyCloseness,
  followShot,
  nearestLook,
  overviewShot,
  routeLift,
  type Encounter,
  type Shot,
} from "@/lib/orrery-camera";
import { ALL_PLANETS, planetPositionAu, type PlanetName } from "@/lib/planet-ephemeris";

export type CameraMode = "cinematic" | "free";

type Props = {
  /** Every leg's AU-plane position, in seq order — the dashed full route. */
  fullPath: [number, number][];
  /** The AU-plane positions traveled so far — the solid route. */
  donePath: [number, number][];
  /** Current probe position, AU-plane. */
  shipAu: { x: number; y: number };
  /** Clickable milestones (real flybys + the heliopause marker). */
  waypoints: MilestonePoint[];
  activeArrival: number;
  scale: ScaleMode;
  showOrbits: boolean;
  showLabels: boolean;
  onWaypointClick: (arrival: number) => void;
  /** Scrubber time (ms, same axis as everywhere else in the app). */
  t: number;
  /** Cinematic auto-follow vs. free OrbitControls look-around. */
  cameraMode: CameraMode;
  /** Optional: click a planet mesh (schematic 8-planet ephemeris, not a waypoint). */
  onPlanetClick?: (name: string) => void;
  /**
   * Optional: fires when the camera mode changes for a reason the parent
   * didn't ask for — the user dragged (cinematic -> free), or playback
   * started / ~6s passed idle in free-look (free -> cinematic). Not in the
   * literal spec prop list; added because the spec's own handoff rules
   * ("cinematic->free on drag", "free->cinematic on play or ~6s idle")
   * can't keep the Orrery lens toggle in sync without it. See report.
   */
  onCameraModeChange?: (mode: CameraMode) => void;
  /**
   * Optional: is the transport-bar scrubber currently auto-advancing?
   * Also not in the literal spec prop list, added for the same reason as
   * onCameraModeChange — "free -> cinematic on play" needs to know when
   * play starts. Safe to omit (handoff just falls back to idle-only).
   */
  playing?: boolean;
  /** Optional: the craft's own name, printed beside it. */
  probeName?: string;
};

const TEXTURE_BASE = "/textures/";
const PLANET_TEXTURES: Record<PlanetName, string> = {
  mercury: "2k_mercury.jpg",
  venus: "2k_venus_surface.jpg",
  earth: "2k_earth_daymap.jpg",
  mars: "2k_mars.jpg",
  jupiter: "2k_jupiter.jpg",
  saturn: "2k_saturn.jpg",
  uranus: "2k_uranus.jpg",
  neptune: "2k_neptune.jpg",
};

/** Hours for one turn. Only their order survives on screen — see spinOf. */
const DAY_HOURS: Record<PlanetName, number> = {
  mercury: 1408,
  venus: 5833,
  earth: 23.9,
  mars: 24.6,
  jupiter: 9.9,
  saturn: 10.7,
  uranus: 17.2,
  neptune: 16.1,
};
/** Radians per second: compressed hard, so Jupiter is quick and Venus barely
 *  moves without either being a blur or a still. */
const spinOf = (key: PlanetName) => 0.16 * Math.pow(10 / DAY_HOURS[key], 0.45);

// --- Clock and hand-off ----------------------------------------------------
const SWAY_PERIOD_S = 70; // one slow swing of the camera, there and back
const TARGET_TAU = 0.5; // s — the look-at point eases toward the live probe
const SHOT_TAU = 1.3; // s — distance and angles ease toward the wanted shot
const IDLE_TIMEOUT_MS = 6000;
const DRAG_THRESHOLD_PX = 6;
const FOCUS_OVERRIDE_MS = 3000; // how long a clicked planet holds the camera
const ROUTE_STEPS = 72; // per leg: enough that the rise over a planet is a curve
const AMBIENT_FRAME_MS = 32; // ~30fps when nothing but the scene is moving

/** What stands over the canvas and must not have a label behind it. */
const CHROME =
  ".map-wordmark, .map-atlas-door, .transport-bar, .world-strip, .orbit-note, .lens-rail, .win";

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

function shortestAngleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** True heliocentric AU-plane -> three.js world space (y=0, the ecliptic
 *  plane). Routes through the SAME auToScreen the flat map + ephemeris use,
 *  just re-centered from SVG pixel-space to a world origin at the Sun, so
 *  every renderer agrees on where everything is for a given scale. */
function auPointToWorld(xAu: number, yAu: number, scale: ScaleMode, out = new THREE.Vector3()): THREE.Vector3 {
  const p = auToScreen(xAu, yAu, scale);
  return out.set(p.x - CENTER, 0, p.y - CENTER);
}

/** "Jupiter" the flyby, as opposed to Jupiter the planet, which has usually
 *  moved on: the two used to carry the same word on the same screen. */
function encounterLabel(mp: MilestonePoint): string {
  const year = new Date(mp.arrival).getUTCFullYear();
  if (/\(launch\)/i.test(mp.wp.body)) return `Launch, ${year}`;
  const body = mp.wp.body.replace(/\s*\(.*\)\s*$/, "");
  return mp.wp.is_flyby ? `${body} flyby, ${year}` : `${body}, ${year}`;
}

function planetOf(body: string): PlanetName | null {
  return ALL_PLANETS.find((key) => body.toLowerCase().startsWith(key)) ?? null;
}

export default function SolarSystem3D(props: Props) {
  // Only the props the flat-SVG fallback JSX needs (below) or the one-time
  // scene setup needs are pulled out as locals; everything else (t, scale,
  // cameraMode, showOrbits, ...) is read every frame from `propsRef` inside
  // the mount-effect, so it's deliberately NOT destructured here.
  const { fullPath, donePath, shipAu, waypoints, activeArrival, scale, showOrbits, showLabels, onWaypointClick } =
    props;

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
    setWebglOk(detectWebGL());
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
    scene.add(new THREE.PointLight(0xfff4e2, 3.5, 0, 0));
    const readingLamp = new THREE.PointLight(0xaebfe8, 0.42, 0, 0);
    scene.add(readingLamp);

    const stars = buildStars(lowPower ? 900 : 1800, pixelRatio);
    scene.add(stars);
    const sun = buildSun(R_SUN);
    scene.add(sun.group);

    // --- planets -----------------------------------------------------------
    interface PlanetEntry extends PlanetModel {
      key: PlanetName;
      displayName: string;
      radius: number;
      spin: number;
    }
    const planetHitObjects: THREE.Object3D[] = [];
    const planetEntries: PlanetEntry[] = ALL_PLANETS.map((key, i) => {
      const ref = REF_PLANETS.find((p) => p.name.toLowerCase() === key) ?? REF_PLANETS[i];
      const model = buildPlanet(key, PLANET_RADII[key], ref.color);
      model.mesh.userData = { kind: "planet", name: ref.name };
      scene.add(model.pivot);
      planetHitObjects.push(model.mesh);
      return { ...model, key, displayName: ref.name, radius: PLANET_RADII[key], spin: spinOf(key) };
    });

    // --- orbit rings (Sun-centered circles, rebuilt only when scale changes) ---
    const orbitRingGroup = new THREE.Group();
    scene.add(orbitRingGroup);
    let orbits: Orbit[] = [];
    let drawnScale: ScaleMode | null = null;
    function rebuildOrbitRings(scaleMode: ScaleMode) {
      for (const child of [...orbitRingGroup.children]) {
        orbitRingGroup.remove(child);
        (child as THREE.Line).geometry.dispose();
        ((child as THREE.Line).material as THREE.Material).dispose();
      }
      orbits = REF_PLANETS.map((p) => buildOrbit(projectRadius(p.r_au, scaleMode), p.color));
      for (const o of orbits) orbitRingGroup.add(o.line);
      // Dashed, because it is a boundary somebody inferred and not a road.
      orbitRingGroup.add(
        buildCircle(
          projectRadius(HELIOPAUSE_AU, scaleMode),
          new THREE.LineDashedMaterial({
            color: brassColor,
            transparent: true,
            opacity: 0.5,
            dashSize: 5,
            gapSize: 5,
          })
        )
      );
    }

    // --- encounters: where the route met each planet, on the current scale ---
    let encounters: Encounter[] = [];
    let flybys: Encounter[] = []; // without the launch, which is not a visit
    function rebuildEncounters(scaleMode: ScaleMode) {
      encounters = waypoints.map((mp) => {
        const w = auPointToWorld(mp.x, mp.y, scaleMode);
        const key = planetOf(mp.wp.body);
        return { x: w.x, z: w.z, radius: key ? PLANET_RADII[key] * bodyScale(scaleMode) : 0, arrival: mp.arrival };
      });
      flybys = encounters.slice(1);
    }

    // --- trajectory lines (full dashed route + solid traveled route) -------
    const fullLineMat = new THREE.LineDashedMaterial({
      color: routeColor,
      transparent: true,
      opacity: 0.42,
      dashSize: 2.4,
      gapSize: 2.4,
      depthWrite: false,
    });
    const doneLineMat = new LineMaterial({ color: routeColor.getHex(), linewidth: 2 });
    const fullLine = new THREE.Line(new THREE.BufferGeometry(), fullLineMat);
    const doneLine = new Line2(new LineGeometry(), doneLineMat);
    fullLine.frustumCulled = false;
    doneLine.frustumCulled = false;
    scene.add(fullLine, doneLine);
    let drawnFull: [number, number][] | null = null;
    let drawnDone: [number, number][] | null = null;

    function onRoute(xAu: number, yAu: number, scaleMode: ScaleMode, out = new THREE.Vector3()): THREE.Vector3 {
      auPointToWorld(xAu, yAu, scaleMode, out);
      out.y = routeLift(out.x, out.z, encounters);
      return out;
    }
    function redrawFull(coords: [number, number][], scaleMode: ScaleMode) {
      fullLine.geometry.dispose();
      fullLine.geometry = new THREE.BufferGeometry().setFromPoints(
        samplePath(coords, ROUTE_STEPS).map(([x, y]) => onRoute(x, y, scaleMode))
      );
      fullLine.computeLineDistances();
      fullLine.visible = coords.length > 1;
    }
    function redrawDone(coords: [number, number][], scaleMode: ScaleMode) {
      doneLine.visible = coords.length > 1;
      if (!doneLine.visible) return;
      const flat: number[] = [];
      const v = new THREE.Vector3();
      for (const [x, y] of samplePath(coords, ROUTE_STEPS)) {
        onRoute(x, y, scaleMode, v);
        flat.push(v.x, v.y, v.z);
      }
      doneLine.geometry.dispose();
      doneLine.geometry = new LineGeometry();
      doneLine.geometry.setPositions(flat);
    }

    // --- encounter marks: a brass ring lying where the meeting took place.
    // The planet drifts into its own ring as the date comes round. -----------
    interface WaypointEntry {
      mp: MilestonePoint;
      ring: THREE.Line;
      mat: THREE.LineBasicMaterial;
      hit: THREE.Mesh;
      radius: number;
    }
    const waypointHitObjects: THREE.Object3D[] = [];
    const waypointEntries: WaypointEntry[] = waypoints.map((mp) => {
      const key = planetOf(mp.wp.body);
      const radius = key ? Math.max(3.4, PLANET_RADII[key] * (key === "saturn" ? 2.6 : 1.5)) : 4;
      const mat = new THREE.LineBasicMaterial({ color: brassColor, transparent: true });
      const ring = buildCircle(radius, mat);
      scene.add(ring);
      // Never drawn; a ring one pixel thick is not something a finger can hit.
      const hit = new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 8), new THREE.MeshBasicMaterial());
      hit.visible = false;
      hit.userData = { kind: "waypoint", arrival: mp.arrival };
      scene.add(hit);
      waypointHitObjects.push(hit);
      return { mp, ring, mat, hit, radius };
    });

    // --- probe ---------------------------------------------------------------
    const probe = buildProbe();
    scene.add(probe);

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
      /** Which side of the thing it stands on, so neighbours do not fight. */
      side: "above" | "below" | "right";
      w: number;
      h: number;
    }
    function makeLabel(text: string, voice: "planet" | "encounter" | "probe", side: Label["side"]): Label {
      const el = document.createElement("div");
      el.className = `orrery3d-label is-${voice}`;
      el.textContent = text;
      labelLayer.appendChild(el);
      return { el, side, w: 0, h: 0 };
    }
    const planetLabels = planetEntries.map((p) => makeLabel(p.displayName, "planet", "below"));
    const waypointLabels = waypointEntries.map((w) => makeLabel(encounterLabel(w.mp), "encounter", "above"));
    const probeLabel = makeLabel(propsRef.current.probeName ?? "", "probe", "right");
    const allLabels = [probeLabel, ...waypointLabels, ...planetLabels];
    // The face arrives after the first frame and changes every width.
    void document.fonts?.ready.then(() => {
      for (const l of allLabels) l.w = 0;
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
    /** Labels are placed in order of importance; one that would land on a
     *  label already standing stays out. */
    function placeLabel(label: Label, at: THREE.Vector3, radius: number, w: number, h: number) {
      const hide = () => {
        label.el.style.opacity = "0";
      };
      projected.copy(at).project(camera);
      if (projected.z > 1 || !label.el.textContent) return hide();
      if (label.w === 0) {
        label.w = label.el.offsetWidth;
        label.h = label.el.offsetHeight;
      }
      const px = (projected.x * 0.5 + 0.5) * w;
      const py = (-projected.y * 0.5 + 0.5) * h;
      const pxPerUnit = h / 2 / Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2)) / camera.position.distanceTo(at);
      const gap = radius * pxPerUnit + 5;
      if (px < 0 || px > w || py < 0 || py > h) return hide();
      const wanted = label.side === "right" ? px + gap : px - label.w / 2;
      const left = Math.max(4, Math.min(w - label.w - 4, wanted)); // never cut by the edge
      const top = label.side === "above" ? py - gap - label.h : label.side === "below" ? py + gap : py - label.h / 2;
      const box = { l: left - 3, t: top - 1, r: left + label.w + 3, b: top + label.h + 1 };
      if (taken.some((o) => box.l < o.r && box.r > o.l && box.t < o.b && box.b > o.t)) return hide();
      taken.push(box);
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
          entry.mesh.material.map = tex;
          entry.mesh.material.color.set(0xffffff); // the map brings its own colour
          entry.mesh.material.needsUpdate = true;
        });
        const ring = entry.ring;
        if (ring) {
          load("2k_saturn_ring_alpha.png", (tex) => {
            ring.material.uniforms.uMap.value = tex;
            ring.material.uniforms.uReady.value = 1;
          });
        }
      }
    });

    // --- camera state (plain closure vars — not React state; this whole loop
    // lives inside one effect that owns them for its lifetime) ----------------
    let effectiveMode: CameraMode = propsRef.current.cameraMode;
    const targetVec = new THREE.Vector3();
    let distance = 0;
    let azimuth = 0;
    let elevation = 0;
    let swayClock = 0;
    let focus: { entry: PlanetEntry; until: number } | null = null;

    function wantedShot(now: number, probeAt: THREE.Vector3): Shot {
      const p = propsRef.current;
      const aspect = camera.aspect;
      const sway = prefersReducedMotion ? 0 : Math.sin((swayClock / SWAY_PERIOD_S) * Math.PI * 2);
      if (focus && focus.until > now) {
        const at = focus.entry.pivot.position;
        const near: Encounter = {
          x: at.x,
          z: at.z,
          radius: focus.entry.radius * bodyScale(p.scale),
          arrival: 0,
        };
        return followShot({ x: at.x, y: 0, z: at.z }, { amount: 1, at: near }, aspect, sway);
      }
      focus = null;
      // Until the voyage is under way, show the whole of it.
      const start = waypoints.length ? waypoints[0].arrival : 0;
      if (!p.playing && p.t <= start) {
        const launch = encounters[0] ?? { x: 1, z: 0 };
        return overviewShot(launch, aspect, sway);
      }
      const near = prefersReducedMotion ? { amount: 0, at: null } : flybyCloseness(p.t, flybys);
      return followShot(probeAt, near, aspect, sway);
    }
    function applyCamera() {
      const at = cameraPosition({ target: targetVec, distance, azimuth, elevation });
      camera.position.set(at.x, at.y, at.z);
      camera.lookAt(targetVec);
    }

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxDistance = 1100;
    controls.enabled = false;

    function switchToFree() {
      if (effectiveMode === "free") return;
      controls.target.copy(targetVec);
      controls.minDistance = nearestLook(propsRef.current.scale, distance);
      controls.enabled = true;
      controls.update();
      effectiveMode = "free";
      propsRef.current.onCameraModeChange?.("free");
    }
    function switchToCinematic() {
      if (effectiveMode === "cinematic") return;
      targetVec.copy(controls.target);
      const from = camera.position.clone().sub(targetVec);
      distance = Math.max(0.001, from.length());
      azimuth = Math.atan2(from.z, from.x);
      elevation = Math.asin(THREE.MathUtils.clamp(from.y / distance, -1, 1));
      controls.enabled = false;
      effectiveMode = "cinematic";
      propsRef.current.onCameraModeChange?.("cinematic");
    }

    // --- pointer interaction: drag threshold, click-to-select, hover --------
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let pointerDown: { x: number; y: number } | null = null;
    let wasDrag = false;
    let lastInteraction = performance.now();
    let hovered: THREE.Object3D | null = null;

    function hitTest(e: PointerEvent): THREE.Object3D | null {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects([...planetHitObjects, ...waypointHitObjects], false);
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
    function onPointerDown(e: PointerEvent) {
      pointerDown = { x: e.clientX, y: e.clientY };
      wasDrag = false;
      lastInteraction = performance.now();
      if (effectiveMode === "cinematic") {
        controls.target.copy(targetVec);
        controls.minDistance = nearestLook(propsRef.current.scale, distance);
        controls.enabled = true;
      }
    }
    function onWheel() {
      lastInteraction = performance.now();
      switchToFree();
    }
    function onPointerMove(e: PointerEvent) {
      lastInteraction = performance.now();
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
      if (!pointerDown) return; // a press that began on the chrome, not here
      lastInteraction = performance.now();
      const drag = wasDrag;
      pointerDown = null;
      wasDrag = false;
      if (effectiveMode === "cinematic") controls.enabled = false;
      if (drag || e.type === "pointercancel") return;
      const obj = hitTest(e);
      if (!obj) return;
      if (obj.userData.kind === "waypoint") {
        propsRef.current.onWaypointClick(obj.userData.arrival as number);
      } else if (obj.userData.kind === "planet") {
        const name = obj.userData.name as string;
        propsRef.current.onPlanetClick?.(name);
        const entry = planetEntries.find((p) => p.displayName === name);
        if (entry && effectiveMode === "cinematic") focus = { entry, until: performance.now() + FOCUS_OVERRIDE_MS };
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
      camera.updateProjectionMatrix();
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

    let sceneSeconds = 0;
    let opened = false;
    const probeWorld = new THREE.Vector3();
    const lastCamera = new THREE.Vector3();

    function loop(now: number) {
      rafId = requestAnimationFrame(loop);
      const p = propsRef.current;

      // A capable machine keeps the scene gently alive; a phone, a small
      // laptop or a reader who asked for less motion gets a still one.
      const ambient = !lowPower && !prefersReducedMotion;
      const urgent =
        !!p.playing || pointerDown !== null || needsRender || focus !== null || effectiveMode === "free";
      if (!urgent && !(ambient && now - lastTime >= AMBIENT_FRAME_MS)) return;
      needsRender = false;
      const dtSec = Math.min(Math.max(0, now - lastTime), 100) / 1000; // clamp big gaps
      lastTime = now;
      const moving = ambient || (!!p.playing && !prefersReducedMotion);
      if (moving) {
        swayClock += dtSec;
        sceneSeconds += dtSec;
      }

      // Honor an explicit toggle from the parent (Orrery lens button) unless
      // the user is mid-drag (drag always wins locally until pointerup).
      if (p.cameraMode !== effectiveMode && !pointerDown) {
        if (p.cameraMode === "free") switchToFree();
        else switchToCinematic();
      }

      // --- everything that depends on the scale toggle ---
      const size = bodyScale(p.scale);
      if (p.scale !== drawnScale) {
        rebuildOrbitRings(p.scale);
        rebuildEncounters(p.scale);
        sun.group.scale.setScalar(size);
        for (const entry of planetEntries) entry.pivot.scale.setScalar(size);
        for (const we of waypointEntries) {
          const at = auPointToWorld(we.mp.x, we.mp.y, p.scale);
          we.ring.position.copy(at);
          we.hit.position.copy(at);
          we.hit.scale.setScalar(size);
        }
        drawnFull = null;
        drawnDone = null;
        // The Sun has just changed size under a camera that may be close to it.
        controls.minDistance = nearestLook(p.scale);
        drawnScale = p.scale;
      }
      if (p.fullPath !== drawnFull) redrawFull(p.fullPath, p.scale);
      if (p.donePath !== drawnDone) redrawDone(p.donePath, p.scale);
      drawnFull = p.fullPath;
      drawnDone = p.donePath;
      orbitRingGroup.visible = p.showOrbits;

      // --- planets: live ephemeris position + decorative spin ---
      planetEntries.forEach((entry, i) => {
        const auPos = planetPositionAu(entry.key, p.t);
        const at = auPointToWorld(auPos.x, auPos.y, p.scale, entry.pivot.position);
        if (moving) entry.mesh.rotation.y += entry.spin * dtSec;
        orbits[i]?.setHead(at.x, at.z, entry.radius * size);
        if (entry.ring) {
          entry.ring.material.uniforms.uPlanet.value.copy(at);
          entry.ring.material.uniforms.uPlanetRadius.value = entry.radius * size;
        }
      });

      onRoute(p.shipAu.x, p.shipAu.y, p.scale, probeWorld);

      // --- camera ---
      if (effectiveMode === "free") {
        controls.update();
      } else {
        const shot = wantedShot(now, probeWorld);
        if (!opened) {
          // One opening move: arrive from a little further out and settle.
          targetVec.set(shot.target.x, shot.target.y, shot.target.z);
          distance = shot.distance * (prefersReducedMotion ? 1 : 1.3);
          azimuth = shot.azimuth;
          elevation = shot.elevation;
          opened = true;
        } else {
          targetVec.x = expSmooth(targetVec.x, shot.target.x, dtSec, TARGET_TAU);
          targetVec.y = expSmooth(targetVec.y, shot.target.y, dtSec, TARGET_TAU);
          targetVec.z = expSmooth(targetVec.z, shot.target.z, dtSec, TARGET_TAU);
          distance = expSmooth(distance, shot.distance, dtSec, SHOT_TAU);
          elevation = expSmooth(elevation, shot.elevation, dtSec, SHOT_TAU);
          azimuth += shortestAngleDelta(azimuth, shot.azimuth) * (1 - Math.exp(-dtSec / SHOT_TAU));
        }
        applyCamera();
      }
      // Paused does not mean arrived. The loop used to stop on the first frame
      // after a change and leave the camera wherever that frame had put it.
      if (camera.position.distanceTo(lastCamera) > distance * 2e-4) needsRender = true;
      lastCamera.copy(camera.position);
      camera.updateMatrixWorld(); // labels are projected before the render does it
      stars.position.copy(camera.position);
      readingLamp.position.copy(camera.position);
      sun.update(sceneSeconds, camera);

      // --- probe: grows with distance so it never vanishes, dish to Earth ---
      const probeSize = THREE.MathUtils.clamp(camera.position.distanceTo(probeWorld) / 75, 0.9, 2.3) * Math.max(size, 0.5);
      probe.position.copy(probeWorld);
      probe.scale.setScalar(probeSize);
      probe.lookAt(planetEntries[ALL_PLANETS.indexOf("earth")].pivot.position);

      // --- encounter marks + hover reticle ---
      for (const we of waypointEntries) {
        const isHover = hovered === we.hit;
        const isActive = we.mp.arrival === p.activeArrival;
        we.mat.opacity = isHover ? 1 : isActive ? 0.9 : 0.5;
        we.ring.scale.setScalar(size * (isHover ? 1.12 : 1));
      }
      const hoverPlanet = hovered ? planetEntries.find((e) => e.mesh === hovered) : undefined;
      reticle.visible = !!hoverPlanet;
      if (hoverPlanet) {
        reticle.position.copy(hoverPlanet.pivot.position);
        reticle.scale.setScalar(hoverPlanet.radius * size * 1.35);
        reticle.lookAt(camera.position);
      }

      // --- idle / play handoff back to cinematic ---
      if (effectiveMode === "free" && !pointerDown) {
        if (p.playing || now - lastInteraction > IDLE_TIMEOUT_MS) switchToCinematic();
      }

      // --- labels, most important first ---
      labelLayer.style.display = p.showLabels ? "" : "none";
      if (p.showLabels) {
        const w = widthOf();
        const h = heightOf();
        if (chromeMoved) measureChrome();
        taken.length = 0;
        taken.push(...chrome);
        placeLabel(probeLabel, probeWorld, probeSize * 1.5, w, h);
        // The craft itself is ground too: nothing is printed across it.
        projected.copy(probeWorld).project(camera);
        const craft = (probeSize * 1.6 * h) / 2 / Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2)) / camera.position.distanceTo(probeWorld);
        const cx = (projected.x * 0.5 + 0.5) * w;
        const cy = (-projected.y * 0.5 + 0.5) * h;
        if (projected.z <= 1) taken.push({ l: cx - craft, t: cy - craft, r: cx + craft, b: cy + craft });
        waypointEntries.forEach((we, i) => {
          if (we.mp.arrival === p.activeArrival) placeLabel(waypointLabels[i], we.ring.position, we.radius * size, w, h);
        });
        planetEntries.forEach((entry, i) =>
          placeLabel(planetLabels[i], entry.pivot.position, entry.radius * size, w, h)
        );
        waypointEntries.forEach((we, i) => {
          if (we.mp.arrival !== p.activeArrival) placeLabel(waypointLabels[i], we.ring.position, we.radius * size, w, h);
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
          m.dispose();
        }
      });

      renderer.dispose();
      if (canvas.parentNode === mount) mount.removeChild(canvas);
      if (labelLayer.parentNode === mount) mount.removeChild(labelLayer);
    };
    // Deliberately empty: the scene is built once; every prop is read back
    // out of propsRef inside the loop above, every frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webglOk]);

  if (webglOk === false) {
    // No WebGL — retained flat SVG fallback, unchanged behavior.
    return (
      <SolarSystemMap
        fullPath={fullPath}
        donePath={donePath}
        shipAu={shipAu}
        waypoints={waypoints}
        activeArrival={activeArrival}
        scale={scale}
        showOrbits={showOrbits}
        showLabels={showLabels}
        onWaypointClick={onWaypointClick}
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
      aria-label="Solar system orrery showing the probe's trajectory"
      style={{ position: "absolute", inset: 0 }}
    />
  );
}
