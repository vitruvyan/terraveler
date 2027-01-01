/**
 * What a voyage draws on the solar map, and the map does not draw without one:
 * the craft, its route, and the places where it met a planet.
 *
 * The map underneath is neutral (docs/NEUTRAL_MAP.md). Everything that belongs
 * to one journey is built here, from the journey's own data, and nowhere else.
 */
import * as THREE from "three";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { buildCircle, buildProbe } from "@/components/solar/bodies";
import { buildFlybyPath, type FlybyPath } from "@/components/solar/flyby-path";
import type { Flyby } from "@/lib/flybys";
import type { MoonVisit } from "@/lib/moon-ephemeris";
import { bodyScale, PLANET_RADII, routeLift, type Encounter } from "@/lib/orrery-camera";
import { moonExtent } from "@/lib/orrery-moons";
import { auToScreen, CENTER, samplePath, type MilestonePoint, type ScaleMode } from "@/lib/orrery-scale";
import { ALL_PLANETS, type PlanetName } from "@/lib/planet-ephemeris";

/** One journey, as the map needs to be told it. */
export interface VoyageDrawing {
  /** Every leg's AU-plane position, in seq order — the dashed full route. */
  fullPath: [number, number][];
  /** The AU-plane positions traveled so far — the solid route. */
  donePath: [number, number][];
  /** Current probe position, AU-plane. */
  shipAu: { x: number; y: number };
  /** Clickable milestones (real flybys + the heliopause marker). */
  waypoints: MilestonePoint[];
  activeArrival: number;
  onWaypointClick: (arrival: number) => void;
  /** The craft's own name, printed beside it. */
  probeName: string;
  /** When the craft met each planet, and how near it passed the moons. */
  moonVisits?: MoonVisit[];
  /** The stage being flown hour by hour. While there is one the map is at true
   *  proportions round its planet, and the schematic route is put away. */
  flyby?: Flyby | null;
}

const ROUTE_STEPS = 72; // per leg: enough that the rise over a planet is a curve

export function planetOf(body: string): PlanetName | null {
  return ALL_PLANETS.find((key) => body.toLowerCase().startsWith(key)) ?? null;
}

/** "Jupiter" the flyby, as opposed to Jupiter the planet, which has usually
 *  moved on: the two used to carry the same word on the same screen. */
function encounterLabel(mp: MilestonePoint): string {
  const year = new Date(mp.arrival).getUTCFullYear();
  if (/\(launch\)/i.test(mp.wp.body)) return `Launch, ${year}`;
  const body = mp.wp.body.replace(/\s*\(.*\)\s*$/, "");
  return mp.wp.is_flyby ? `${body} flyby, ${year}` : `${body}, ${year}`;
}

/** True heliocentric AU-plane -> three.js world space (y=0, the ecliptic
 *  plane). Routes through the SAME auToScreen the flat map + ephemeris use,
 *  just re-centered from SVG pixel-space to a world origin at the Sun, so
 *  every renderer agrees on where everything is for a given scale. */
function auPointToWorld(xAu: number, yAu: number, scale: ScaleMode, out = new THREE.Vector3()): THREE.Vector3 {
  const p = auToScreen(xAu, yAu, scale);
  return out.set(p.x - CENTER, 0, p.y - CENTER);
}

function moonRoomOf(key: PlanetName, scale: ScaleMode): Encounter["moons"] {
  const extent = moonExtent(key);
  return extent && { across: extent.across * bodyScale(scale), up: extent.up * bodyScale(scale) };
}

/** A brass ring lying where a meeting took place. The planet drifts into its
 *  own ring as the date comes round. */
export interface Mark {
  mp: MilestonePoint;
  text: string;
  ring: THREE.Line;
  mat: THREE.LineBasicMaterial;
  hit: THREE.Mesh;
  radius: number;
}

export interface VoyageLayer {
  marks: Mark[];
  probe: THREE.Group;
  /** Where the route met each planet, on the current scale; the first is where
   *  the craft set out from. */
  encounters: Encounter[];
  /** The same without the launch, which is not a visit. */
  flybys: Encounter[];
  /** Brings every line and mark up to date, redrawing only what changed. */
  draw(voyage: VoyageDrawing, scale: ScaleMode): void;
  /** The true path past a planet, drawn only while a flyby is open. */
  path: FlybyPath;
  /** The route and its marks: put away while a flyby is open. */
  showRoute(on: boolean): void;
  /** Where the craft is, raised over a planet it is passing. */
  probeAt(voyage: VoyageDrawing, scale: ScaleMode, out: THREE.Vector3): THREE.Vector3;
}

export function buildVoyageLayer(
  waypoints: MilestonePoint[],
  colors: { route: THREE.Color; brass: THREE.Color },
  scene: THREE.Scene
): VoyageLayer {
  const fullLine = new THREE.Line(
    new THREE.BufferGeometry(),
    new THREE.LineDashedMaterial({
      color: colors.route,
      transparent: true,
      opacity: 0.42,
      dashSize: 2.4,
      gapSize: 2.4,
      depthWrite: false,
    })
  );
  const doneLine = new Line2(new LineGeometry(), new LineMaterial({ color: colors.route.getHex(), linewidth: 2 }));
  fullLine.frustumCulled = false;
  doneLine.frustumCulled = false;
  const probe = buildProbe();
  const path = buildFlybyPath(colors);
  scene.add(fullLine, doneLine, probe, path.group);

  const marks = waypoints.map((mp): Mark => {
    const key = planetOf(mp.wp.body);
    const radius = key ? Math.max(3.4, PLANET_RADII[key] * (key === "saturn" ? 2.6 : 1.5)) : 4;
    const mat = new THREE.LineBasicMaterial({ color: colors.brass, transparent: true });
    const ring = buildCircle(radius, mat);
    // Never drawn; a ring one pixel thick is not something a finger can hit.
    const hit = new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 8), new THREE.MeshBasicMaterial());
    hit.visible = false;
    hit.userData = { kind: "waypoint", arrival: mp.arrival };
    scene.add(ring, hit);
    return { mp, text: encounterLabel(mp), ring, mat, hit, radius };
  });

  let drawnScale: ScaleMode | null = null;
  let drawnFull: [number, number][] | null = null;
  let drawnDone: [number, number][] | null = null;

  function onRoute(xAu: number, yAu: number, scale: ScaleMode, out = new THREE.Vector3()): THREE.Vector3 {
    auPointToWorld(xAu, yAu, scale, out);
    out.y = routeLift(out.x, out.z, layer.encounters);
    return out;
  }
  function rescale(scale: ScaleMode) {
    layer.encounters = waypoints.map((mp) => {
      const w = auPointToWorld(mp.x, mp.y, scale);
      const key = planetOf(mp.wp.body);
      const radius = key ? PLANET_RADII[key] * bodyScale(scale) : 0;
      return { x: w.x, z: w.z, radius, arrival: mp.arrival, moons: key ? moonRoomOf(key, scale) : undefined };
    });
    layer.flybys = layer.encounters.slice(1);
    for (const mark of marks) {
      auPointToWorld(mark.mp.x, mark.mp.y, scale, mark.ring.position);
      mark.hit.position.copy(mark.ring.position);
      mark.hit.scale.setScalar(bodyScale(scale));
    }
  }
  function redrawFull(coords: [number, number][], scale: ScaleMode) {
    fullLine.geometry.dispose();
    fullLine.geometry = new THREE.BufferGeometry().setFromPoints(
      samplePath(coords, ROUTE_STEPS).map(([x, y]) => onRoute(x, y, scale))
    );
    fullLine.computeLineDistances();
    fullLine.visible = routeShown && coords.length > 1;
  }
  function redrawDone(coords: [number, number][], scale: ScaleMode) {
    doneLine.visible = routeShown && coords.length > 1;
    if (coords.length < 2) return;
    const flat: number[] = [];
    const v = new THREE.Vector3();
    for (const [x, y] of samplePath(coords, ROUTE_STEPS)) {
      onRoute(x, y, scale, v);
      flat.push(v.x, v.y, v.z);
    }
    doneLine.geometry.dispose();
    doneLine.geometry = new LineGeometry();
    doneLine.geometry.setPositions(flat);
  }

  let routeShown = true;
  const layer: VoyageLayer = {
    marks,
    probe,
    path,
    showRoute(on) {
      routeShown = on;
      fullLine.visible = on && (drawnFull?.length ?? 0) > 1;
      doneLine.visible = on && (drawnDone?.length ?? 0) > 1;
      for (const mark of marks) mark.ring.visible = on;
    },
    encounters: [],
    flybys: [],
    draw(voyage, scale) {
      const rescaled = scale !== drawnScale;
      if (rescaled) rescale(scale);
      if (rescaled || voyage.fullPath !== drawnFull) redrawFull(voyage.fullPath, scale);
      if (rescaled || voyage.donePath !== drawnDone) redrawDone(voyage.donePath, scale);
      drawnScale = scale;
      drawnFull = voyage.fullPath;
      drawnDone = voyage.donePath;
    },
    probeAt: (voyage, scale, out) => onRoute(voyage.shipAu.x, voyage.shipAu.y, scale, out),
  };
  return layer;
}
