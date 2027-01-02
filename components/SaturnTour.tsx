"use client";

/**
 * Saturn for a craft that stayed: the planet in the middle, its moons on their
 * orbits, and the whole path of the craft round them as one thin engraving.
 * Only the turn being told is inked. A meeting is ridden from beside the moon,
 * or round the planet; one look back is seen from the craft itself.
 *
 * One scale for everything, and no drawing of it: there is nothing here to
 * squeeze. Saturn stands at the origin, because at this scale it is smaller
 * than the last digit of its own distance from the Sun.
 */
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { buildAir, buildPins, buildPlanet, eclipticToWorld } from "@/components/solar/bodies";
import { buildCassini, buildHuygens } from "@/components/solar/cassini";
import { buildMoons, MOON_TEXTURES } from "@/components/solar/moons";
import { buildSky } from "@/components/solar/sky";
import { apart, type Km } from "@/lib/flybys";
import { formatKm, isMoon, MOONS, type MoonName } from "@/lib/moon-ephemeris";
import { CAMERA_FOV } from "@/lib/orrery-camera";
import { PLANET_RADIUS_KM } from "@/lib/orrery-moons";
import { moonOrbitAt } from "@/lib/orrery-truth";
import { planetPole } from "@/lib/planet-ephemeris";
import { heliocentricAu } from "@/lib/solar-ephemeris";
import { billionKm, nameOf, SHAPE_KM, type Met, type Ride, type Tour } from "@/lib/tours";

export interface SaturnTourProps {
  tour: Tour;
  rides: Ride[];
  /** The meeting being ridden; without one, the whole tour is in view. */
  ride: Ride | null;
  t: number;
  /** The reader's hand holds the camera. */
  free: boolean;
  onFree: () => void;
  /** Bumped each time a view is asked for, even the one in force. */
  viewSeq: number;
  zoom: { seq: number; factor: number };
  /** Pixels of the right side taken by a panel. */
  covered: number;
}

/** A hundred thousand kilometres to a world unit. */
const UNIT = 1e-5;
const BETWEEN = 6; // points drawn between two rows of the whole path
const RIDE_BETWEEN = 24; // and of a meeting, whose rows are few
const FLIGHT_S = 2.8;
const FOLLOW_TAU = 0.7;
const CRAFT_PX = 15;
const CRAFT_AFAR_PX = 10; // among the whole tour, where it would hide Saturn
const LANDER_PX = 9;
const ROOM_PX = 70; // an orbit drawn smaller than this has no room for a name
const TEXTURES = "/textures/";
const CHROME = ".map-wordmark, .map-atlas-door, .transport-bar, .orbit-note, .aim-rail, .aim-one, .win";
/** After a landing, how long the ground stays in view before the craft does. */
const ON_GROUND_MS = 30 * 60_000;
/** A moon leaves its circle for its measured place over this long. */
const EASE_MS = 2 * 86_400_000;

/** Earth and the Sun are drawn this far off, in front of the stars. */
const FAR_OFF = 2000;
/** Half the height of the picture at a distance of one: as the map has it. */
const HALF = Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2));
const place = (km: Km, out = new THREE.Vector3()) => eclipticToWorld(km, out).multiplyScalar(UNIT);

function hasWebGL(): boolean {
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}

export default function SaturnTour(props: SaturnTourProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [drawable, setDrawable] = useState(true);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    if (!hasWebGL()) {
      setDrawable(false);
      return;
    }
    const { tour, rides } = propsRef.current;
    let disposed = false;
    /** Something other than the props has changed what is to be seen. */
    let dirty = true;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const width = () => Math.max(1, mount.clientWidth);
    const height = () => Math.max(1, mount.clientHeight);
    const css = getComputedStyle(mount);
    const token = (name: string, fallback: string) =>
      new THREE.Color(css.getPropertyValue(name).trim() || fallback);
    const route = token("--route", "#6fd1ff");
    const brass = token("--brass", "#d8b25c");

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(pixelRatio);
    renderer.setClearColor(0x05070d, 1); // the ground of .space::before
    renderer.domElement.style.cssText = "position:absolute;left:0;top:0;touch-action:none";
    mount.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 6000);
    // The rings lie level, whatever the ecliptic does.
    const pole = eclipticToWorld(planetPole("saturn")).normalize();
    camera.up.copy(pole);

    // --- light ---------------------------------------------------------------
    const sunAt = new THREE.Vector3();
    const toSun = new THREE.Vector3();
    const sunlight = new THREE.DirectionalLight(0xfff4e2, 2.4);
    const sheen = new THREE.AmbientLight(0x9fb2e0, 0.22);
    scene.add(sheen, sunlight);
    const lamp = new THREE.PointLight(0xaebfe8, 0.42, 0, 0);
    scene.add(lamp);
    const sky = buildSky({ pixelRatio, line: token("--ink-soft", "#8b96b3"), onChange: () => (dirty = true) });
    scene.add(sky.group);

    // --- Saturn and its moons --------------------------------------------------
    const saturnRadius = PLANET_RADIUS_KM.saturn * UNIT;
    const saturn = buildPlanet("saturn", saturnRadius, "#d9c08c");
    const [wide, , high] = SHAPE_KM.saturn!;
    saturn.mesh.scale.y = high / wide; // it spins so fast that it is a tenth flatter
    scene.add(saturn.pivot);
    const system = buildMoons("saturn", brass)!;
    system.fit(1, 1);
    // They come in the units of the solar map.
    system.group.scale.setScalar((MOONS.titan.a_km * UNIT) / moonOrbitAt("titan", 1));
    scene.add(system.group);
    // Phoebe is known here only for the weeks in which it was passed. There is no
    // map of it among those we have: it is a plain globe, nearly as dark as it is.
    const far = rides.find((r) => r.stop.body === "phoebe")!;
    const phoebe = new THREE.Mesh(
      new THREE.SphereGeometry(far.radiusKm * UNIT, 48, 32),
      new THREE.MeshLambertMaterial({ color: 0x6a645e })
    );
    scene.add(phoebe);
    // With the Sun behind it the edge of its air is all of Saturn that is lit.
    const edgeTone = new THREE.Color(0xffd9a0);
    const edge = buildAir(saturnRadius * 1.02, 0xffd9a0);
    edge.scale.y = high / wide;
    edge.material.uniforms.uSun.value = sunAt;
    saturn.mesh.parent!.add(edge);
    const bodies: Met[] = [...system.moons.map((m) => m.key), "phoebe"];
    const radiusKm = (key: Met) => (isMoon(key) ? MOONS[key].radius_km : key === "phoebe" ? far.radiusKm : PLANET_RADIUS_KM.saturn);
    const radiusOf = (key: Met) => radiusKm(key) * UNIT;
    const shown = (key: Met) => key !== "phoebe" || phoebe.visible;
    const moonAt = (key: Met, out: THREE.Vector3) => {
      if (key === "saturn") return out.set(0, 0, 0);
      if (key === "phoebe") return out.copy(phoebe.position);
      return out.copy(system.moons.find((m) => m.key === key)!.mesh.position).multiplyScalar(system.group.scale.x);
    };
    const haze = system.moons.find((m) => m.key === "titan")!.mesh.children[0] as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.ShaderMaterial
    >;
    haze.material.uniforms.uSun.value = sunAt;

    /** On its circle, but near a meeting where JPL has it: the circles miss by
     *  up to five degrees, and the craft would fly past nothing. */
    const circleKm = (key: MoonName, t: number): Km => {
      system.place(t);
      const { x, y, z } = moonAt(key, new THREE.Vector3()).divideScalar(UNIT);
      return [x, -z, y];
    };
    const misses = rides.flatMap((ride) => {
      const key = ride.stop.body;
      if (!isMoon(key)) return [];
      const ends = [ride.start, ride.end].map((at) => {
        const circle = circleKm(key, at);
        return ride.moonAt(at).map((c, i) => c - circle[i]) as Km;
      });
      return [{ ride, key, ends }];
    });
    function placeMoons(t: number) {
      system.place(t);
      phoebe.visible = t >= far.moonFrom && t <= far.moonUntil;
      place(far.moonAt(t), phoebe.position);
      for (const { ride, key, ends } of misses) {
        const away = t < ride.start ? ride.start - t : Math.max(0, t - ride.end);
        if (away >= EASE_MS) continue;
        const circle = circleKm(key, t);
        const exact = ride.moonAt(t);
        const miss = ends[t < ride.start ? 0 : 1];
        const km = away === 0 ? exact : (circle.map((c, i) => c + miss[i] * (1 - away / EASE_MS)) as Km);
        const { mesh } = system.moons.find((m) => m.key === key)!;
        place(km, mesh.position).divideScalar(system.group.scale.x);
      }
    }

    const maps = new THREE.TextureLoader();
    const load = (file: string, done: (map: THREE.Texture) => void) =>
      maps.load(
        TEXTURES + file,
        (map) => {
          if (disposed) return map.dispose();
          map.colorSpace = THREE.SRGBColorSpace;
          map.anisotropy = renderer.capabilities.getMaxAnisotropy();
          done(map);
          dirty = true;
        },
        undefined,
        () => {} // the plain colour stays
      );
    const dress = (material: THREE.MeshLambertMaterial) => (map: THREE.Texture) => {
      material.map = map;
      material.color.set(0xffffff);
      material.needsUpdate = true;
    };
    load("2k_saturn.jpg", dress(saturn.mesh.material));
    load("4k_saturn_ring_alpha.png", (map) => {
      map.anisotropy = 1; // one row of pixels: see SolarSystem3D
      saturn.ring!.material.uniforms.uMap.value = map;
      saturn.ring!.material.uniforms.uReady.value = 1;
    });
    for (const m of system.moons) if (MOON_TEXTURES[m.key]) load(MOON_TEXTURES[m.key]!, dress(m.mesh.material));
    // A dot for each moon, for the planet itself when the whole approach is in
    // view, and for the two that are only ever points from here.
    const ink = token("--ink", "#e8ecf6");
    const pins = buildPins(
      [...bodies.map(() => ({ color: ink, px: 5 })), { color: brass, px: 7 }, { color: ink, px: 5 }, { color: 0xfff4e2, px: 13 }],
      pixelRatio
    );
    const [SATURN_PIN, EARTH_PIN, SUN_PIN] = [0, 1, 2].map((i) => bodies.length + i);
    pins.points.renderOrder = 1; // the Sun shines through the rings
    scene.add(pins.points);

    // --- the whole path --------------------------------------------------------
    const spread = (times: number[], n: number) =>
      times.flatMap((at, i) => {
        const next = times[i + 1];
        return next === undefined ? [at] : Array.from({ length: n }, (_, s) => at + ((next - at) * s) / n);
      });
    const times = spread(tour.times, BETWEEN);
    const path = new Float32Array(times.length * 3);
    const v = new THREE.Vector3();
    times.forEach((at, i) => place(tour.craftAt(at), v).toArray(path, i * 3));
    const engraving = new THREE.BufferGeometry();
    engraving.setAttribute("position", new THREE.BufferAttribute(path, 3));
    const flownPart = engraving.clone();
    flownPart.setAttribute("position", engraving.getAttribute("position"));
    const hair = (geometry: THREE.BufferGeometry) => {
      const line = new THREE.Line(
        geometry,
        new THREE.LineBasicMaterial({ color: brass, transparent: true, depthWrite: false })
      );
      line.frustumCulled = false;
      scene.add(line);
      return line;
    };
    const whole = hair(engraving);
    const flown = hair(flownPart);
    /** The first point of the drawing not yet reached at `t`. */
    const reached = (t: number) => {
      let low = 0;
      let high = times.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (times[mid] <= t) low = mid + 1;
        else high = mid;
      }
      return low;
    };

    const inked = (parent: THREE.Object3D, color: THREE.Color, linewidth: number, opacity: number) => {
      const line = new Line2(
        new LineGeometry(),
        new LineMaterial({ color: color.getHex(), linewidth, opacity, transparent: true, depthWrite: false })
      );
      line.frustumCulled = false;
      line.visible = false;
      parent.add(line);
      return line;
    };
    const lay = (line: Line2, positions: ArrayLike<number>) => {
      line.visible = positions.length >= 6;
      if (!line.visible) return;
      line.geometry.dispose();
      line.geometry = new LineGeometry();
      line.geometry.setPositions(positions as number[]);
    };
    const turn = inked(scene, route, 1.8, 1);
    let turnFrom = NaN;

    // --- a meeting, drawn round its moon ---------------------------------------
    const meeting = new THREE.Group();
    scene.add(meeting);
    const ahead = inked(meeting, route, 1.1, 0.42);
    const done = inked(meeting, route, 2.2, 1);
    const engine = inked(meeting, brass, 4, 1);
    engine.renderOrder = 1; // over the line of the path
    const fall = inked(meeting, brass, 1.1, 0.5);
    const fell = inked(meeting, brass, 2.2, 1);
    const measure = inked(meeting, brass, 1, 0.6);
    let laid: Ride | null = null;
    let rideTimes: number[] = [];
    let fallTimes: number[] = [];
    const along = (list: number[], at: (t: number) => Km, until = Infinity, from = -Infinity) => {
      const points = list.filter((time) => time > from && time < until).flatMap((time) => place(at(time), v).toArray());
      if (from > -Infinity) points.unshift(...place(at(from), v).toArray());
      return until === Infinity ? points : [...points, ...place(at(until), v).toArray()];
    };
    const craft = buildCassini();
    const lander = buildHuygens();
    scene.add(craft, lander);

    // --- names -----------------------------------------------------------------
    const names = document.createElement("div");
    names.className = "orrery3d-labels";
    mount.appendChild(names);
    const name = (text: string, voice: string) => {
      const el = document.createElement("div");
      el.className = `orrery3d-label is-${voice}`;
      const note = document.createElement("span");
      note.className = "orrery3d-label-note";
      el.append(text, note);
      names.appendChild(el);
      return { el, note, w: 0, h: 0 };
    };
    type Name = ReturnType<typeof name>;
    const craftName = name("Cassini", "probe");
    const landerName = name("Huygens", "encounter");
    const saturnName = name("Saturn", "planet");
    const earthName = name("Earth", "planet");
    const sunName = name("The Sun", "planet");
    const moonNames = bodies.map((key) => name(nameOf(key), "moon"));
    // These two pass in front of globes and lines, and bring their own ground.
    for (const n of [craftName, landerName]) n.el.classList.add("is-told");
    const everyName = [craftName, landerName, saturnName, earthName, sunName, ...moonNames];
    void document.fonts?.ready.then(() => {
      for (const n of everyName) n.w = 0; // the face has changed every width
      dirty = true;
    });
    let taken: { l: number; t: number; r: number; b: number }[] = [];
    const on = new THREE.Vector3();
    const pixels = (size: number, at: THREE.Vector3) => (size * height()) / 2 / look.half / camera.position.distanceTo(at);
    const sight = new THREE.Vector3();
    /** Is a globe between the eye and this point? */
    function hidden(at: THREE.Vector3): boolean {
      sight.subVectors(at, camera.position);
      const far = sight.length();
      sight.divideScalar(far);
      const blocks = (centre: THREE.Vector3, r: number) => {
        on.subVectors(centre, camera.position);
        const before = on.dot(sight);
        return before > 0 && before < far - r * 0.5 && on.lengthSq() - before * before < r * r * 0.98;
      };
      return blocks(saturn.pivot.position, saturnRadius) || bodies.some((key) => shown(key) && blocks(moonAt(key, v), radiusOf(key)));
    }
    const unprint = (n: Name) => void (n.el.style.opacity = "0");
    function print(n: Name, at: THREE.Vector3, gap: number, beside: boolean, note = "") {
      if (n.note.textContent !== note) {
        n.note.textContent = note;
        n.w = 0;
      }
      on.copy(at).project(camera);
      const px = (on.x * 0.5 + 0.5) * width();
      const py = (-on.y * 0.5 + 0.5) * height();
      if (on.z > 1 || px < 0 || px > width() || py < 0 || py > height() || hidden(at)) return unprint(n);
      if (n.w === 0) [n.w, n.h] = [n.el.offsetWidth, n.el.offsetHeight];
      const right = beside && px + gap + n.w < width() - 4;
      const left = Math.max(4, Math.min(width() - n.w - 4, right ? px + gap : px - n.w / 2));
      const top = right ? py - n.h / 2 : py + gap;
      const box = { l: left - 3, t: top - 1, r: left + n.w + 3, b: top + n.h + 1 };
      if (taken.some((o) => box.l < o.r && box.r > o.l && box.t < o.b && box.b > o.t)) return unprint(n);
      taken.push(box);
      n.el.style.opacity = "1";
      n.el.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
    }

    // --- the camera --------------------------------------------------------------
    /** What is looked at, apart from the thing it is measured from: the planet,
     *  or the moon being met, which the whole view travels with. */
    const look = { aside: new THREE.Vector3(), side: new THREE.Vector3(0, 0, 1), distance: 80, half: HALF };
    const wanted = { aside: new THREE.Vector3(), side: new THREE.Vector3(), distance: 80, half: HALF };
    const home = new THREE.Vector3();
    let flight: { k: number; aside: THREE.Vector3; side: THREE.Vector3; distance: number; half: number } | null = null;
    let seen: { ride: Ride | null; viewSeq: number; zoomSeq: number } | null = null;
    let zoomed = 1;
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    // Only a hand makes them move: while no hand has the camera nothing here
    // asks them to.
    const onHand = () => {
      if (!propsRef.current.free) propsRef.current.onFree();
      flight = null;
      dirty = true;
    };
    controls.addEventListener("change", onHand);

    const level = new THREE.Vector3();
    const across = new THREE.Vector3();
    /** A direction by its height over the rings and its turn from the Sun's. */
    function sideOf(turnDeg: number, upDeg: number, out: THREE.Vector3) {
      level.copy(toSun).addScaledVector(pole, -toSun.dot(pole)).normalize();
      across.crossVectors(pole, level);
      const [a, b] = [turnDeg, upDeg].map(THREE.MathUtils.degToRad);
      return out
        .copy(level)
        .multiplyScalar(Math.cos(a) * Math.cos(b))
        .addScaledVector(across, Math.sin(a) * Math.cos(b))
        .addScaledVector(pole, Math.sin(b));
    }
    const rideSides = new Map<Ride, THREE.Vector3>();
    /** Square to the path, so that it is seen whole, and on the sunlit side. */
    function rideSide(ride: Ride): THREE.Vector3 {
      const known = rideSides.get(ride);
      if (known) return known;
      const { at } = ride.stop;
      const near = place(ride.craftAt(at));
      const course = place(ride.craftAt(at + 60_000)).sub(near);
      const side = near.cross(course).normalize();
      if (side.dot(toSun) < 0) side.negate();
      side.multiplyScalar(0.8).addScaledVector(toSun, 0.6).normalize();
      // Never straight down the pole, where up and down have no meaning.
      const up = side.dot(pole);
      if (Math.abs(up) > 0.8) {
        side.addScaledVector(pole, -up).normalize().multiplyScalar(0.6).addScaledVector(pole, 0.8 * Math.sign(up));
      }
      rideSides.set(ride, side);
      return side;
    }
    function aim(ride: Ride | null, t: number) {
      const aspect = (width() - propsRef.current.covered) / height();
      const narrow = Math.min(1, aspect);
      wanted.half = HALF;
      if (!ride) {
        wanted.aside.set(0, 0, 0);
        sideOf(38, 27, wanted.side);
        // On the way in the craft is far outside, and is kept in the picture.
        const out = t < arrived ? Math.hypot(...tour.craftAt(t)) * UNIT : 0;
        wanted.distance = Math.max(64, 26 / HALF / aspect, (out * 1.15) / HALF / narrow) * zoomed;
        return;
      }
      if (ride.look) {
        // From the craft. What it looked at stands a few degrees from the planet,
        // and only a longer lens brings that nearer: from elsewhere it would not.
        wanted.aside.set(0, 0, 0);
        place(ride.craftAt(t), wanted.side);
        wanted.distance = wanted.side.length();
        wanted.side.normalize();
        wanted.half = Math.min(1, Math.max(0.098, 0.135 / aspect) * zoomed);
        return;
      }
      const { lander: down } = ride;
      const watched = down && t < down.down + ON_GROUND_MS ? down.at(Math.min(t, down.down)) : ride.craftAt(t);
      place(watched, wanted.aside).multiplyScalar(0.5);
      wanted.side.copy(rideSide(ride));
      const reach = wanted.aside.length() * 1.6 + ride.radiusKm * UNIT * 1.1;
      wanted.distance = Math.max(ride.radiusKm * UNIT * 4.2, reach / HALF / narrow) * zoomed;
    }
    const arrived = rides.find((r) => r.burn)!.stop.at;
    const at = new THREE.Vector3();
    function stand() {
      at.copy(home).add(look.aside);
      camera.position.copy(at).addScaledVector(look.side, look.distance);
      camera.lookAt(at);
      controls.target.copy(at);
    }
    const mix = (a: number, b: number, k: number) => a * (b / a) ** k;

    // --- the loop ------------------------------------------------------------------
    let drawnAt = { t: NaN, covered: NaN };
    let last = performance.now();
    let frame = 0;
    const lastHome = new THREE.Vector3();
    const craftAt = new THREE.Vector3();
    const landerAt = new THREE.Vector3();
    const earthAt = new THREE.Vector3();
    const sunFrom = new THREE.Vector3();

    function loop(now: number) {
      frame = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const p = propsRef.current;
      const { ride } = p;
      const t = Math.min(tour.end, Math.max(tour.start, p.t));
      const changed = t !== drawnAt.t || p.covered !== drawnAt.covered;
      const asked = !seen || seen.ride !== ride || seen.viewSeq !== p.viewSeq;
      const pressed = !!seen && seen.zoomSeq !== p.zoom.seq;

      // --- where everything stands ---
      toSun.copy(eclipticToWorld(heliocentricAu("saturn", t))).negate().normalize();
      if (changed) {
        sunAt.copy(toSun).multiplyScalar(14_000);
        sunlight.position.copy(toSun);
        saturn.ring!.material.uniforms.uPlanet.value.copy(sunAt).negate();
        placeMoons(t);
      }
      lastHome.copy(home);
      if (ride) moonAt(ride.stop.body, home);
      else home.set(0, 0, 0);

      // --- the camera ---
      if (asked) {
        zoomed = 1;
        look.aside.copy(controls.target).sub(home);
        look.side.copy(camera.position).sub(controls.target);
        look.distance = look.side.length() || 80;
        look.side.normalize();
        flight = seen && !still.matches ? { k: 0, aside: look.aside.clone(), side: look.side.clone(), distance: look.distance, half: look.half } : null;
      }
      if (pressed && !p.free) zoomed = THREE.MathUtils.clamp(zoomed * p.zoom.factor, 0.05, 8);
      aim(ride, t);
      let moving = false;
      if (p.free && !asked) {
        camera.position.add(home).sub(lastHome);
        controls.target.add(home).sub(lastHome);
        if (pressed) camera.position.sub(controls.target).multiplyScalar(p.zoom.factor).add(controls.target);
        controls.minDistance = ride
          ? controls.target.distanceTo(home) + ride.radiusKm * UNIT * 1.2
          : saturnRadius * 1.3;
        controls.maxDistance = ride ? 40 : 1200;
        const before = at.copy(camera.position).clone();
        controls.update(dt);
        moving = before.distanceTo(camera.position) > camera.position.distanceTo(controls.target) * 1e-5;
      } else {
        if (flight) {
          flight.k = Math.min(1, flight.k + dt / FLIGHT_S);
          const k = THREE.MathUtils.smootherstep(flight.k, 0, 1);
          look.distance = mix(flight.distance, wanted.distance, k);
          look.half = mix(flight.half, wanted.half, k);
          // Sideways in step with how near it is: whatever is ahead stays in
          // the frame while a thousandfold of distance goes by.
          const gap = flight.distance - wanted.distance;
          const left = Math.abs(gap) < 1e-9 ? 1 - k : (look.distance - wanted.distance) / gap;
          look.aside.copy(wanted.aside).lerp(flight.aside, left);
          look.side.copy(flight.side).lerp(wanted.side, k).normalize();
          if (flight.k === 1) flight = null;
          moving = true;
        } else {
          const k = !seen || still.matches ? 1 : 1 - Math.exp(-dt / FOLLOW_TAU);
          const before = look.distance / look.half;
          look.distance = mix(look.distance, wanted.distance, k);
          look.half = mix(look.half, wanted.half, k);
          look.aside.lerp(wanted.aside, k);
          look.side.lerp(wanted.side, k).normalize();
          moving = Math.abs(look.distance / look.half / before - 1) > 1e-5;
        }
        stand();
      }
      seen = { ride, viewSeq: p.viewSeq, zoomSeq: p.zoom.seq };
      if (!dirty && !changed && !moving && !asked && !pressed) return;
      dirty = false;
      drawnAt = { t, covered: p.covered };

      // Seen from the craft there is no craft to see, nor any line drawn round it.
      const aboard = !!ride?.look && !p.free;
      // How far the eye is into the night side: only there does light come through
      // the edge of the air, which is far brighter than light falling on it.
      const behind = -v.copy(camera.position).normalize().dot(toSun);
      const night = ride?.look ? THREE.MathUtils.smoothstep(behind, 0.93, 0.99) : 0;
      sheen.intensity = 0.22 - 0.17 * night;
      lamp.intensity = 0.42 - 0.38 * night;
      edge.visible = night > 0;
      edge.material.uniforms.uColor.value.copy(edgeTone).multiplyScalar(6 * night);
      camera.fov = THREE.MathUtils.radToDeg(Math.atan(look.half)) * 2;
      camera.setViewOffset(width(), height(), p.covered / 2, 0, width(), height());
      const clear = Math.min(
        camera.position.length() - saturnRadius,
        camera.position.distanceTo(home) - (ride ? ride.radiusKm * UNIT : 0),
        // Round the planet the craft may pass between it and the eye.
        ride && !aboard ? camera.position.distanceTo(place(ride.craftAt(t), v).add(home)) : Infinity
      );
      camera.near = THREE.MathUtils.clamp(clear * 0.04, 2e-5, 1);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      sky.group.position.copy(camera.position);
      lamp.position.copy(camera.position);

      // --- the path: close to, the engraving is coarser than what is told ---
      const distance = camera.position.distanceTo(controls.target);
      // Round the planet hundreds of turns would lie over the one being told.
      const [near, full] = ride && !isMoon(ride.stop.body) ? [30, 60] : [1.5, 12];
      const wide = THREE.MathUtils.smoothstep(distance, near, full);
      whole.visible = flown.visible = wide > 0;
      (whole.material as THREE.LineBasicMaterial).opacity = 0.1 * wide;
      (flown.material as THREE.LineBasicMaterial).opacity = 0.2 * wide;
      flownPart.setDrawRange(0, reached(t));
      const { from, to } = tour.turnAt(t);
      if (from !== turnFrom) {
        turnFrom = from;
        lay(turn, path.subarray(Math.max(0, reached(from) - 1) * 3, reached(to) * 3));
      }
      turn.material.opacity = wide;
      turn.visible = wide > 0;
      system.show(1, false, !ride?.look);

      // --- the craft, and a meeting ---
      meeting.visible = !!ride && !aboard;
      if (ride) {
        meeting.position.copy(home);
        if (laid !== ride) {
          laid = ride;
          rideTimes = spread(ride.times, RIDE_BETWEEN);
          fallTimes = ride.lander ? spread(ride.lander.times, RIDE_BETWEEN) : [];
          if (ride.burn) rideTimes = [...rideTimes, ride.burn.from, ride.burn.to].sort((a, b) => a - b);
          lay(ahead, along(rideTimes, ride.craftAt));
          lay(fall, ride.lander ? along(fallTimes, ride.lander.at) : []);
        }
        lay(done, along(rideTimes, ride.craftAt, t));
        if (ride.burn && t > ride.burn.from) lay(engine, along(rideTimes, ride.craftAt, Math.min(t, ride.burn.to), ride.burn.from));
        else engine.visible = false;
        place(ride.craftAt(t), craftAt);
        lay(measure, [0, 0, 0, ...craftAt.toArray()]);
        craftAt.add(home);
        if (ride.lander) {
          const now = Math.min(t, ride.lander.down);
          lay(fell, along(fallTimes, ride.lander.at, now));
          place(ride.lander.at(now), landerAt).add(home);
        } else fell.visible = false;
      } else place(tour.craftAt(t), craftAt);
      const size = (px: number, where: THREE.Vector3) => px / pixels(1, where);
      craft.visible = !aboard;
      craft.position.copy(craftAt);
      const craftPx = ride ? CRAFT_PX : CRAFT_AFAR_PX;
      if (!aboard) craft.scale.setScalar(size(craftPx, craftAt));
      craft.lookAt(sight.copy(craftAt).add(toSun)); // Earth is never far from the Sun, seen from here
      lander.visible = !!ride?.lander;
      if (lander.visible) {
        lander.position.copy(landerAt);
        lander.scale.setScalar(size(LANDER_PX, landerAt));
        lander.lookAt(home);
      }
      pins.points.position.copy(camera.position);
      bodies.forEach((key, i) => {
        const here = moonAt(key, v);
        const px = pixels(radiusOf(key), here);
        pins.set(i, here.sub(camera.position), shown(key) ? 1 - THREE.MathUtils.smoothstep(px, 1, 2) : 0);
      });
      v.copy(saturn.pivot.position);
      pins.set(SATURN_PIN, v.clone().sub(camera.position), 1 - THREE.MathUtils.smoothstep(pixels(saturnRadius, v), 2, 4));
      const { look: back } = ride ?? {};
      const afar = (km: Km, out: THREE.Vector3) => place(km, out).sub(camera.position).setLength(FAR_OFF);
      if (back) {
        pins.set(EARTH_PIN, afar(back.earthAt(t), earthAt), 1);
        pins.set(SUN_PIN, afar(back.sunAt(t), sunFrom), 1);
      } else for (const i of [EARTH_PIN, SUN_PIN]) pins.set(i, v, 0);

      // --- names, most important first ---
      const o = mount!.getBoundingClientRect();
      taken = [...document.querySelectorAll(CHROME)].map((el) => {
        const r = el.getBoundingClientRect();
        return { l: r.left - o.left, t: r.top - o.top, r: r.right - o.left, b: r.bottom - o.top };
      });
      const high = (up: number) =>
        `${up < 1 ? "Under 1 km" : formatKm(up)} above ${ride!.stop.body === "saturn" ? "the clouds" : nameOf(ride!.stop.body)}`;
      if (ride?.lander) {
        // A forecast comes down in its own time, and says so until the lander did.
        const { down, touched } = ride.lander;
        const where = t >= touched ? "On the ground" : t >= down ? "Down, by the forecast" : high(Math.hypot(...ride.lander.at(t)) - ride.radiusKm);
        print(landerName, landerAt, LANDER_PX + 6, true, where);
      } else unprint(landerName);
      if (back) {
        print(earthName, earthAt.add(camera.position), 10, true, billionKm(apart(back.earthAt(t), ride!.craftAt(t))));
        print(sunName, sunFrom.add(camera.position), 12, true);
      } else for (const n of [earthName, sunName]) unprint(n);
      if (aboard) unprint(craftName);
      else {
        const firing = ride?.burn && t >= ride.burn.from && t <= ride.burn.to ? "Engine on\n" : "";
        // From afar the moon that is met lies under the craft, name and all.
        const by = rides.find((r) => r.stop.body !== "saturn" && t >= r.start && t <= r.end);
        const where = ride && !back ? firing + high(ride.aboveAt(t)) : by && !ride ? `At ${nameOf(by.stop.body)}` : "";
        print(craftName, craftAt, craftPx + 6, true, where);
      }
      const met = ride?.stop.body;
      const nameSaturn = () =>
        print(saturnName, saturn.pivot.position, pixels(saturnRadius * 1.1, saturn.pivot.position) + 6, false);
      const first = !ride || met === "saturn";
      if (first) nameSaturn();
      bodies
        .map((key, i) => ({ key, n: moonNames[i] }))
        .sort((a, b) => Number(b.key === met) - Number(a.key === met) || radiusKm(b.key) - radiusKm(a.key))
        .forEach(({ key, n }) => {
          const here = moonAt(key, at).clone();
          const room = key === met || !isMoon(key) || pixels(MOONS[key].a_km * UNIT, saturn.pivot.position) > ROOM_PX;
          if (room && shown(key)) print(n, here, pixels(radiusOf(key), here) + 6, false);
          else unprint(n);
        });
      if (!first) nameSaturn();
      renderer.render(scene, camera);
    }

    const fit = () => {
      renderer.setSize(width(), height());
      camera.aspect = width() / height();
      dirty = true;
    };
    const resized = new ResizeObserver(fit);
    resized.observe(mount);
    fit();
    frame = requestAnimationFrame(loop);

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      resized.disconnect();
      controls.dispose();
      scene.traverse((object) => {
        const { geometry, material } = object as THREE.Mesh;
        geometry?.dispose();
        for (const m of material ? [material].flat() : []) {
          (m as THREE.MeshLambertMaterial).map?.dispose();
          ((m as THREE.ShaderMaterial).uniforms?.uMap?.value as THREE.Texture | null | undefined)?.dispose();
          m.dispose();
        }
      });
      sky.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      names.remove();
    };
    // The scene is built once and reads every prop back out of propsRef.
  }, []);

  if (!drawable) return <p className="tour-flat">This map needs 3D graphics, which this browser does not offer.</p>;
  return (
    <div
      ref={mountRef}
      role="img"
      aria-label="Saturn, its moons and the path of Cassini round them"
      style={{ position: "absolute", inset: 0 }}
    />
  );
}
