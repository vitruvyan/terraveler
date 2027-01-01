/**
 * The moons of one planet: their orbits, drawn, and their globes, photographed.
 *
 * All of them keep one face to their planet, so a moon is turned as well as
 * placed: the side of Io that faces Jupiter is the side that faces it here.
 */
import * as THREE from "three";
import { eclipticToWorld, buildAir, buildCircle } from "@/components/solar/bodies";
import { moonDirection, moonPlaced, moonPole, MOONS, moonsOf, type MoonName } from "@/lib/moon-ephemeris";
import { moonOrbit, moonRadius } from "@/lib/orrery-moons";
import { moonOrbitAt, moonRadiusAt } from "@/lib/orrery-truth";
import type { PlanetName } from "@/lib/planet-ephemeris";

/** What a moon looks like until its map comes, and always for the ones without
 *  one: Titan shows only haze, Uranus's moons have been photographed on one
 *  half, and the USGS archive the maps come from has none of Deimos. */
const TONE: Record<MoonName, number> = {
  moon: 0x9a958f,
  phobos: 0x6b635a,
  deimos: 0x8a7f72,
  io: 0xc2a45c,
  europa: 0xb8b0a2,
  ganymede: 0x7d7768,
  callisto: 0x575048,
  mimas: 0xadadad,
  enceladus: 0xe6e6e6,
  tethys: 0xd3d3d3,
  dione: 0xc2c2c2,
  rhea: 0xb7b7b7,
  titan: 0xd6a04a,
  iapetus: 0x8c8882,
  miranda: 0x9d9d9d,
  ariel: 0xb5b3b0,
  umbriel: 0x6e6d6c,
  titania: 0x9b948e,
  oberon: 0x8b837c,
  triton: 0xb0a49b,
};

export const MOON_TEXTURES: Partial<Record<MoonName, string>> = {
  moon: "moons/2k_moon.webp",
  phobos: "moons/1k_phobos.webp",
  io: "moons/2k_io.webp",
  europa: "moons/2k_europa.webp",
  ganymede: "moons/2k_ganymede.webp",
  callisto: "moons/2k_callisto.webp",
  mimas: "moons/1k_mimas.webp",
  enceladus: "moons/1k_enceladus.webp",
  tethys: "moons/1k_tethys.webp",
  dione: "moons/1k_dione.webp",
  rhea: "moons/1k_rhea.webp",
  iapetus: "moons/1k_iapetus.webp",
  triton: "moons/2k_triton.webp",
};

/** Said beside the moon when the reader goes to look at it: why part of it, or
 *  all of it, is bare. */
export const MOON_BLANKS: Partial<Record<MoonName, string>> = {
  titan: "Haze hides the ground",
  miranda: "Only its south has been photographed",
  ariel: "Only its south has been photographed",
  umbriel: "Only its south has been photographed",
  titania: "Only its south has been photographed",
  oberon: "Only its south has been photographed",
  triton: "Its far north has not been photographed",
};

/** The two of Mars are not round. Half-axes over the mean radius: toward the
 *  planet, toward the pole, along the orbit (IAU 2015). */
const SHAPE: Partial<Record<MoonName, [number, number, number]>> = {
  phobos: [13.0 / 11.1, 9.1 / 11.1, 11.4 / 11.1],
  deimos: [7.8 / 6.2, 5.1 / 6.2, 6.0 / 6.2],
};

export interface MoonModel {
  key: MoonName;
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshLambertMaterial>;
  /** Never drawn: a target the size of a fingertip rather than of a moon. */
  hit: THREE.Mesh;
  /** Radius and distance from the planet as they are drawn now, in world units. */
  radius: number;
  orbit: number;
  /** Whether its circle can be trusted for the day on the map. */
  placed: boolean;
}

export interface MoonSystem {
  group: THREE.Group;
  moons: MoonModel[];
  /** Stand every moon where it was at `t`: on its fitted circle, or exactly
   *  where `seen` says, in km from the planet, ecliptic J2000. */
  place(t: number, seen?: (key: MoonName) => readonly [number, number, number]): void;
  /** Sizes and distances: 0 as drawn, 1 as they are. `planetScale` is that of
   *  the planet's own group, which the moons stand in. */
  fit(k: number, planetScale: number): void;
  /** 0 hides the system; `running` leaves only the orbits, because at the
   *  speed the clock runs a moon is everywhere on its orbit at once. */
  show(presence: number, running: boolean, orbits: boolean): void;
}

export function buildMoons(planet: PlanetName, brass: THREE.Color): MoonSystem | null {
  const keys = moonsOf(planet);
  if (keys.length === 0) return null;
  const group = new THREE.Group();
  const line = new THREE.LineBasicMaterial({ color: brass, transparent: true, depthWrite: false });
  const orbits = new THREE.Group();
  group.add(orbits);

  const rings: THREE.Line[] = [];
  const moons = keys.map((key): MoonModel => {
    const ring = buildCircle(moonOrbit(key), line, 512); // it is seen from beside the moon
    rings.push(ring);
    orbits.add(ring);
    const radius = moonRadius(key);
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 48, 32),
      new THREE.MeshLambertMaterial({ color: TONE[key] })
    );
    if (key === "titan") mesh.add(buildAir(radius * 1.06, 0xe0a050));
    const hit = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial());
    hit.visible = false; // the raycaster still finds it
    hit.userData = { kind: "body", view: key };
    group.add(mesh, hit);
    return { key, mesh, hit, radius, orbit: moonOrbit(key), placed: true };
  });

  const up = new THREE.Vector3(0, 1, 0);
  const pole = new THREE.Vector3();
  const facing = new THREE.Vector3();
  const side = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  let placed = NaN;
  let within = 1;

  return {
    group,
    moons,
    place(t, seen) {
      if (t === placed && seen === undefined) return;
      placed = seen ? NaN : t;
      moons.forEach((m, i) => {
        m.placed = moonPlaced(m.key, t);
        eclipticToWorld(moonPole(m.key, t), pole);
        const exact = seen?.(m.key);
        const km = exact ? Math.hypot(...exact) : MOONS[m.key].a_km;
        eclipticToWorld(exact ?? moonDirection(m.key, t), facing).normalize();
        rings[i].quaternion.setFromUnitVectors(up, pole);
        m.mesh.position.copy(facing).multiplyScalar(((m.orbit / within) * km) / MOONS[m.key].a_km);
        m.hit.position.copy(m.mesh.position);
        // The middle of every map is the face turned to the planet, and three
        // wraps the middle of a map onto +x.
        facing.negate();
        side.crossVectors(facing, pole);
        m.mesh.quaternion.setFromRotationMatrix(basis.makeBasis(facing, pole, side));
      });
    },
    fit(k, planetScale) {
      within = planetScale;
      placed = NaN;
      moons.forEach((m, i) => {
        // Drawn, they keep their planet's own scale; true, they have theirs.
        m.orbit = k > 0 ? moonOrbitAt(m.key, k) : moonOrbit(m.key) * planetScale;
        m.radius = k > 0 ? moonRadiusAt(m.key, k) : moonRadius(m.key) * planetScale;
        rings[i].scale.setScalar(m.orbit / planetScale / moonOrbit(m.key));
        m.mesh.scale
          .set(...(SHAPE[m.key] ?? [1, 1, 1]))
          .multiplyScalar(m.radius / planetScale / moonRadius(m.key));
      });
    },
    show(presence, running, withOrbits) {
      group.visible = presence > 0.01;
      orbits.visible = withOrbits;
      line.opacity = presence * (running ? 0.6 : 0.34);
      for (const m of moons) m.mesh.visible = m.placed && !running && presence > 0.5;
    },
  };
}
