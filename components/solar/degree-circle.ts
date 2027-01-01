/**
 * The graduated circle round the 3D orrery: heliocentric ecliptic longitude,
 * J2000, the same angle every position on the map is computed from. It is the
 * one drawn thing in a photographed scene, and it is there to be read: each
 * planet has an index on it in its own colour. Under a voyage a hand also runs
 * from the Sun through the craft to the degree the craft stands at.
 */
import * as THREE from "three";

const TURN = Math.PI * 2;
/** Clear of the heliopause on the log scale (280) and of Neptune on the linear. */
const INNER = 300;
const OUTER = 332;
/** Taller than wide, as letters painted on a road are, and for the same
 *  reason: they are read at a slant. */
const NUMERAL_HEIGHT = 20;
const NUMERAL_WIDTH = 28;

export interface DegreeCircle {
  group: THREE.Group;
  /** World positions; only their direction from the Sun is used. */
  setPlanet(i: number, x: number, z: number): void;
  setProbe(x: number, z: number): void;
  /** The hand and its index, which are about a craft and not about the map. */
  probeShown(on: boolean): void;
  /** Numerals are drawn on canvases, so they wait for the face to load. */
  letter(fontFamily: string): void;
}

const onCircle = (radius: number, deg: number) => {
  const a = (deg / 360) * TURN;
  return new THREE.Vector3(radius * Math.cos(a), 0, -radius * Math.sin(a));
};
/** Turns something built along +X to face a direction on the ecliptic. */
const heading = (x: number, z: number) => Math.atan2(-z, x);

function ring(radius: number, material: THREE.LineBasicMaterial): THREE.Line {
  const pts = Array.from({ length: 361 }, (_, d) => onCircle(radius, d));
  return new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), material);
}

function index(size: number, color: THREE.ColorRepresentation): THREE.Mesh {
  const tip = INNER - 1.5;
  const geo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(tip, 0, 0),
    new THREE.Vector3(tip - size * 1.7, 0, size * 0.6),
    new THREE.Vector3(tip - size * 1.7, 0, -size * 0.6),
  ]);
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
}

export function buildDegreeCircle(opts: {
  brass: THREE.Color;
  /** Brass may mark but not carry a word: numerals take the text brass. */
  brassText: THREE.Color;
  route: THREE.Color;
  planetColors: string[];
  sunRadius: number;
}): DegreeCircle {
  const group = new THREE.Group();
  const line = (opacity: number) =>
    new THREE.LineBasicMaterial({ color: opts.brass, transparent: true, opacity, depthWrite: false });

  // The limb: a flat band of thin metal between two scribed circles.
  const band = new THREE.Mesh(
    new THREE.RingGeometry(INNER, OUTER, 180, 1),
    new THREE.MeshBasicMaterial({
      color: opts.brass,
      transparent: true,
      opacity: 0.07,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  band.rotation.x = -Math.PI / 2;
  group.add(band, ring(INNER, line(0.85)), ring(OUTER, line(0.5)));

  const fine: THREE.Vector3[] = [];
  const bold: THREE.Vector3[] = [];
  for (let d = 0; d < 360; d++) {
    const ten = d % 10 === 0;
    const length = ten ? 7 : d % 5 === 0 ? 5 : 2.6;
    (ten ? bold : fine).push(onCircle(INNER, d), onCircle(INNER + length, d));
  }
  group.add(
    new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(fine), line(0.5)),
    new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(bold), line(0.95))
  );

  const planets = opts.planetColors.map((c) => index(6, c));
  const probe = index(9, opts.route);
  const hand = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(opts.sunRadius * 1.5, 0, 0),
      new THREE.Vector3(INNER - 1.5, 0, 0),
    ]),
    new THREE.LineBasicMaterial({ color: opts.route, transparent: true, opacity: 0.28, depthWrite: false })
  );
  group.add(...planets, probe, hand);

  const numerals = new THREE.Group();
  group.add(numerals);

  return {
    group,
    setPlanet(i, x, z) {
      planets[i].rotation.y = heading(x, z);
    },
    setProbe(x, z) {
      probe.rotation.y = hand.rotation.y = heading(x, z);
    },
    probeShown(on) {
      probe.visible = hand.visible = on;
    },
    letter(fontFamily) {
      for (const old of [...numerals.children] as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[]) {
        old.geometry.dispose();
        old.material.map?.dispose();
        old.material.dispose();
        numerals.remove(old);
      }
      for (let d = 0; d < 360; d += 30) {
        const canvas = document.createElement("canvas");
        canvas.width = 256;
        canvas.height = 128;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.font = `500 104px ${fontFamily}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = "#fff";
        ctx.fillText(`${d}°`, 128, 68);
        const map = new THREE.CanvasTexture(canvas);
        map.anisotropy = 8; // it lies flat and is read at a slant
        const plate = new THREE.Mesh(
          new THREE.PlaneGeometry(NUMERAL_WIDTH, NUMERAL_HEIGHT),
          new THREE.MeshBasicMaterial({
            map,
            color: opts.brassText,
            transparent: true,
            side: THREE.DoubleSide,
            depthWrite: false,
          })
        );
        // Flat on the ecliptic with its head outward: the camera always looks
        // across at the far side of the circle, where that reads upright.
        plate.rotation.set(-Math.PI / 2, 0, (d / 360) * TURN - Math.PI / 2);
        plate.position.copy(onCircle(INNER + 19, d));
        numerals.add(plate);
      }
    },
  };
}
