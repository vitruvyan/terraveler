/* The worlds on their arms.
 *
 * A realm of the atlas (lib/realms.ts) is a world here: one globe, one arm, one
 * craft. Adding a realm is one entry in WORLDS; nothing in the scene counts them,
 * and test/crew-story.test.ts fails if a realm with voyages has no world.
 * The rules for how a world may be cut are in docs/CREW_ORRERY.md. */
import * as THREE from "three";
import type { RouteStop } from "@/lib/orreryAtlas";
import type { RealmId } from "@/lib/realms";
import { Batch, drawnSheet, TINT } from "./carpentry";
import coastlines from "./coastlines.json";
import { engraving } from "./press";

const TAU = Math.PI * 2;
const MAP_W = 2048, MAP_H = 1024;
const rad = (degrees: number) => (degrees * Math.PI) / 180;
const px = (lon: number) => ((lon + 180) / 360) * MAP_W;
const py = (lat: number) => ((90 - lat) / 180) * MAP_H;

/** A globe hangs from its arm, so that whoever walks the plank can step onto the crown. */
const HANG = 0.74;
export const centreOf = (r: number) => -r * HANG;
export const crownOf = (r: number) => r * (1 - HANG);
/** How far from its centre a globe meets the plank. */
export const shoulderOf = (r: number) => r * Math.sqrt(1 - HANG * HANG);

export interface World {
  /** Where its arm points, in degrees round the table. */
  bearing: number;
  /** From the lamp to the globe's centre. */
  distance: number;
  radius: number;
  build(group: THREE.Group, radius: number, routes: readonly RouteStop[][], pens: Pens): void;
}

/** The page's own ink, at a strength. */
export type Ink = (alpha: number) => string;

/** What the globes are drawn with, both read from the page's tokens. */
export interface Pens {
  ink: Ink;
  route: string;
}

/** The place on Earth that is uppermost: the Caribbean, so that both shores of the Atlantic face the reader. */
const EARTH_CROWN: LonLat = [-62, 16];
type LonLat = readonly [lon: number, lat: number];

export const WORLDS: Record<RealmId, World> = {
  earth: {
    bearing: 0,
    distance: 11.2,
    radius: 3.1,
    build(group, r, routes, pens) {
      group.add(globe(r, earthGores(routes, pens), EARTH_CROWN));
      const b = new Batch();
      b.at({ x: 1.05, y: crownOf(r) - 0.22, z: -0.2, ry: -0.35, s: 0.8 }, () => ship(b));
      group.add(b.mesh(engraving()));
    },
  },
  surface: {
    bearing: 90,
    distance: 9.8,
    radius: 2.1,
    build(group, r, _routes, { ink }) {
      group.add(globe(r, moonGores(ink), [20, 10], 0.16)); // a pale body, and it stands in its own shade
      const b = new Batch();
      b.at({ x: 0.2, y: crownOf(r) - 0.12, z: 0, ry: 0.3, s: 0.78 }, () => lander(b));
      group.add(b.mesh(engraving()));
    },
  },
  space: {
    bearing: 203,
    distance: 11.8,
    radius: 2.5,
    build(group, r) {
      const b = new Batch();
      armillary(b, r);
      b.at({ x: 0.35, y: crownOf(r) + 0.1, z: -0.3, ry: -0.5 }, () => probe(b));
      group.add(b.mesh(engraving()));
    },
  },
};

/** There is always one arm with nothing on it: the next section starts there. */
export const FREE_ARM = { bearing: 312, distance: 7.8, radius: 0.55 };

export function socket(group: THREE.Group) {
  const b = new Batch();
  b.lathe(
    [[0, -0.5], [0.12, -0.45], [0.16, -0.2], [0.5, 0], [0.62, 0.22], [0.56, 0.22], [0.42, 0.06], [0, -0.02]],
    {},
    { tint: TINT.brass },
  );
  b.ring(0.6, 0.035, { y: 0.22, rx: Math.PI / 2 }, { tint: TINT.brass });
  group.add(b.mesh(engraving()));
}

/** Where a place points from the centre of an unturned globe. */
function toward([lon, lat]: LonLat): THREE.Vector3 {
  const f = rad(lon + 180), t = rad(90 - lat);
  return new THREE.Vector3(-Math.sin(t) * Math.cos(f), Math.cos(t), Math.sin(t) * Math.sin(f));
}

/** The turn that brings one place uppermost, with north away from the reader. */
function turned(crown: LonLat): THREE.Matrix4 {
  const up = toward(crown);
  const north = new THREE.Vector3(0, 1, 0).addScaledVector(up, -up.y).normalize();
  const east = north.clone().cross(up);
  return new THREE.Matrix4().makeBasis(east, up, north.negate()).transpose();
}

/** Where a place on Earth is, from the centre of the globe in the scene. */
export function overEarth(place: LonLat, height: number): THREE.Vector3 {
  return toward(place).applyMatrix4(turned(EARTH_CROWN)).multiplyScalar(height);
}

function globe(r: number, gores: THREE.Texture, crown: LonLat, bias = 0.06): THREE.Mesh {
  const ball = new THREE.SphereGeometry(r, 72, 48);
  // Turned before it is cut, so that the strokes stay level.
  ball.applyMatrix4(turned(crown));
  const b = new Batch();
  b.add(ball, {}, { bias, hatch: "round" });
  const mesh = b.mesh(engraving({ map: gores, mapInk: 1, even: 7 }));
  mesh.position.y = centreOf(r);
  return mesh;
}

/* ------------------------------------------------------- the printed gores */

const PAPER = "rgb(240,214,164)", SEA = "rgb(214,220,204)", SHORE = "rgba(86,136,136,.55)";

function earthGores(routes: readonly RouteStop[][], { ink, route }: Pens): THREE.CanvasTexture {
  return drawnSheet(MAP_W, MAP_H, (x) => {
    x.fillStyle = SEA;
    x.fillRect(0, 0, MAP_W, MAP_H);
    x.strokeStyle = ink(0.28);
    x.lineWidth = 1.6;
    for (let lon = -180; lon <= 180; lon += 15) line(x, [px(lon), 0], [px(lon), MAP_H]);
    for (let lat = -75; lat <= 75; lat += 15) line(x, [0, py(lat)], [MAP_W, py(lat)]);

    // Every polity is stroked and then all of them are filled, which leaves the coasts and no borders.
    x.beginPath();
    for (const ring of coastlines.rings) {
      ring.forEach(([lon, lat], i) => (i ? x.lineTo(px(lon), py(lat)) : x.moveTo(px(lon), py(lat))));
      x.closePath();
    }
    x.lineJoin = "round";
    const passes: [string, number][] = [[SHORE, 26], [ink(1), 7]];
    for (const [style, width] of passes) {
      x.strokeStyle = style;
      x.lineWidth = width;
      x.stroke();
    }
    x.fillStyle = x.strokeStyle = PAPER;
    x.lineWidth = 1.5;
    x.fill();
    x.stroke();

    x.strokeStyle = route;
    x.lineWidth = 3.6;
    x.setLineDash([12, 8]);
    for (const route of routes) {
      x.beginPath();
      route.forEach(([lon, lat], i) => {
        const before = route[i - 1];
        const broken = !before || Math.abs(before[0] - lon) > 180; // the sheet ends at the antimeridian
        if (broken) x.moveTo(px(lon), py(lat));
        else x.lineTo(px(lon), py(lat));
      });
      x.stroke();
    }
    x.setLineDash([]);
    x.lineWidth = 3;
    for (const [lon, lat, certain] of routes.flat()) {
      x.beginPath();
      x.arc(px(lon), py(lat), 7, 0, TAU);
      x.fillStyle = certain ? route : PAPER;
      x.fill();
      x.stroke();
    }
  });
}

function line(x: CanvasRenderingContext2D, from: [number, number], to: [number, number]) {
  x.beginPath();
  x.moveTo(...from);
  x.lineTo(...to);
  x.stroke();
}

/** Craters are drawn, not surveyed: the voyage's own map is where the Moon is true. */
function moonGores(ink: Ink): THREE.CanvasTexture {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return drawnSheet(MAP_W, MAP_H, (x) => {
    x.fillStyle = "rgb(233,224,203)";
    x.fillRect(0, 0, MAP_W, MAP_H);
    x.fillStyle = "rgba(150,136,112,.30)";
    for (let i = 0; i < 26; i++) {
      const cx = random() * MAP_W, cy = MAP_H * (0.2 + random() * 0.6), r = 40 + random() * 110;
      x.beginPath();
      for (let k = 0; k <= 24; k++) {
        const t = (k / 24) * TAU, wobble = r * (1 + 0.22 * Math.sin(t * 3 + i) + 0.12 * Math.sin(t * 5 + i * 2));
        x.lineTo(cx + Math.cos(t) * wobble * 1.4, cy + Math.sin(t) * wobble);
      }
      x.fill();
    }
    for (let i = 0; i < 190; i++) {
      const cx = random() * MAP_W, cy = MAP_H * (0.08 + random() * 0.84), r = 5 + random() ** 3 * 46;
      x.save();
      x.translate(cx, cy);
      x.scale(1 / Math.max(0.3, Math.sin((cy / MAP_H) * Math.PI)), 1); // round once it is wrapped
      x.beginPath();
      x.arc(0, 0, r, 0, TAU);
      x.fillStyle = "rgba(247,239,220,.9)";
      x.fill();
      x.lineWidth = 3;
      x.strokeStyle = ink(0.85);
      x.stroke();
      x.beginPath();
      x.arc(0, 0, r * 0.74, 0.3, 2.9);
      x.lineWidth = Math.max(2, r * 0.16);
      x.strokeStyle = ink(0.55);
      x.stroke();
      x.restore();
    }
  });
}

/* --------------------------------------------------------------- the crafts */

function ship(b: Batch) {
  b.board(
    [[-1.5, 0.75], [-1.3, 0.1], [-0.9, -0.2], [1, -0.2], [1.45, 0.55], [1.1, 0.5], [-0.7, 0.42], [-0.8, 0.75]],
    0.56,
    { z: -0.28 },
    { bias: -0.15 },
  );
  b.board([[-1.52, 0.56], [1.38, 0.42], [1.4, 0.52], [-1.52, 0.7]], 0.6, { z: -0.3 }, { tint: TINT.timber });
  const canvas = { tint: TINT.paper, bias: 0.25 };
  for (const [x, h] of [[-0.75, 2], [0.1, 2.5], [0.85, 2]]) {
    b.rod([x, 0.3, 0], [x, h + 0.2, 0], 0.04);
    b.board([[-0.42, 0], [0.42, 0], [0.36, 0.8], [-0.36, 0.8]], 0.03, { x: x + 0.06, y: h * 0.36, z: 0.02, ry: 0.5 }, canvas);
    b.board([[-0.32, 0], [0.32, 0], [0.24, 0.55], [-0.24, 0.55]], 0.03, { x: x + 0.06, y: h * 0.36 + 0.88, z: 0.02, ry: 0.5 }, canvas);
  }
  b.rod([1.3, 0.5, 0], [2.05, 0.95, 0], 0.035);
}

function lander(b: Batch) {
  for (let i = 0; i < 4; i++) {
    const c = Math.cos((i * TAU) / 4 + 0.78), s = Math.sin((i * TAU) / 4 + 0.78);
    b.rod([c * 0.55, 0.85, s * 0.55], [c * 1.15, 0.1, s * 1.15], 0.045);
    b.rod([c * 0.55, 0.5, s * 0.55], [c, 0.3, s], 0.03);
    b.cylinder(0.2, 0.2, 0.05, { x: c * 1.17, y: 0.06, z: s * 1.17 }, { segments: 12 });
  }
  b.cylinder(0.78, 0.78, 0.5, { y: 0.72 }, { segments: 8, tint: TINT.ochre });
  b.cylinder(0.25, 0.12, 0.22, { y: 0.36 });
  b.cylinder(0.5, 0.58, 0.55, { y: 1.25 }, { segments: 8 });
  b.box(0.7, 0.5, 0.75, { y: 1.62, z: 0.06 });
  for (const s of [-1, 1]) b.board([[s * 0.3, 0], [s * 0.06, 0], [s * 0.3, 0.26]], 0.02, { y: 1.52, z: 0.44 }, { bias: -0.9 });
  b.rod([0.3, 1.8, 0], [0.5, 2.25, 0], 0.02);
  b.lathe([[0, 0], [0.18, 0.06], [0.24, 0.16]], { x: 0.5, y: 2.2, rz: -0.5 });
  for (let i = 0; i < 5; i++) b.box(0.26, 0.025, 0.03, { y: 0.22 + i * 0.15, z: 0.98 - i * 0.06 });
}

function probe(b: Batch) {
  b.cylinder(0.34, 0.34, 0.24, { y: 1 }, { segments: 10 });
  b.lathe([[0, 0], [0.4, 0.08], [0.78, 0.32], [0.76, 0.36], [0.38, 0.13], [0, 0.05]], { y: 1.16, rx: 0.5 }, { bias: 0.2 });
  b.rod([0, 1.3, 0], [0, 1.85, 0.28], 0.02);
  b.rod([0, 1, 0], [-1.5, 1.2, 0.2], 0.026);
  b.rod([0, 1, 0], [1.25, 0.7, -0.5], 0.026);
  b.rod([0, 1, 0], [0.5, 1.7, -1.3], 0.026);
  b.box(0.3, 0.22, 0.22, { x: -1.5, y: 1.2, z: 0.2 });
  b.cylinder(0.09, 0.09, 0.5, { x: 1.25, y: 0.7, z: -0.5, rz: 1.2 });
  b.rod([0, 0.1, 0], [0, 0.95, 0], 0.05, { tint: TINT.brass });
}

/** Space has no ground to stand on: rings, and what crosses them. */
function armillary(b: Batch, r: number) {
  const brass = { tint: TINT.brass };
  b.at({ y: centreOf(r) }, () => {
    for (const turn of [{}, { rx: Math.PI / 2 }, { ry: Math.PI / 2 }]) b.ring(r, 0.055, turn, { ...brass, segments: 72 });
    b.at({ rx: 1.2, ry: 0.3 }, () =>
      b.add(new THREE.CylinderGeometry(r * 0.97, r * 0.97, 0.34, 72, 1, true), { rx: Math.PI / 2 }, { ...brass, bias: 0.1 }),
    );
    b.ball(0.3, {}, { tint: TINT.flame, bias: 0.5 });
    b.at({ rx: 0.42 }, () => {
      const orbits = [
        { at: 0.85, size: 0.2, angle: 0.6, tint: TINT.ochre },
        { at: 1.25, size: 0.17, angle: 2.4, tint: TINT.bone, ringed: true },
        { at: 1.65, size: 0.13, angle: 4.1, tint: TINT.verdigris },
        { at: 2.05, size: 0.13, angle: 5.6, tint: TINT.indigo },
      ];
      for (const { at, size, angle, tint, ringed } of orbits) {
        const x = Math.cos(angle) * at, z = Math.sin(angle) * at;
        b.ring(at, 0.012, { rx: Math.PI / 2 }, { segments: 48, rings: 5 });
        b.ball(size, { x, z }, { tint });
        if (ringed) b.ring(size * 1.8, 0.03, { x, z, rx: 1.2 }, { segments: 24, rings: 5 });
      }
    });
  });
  b.cylinder(1.05, 1.05, 0.1, { y: crownOf(r) - 0.02 }, { ...brass, segments: 28, hatch: "flat" });
}
