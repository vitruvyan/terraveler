/* The globes, and how each of them opens.
 *
 * A world is a printed globe with a craft on its crown. When the reader goes
 * aboard it opens, each in its own way: the Earth by its gores, which fall like
 * petals; the Moon like a pocket globe in its case, with the sky inside the lid
 * (the globe of Price and Senex, c. 1710, has it there); and Space, which has no
 * shell, by its rings, which fall into one plane and become the rim of a wheel. */
import * as THREE from "three";
import type { RouteStop } from "@/lib/orreryAtlas";
import { Batch, drawnSheet, TINT } from "./carpentry";
import coastlines from "./coastlines.json";
import { engraving } from "./press";

const TAU = Math.PI * 2;
const QUARTER = Math.PI / 2;
const MAP_W = 2048, MAP_H = 1024;
const { smoothstep } = THREE.MathUtils;
const rad = (degrees: number) => (degrees * Math.PI) / 180;
const px = (lon: number) => ((lon + 180) / 360) * MAP_W;
const py = (lat: number) => ((90 - lat) / 180) * MAP_H;

/** A globe hangs from its arm, so that whoever walks the plank can step onto the crown. */
const HANG = 0.74;
export const centreOf = (r: number) => -r * HANG;
export const crownOf = (r: number) => r * (1 - HANG);
/** How far from its centre a globe meets the plank. */
export const shoulderOf = (r: number) => r * Math.sqrt(1 - HANG * HANG);

/** The page's own ink, at a strength. */
export type Ink = (alpha: number) => string;

/** What the globes are drawn with, read from the page's tokens. */
export interface Pens {
  ink: Ink;
  route: string;
  /** The sky that is printed inside every globe. */
  sky: THREE.CanvasTexture;
}

/** A globe as it stands on its arm. */
export interface Globe {
  group: THREE.Group;
  /** 0 shut, 1 open. */
  open(k: number): void;
  /** Turns it on its own axis, where what comes out of it turns too. */
  turn?(angle: number): void;
}

type LonLat = readonly [lon: number, lat: number];
/** The place on Earth that is uppermost: the Caribbean, so that both shores of the Atlantic face the reader. */
const EARTH_CROWN: LonLat = [-62, 16];
const MOON_CROWN: LonLat = [20, 10];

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

/** Part of a globe between two bearings, cut from the whole sheet where the globe would have it. */
function gore(r: number, crown: LonLat, from: number, sweep: number, segments: number): THREE.BufferGeometry {
  // three.js starts a sphere at -x and turns towards +z; bearings here start at +x and turn towards the reader
  const g = new THREE.SphereGeometry(r, segments, 48, Math.PI - from - sweep, sweep).toNonIndexed();
  const { position, uv } = g.attributes, back = turned(crown).transpose(), v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(back).normalize();
    uv.setXY(i, (Math.atan2(v.z, -v.x) / TAU + 1) % 1, 1 - Math.acos(THREE.MathUtils.clamp(v.y, -1, 1)) / Math.PI);
  }
  for (let i = 0; i < position.count; i += 3) {
    const across = [0, 1, 2].map((k) => uv.getX(i + k));
    if (Math.max(...across) - Math.min(...across) < 0.5) continue; // or the triangle spans the edge of the sheet
    across.forEach((u, k) => u < 0.5 && uv.setX(i + k, u + 1));
  }
  return g;
}

/** A piece of globe that turns about `hinge`. Pieces of one globe share a number, so no line is cut where they meet. */
function hinged(geometry: THREE.BufferGeometry, material: THREE.Material, hinge: THREE.Vector3, bias: number, id: number) {
  const pivot = new THREE.Group(), b = new Batch();
  b.add(geometry, {}, { bias, hatch: "round", id });
  const mesh = b.mesh(material);
  mesh.position.copy(hinge).negate();
  pivot.position.copy(hinge);
  pivot.add(mesh);
  return pivot;
}

/** The craft on the crown leaves the sheet before its globe opens. */
function craftOn(group: THREE.Group, draw: (b: Batch) => void) {
  const craft = new THREE.Group(), b = new Batch();
  draw(b);
  craft.add(b.mesh(engraving()));
  group.add(craft);
  return craft;
}

export function earthGlobe(r: number, routes: readonly RouteStop[][], pens: Pens, craft: (b: Batch) => void): Globe {
  const GORES = 12, group = new THREE.Group(), body = new THREE.Group(), foot = new THREE.Vector3(0, -r, 0);
  const sheet = engraving({ map: wrapped(earthSheet(routes, pens)), mapInk: 1, even: 7, lining: pens.sky });
  const petals: { pivot: THREE.Group; axis: THREE.Vector3; reach: number; late: number }[] = [];
  body.position.y = centreOf(r);
  for (let i = 0; i < GORES; i++) {
    const from = (i * TAU) / GORES, middle = from + TAU / GORES / 2, facing = Math.sin(middle);
    const pivot = hinged(gore(r, EARTH_CROWN, from, TAU / GORES, 8), sheet, foot, 0.06, 0.37);
    body.add(pivot);
    if (facing <= 0) continue; // the far half stays up, as the sky behind the ship
    const axis = new THREE.Vector3(facing, 0, -Math.cos(middle));
    petals.push({ pivot, axis, reach: 0.85 + facing * 0.85, late: 0.32 * (1 - facing) });
  }
  group.add(body);
  const ship = craftOn(group, craft);
  return {
    group,
    open(k) {
      for (const { pivot, axis, reach, late } of petals) {
        pivot.quaternion.setFromAxisAngle(axis, smoothstep(k, 0.18 + late, 0.72 + late) * reach);
      }
      sink(ship, k);
    },
  };
}

export function moonGlobe(r: number, pens: Pens, craft: (b: Batch) => void): Globe {
  const group = new THREE.Group(), body = new THREE.Group(), brass = new Batch();
  const sheet = engraving({ map: wrapped(moonSheet(pens.ink)), mapInk: 1, even: 7, lining: pens.sky });
  const shell = { bias: 0.16, id: 0.52 }; // a pale body, and it stands in its own shade
  body.position.y = centreOf(r);
  body.add(hinged(gore(r, MOON_CROWN, Math.PI, Math.PI, 40), sheet, new THREE.Vector3(), shell.bias, shell.id));
  const doors = [-1, 1].map((side) => {
    const half = gore(r, MOON_CROWN, side < 0 ? QUARTER : 0, QUARTER, 20);
    const pivot = hinged(half, sheet, new THREE.Vector3(side * r, 0, 0), shell.bias, shell.id);
    body.add(pivot);
    for (const y of [-0.35, 0.35]) {
      brass.cylinder(0.06, 0.06, 0.3, { x: side * (r + 0.03), y: centreOf(r) + y }, { tint: TINT.brass });
    }
    return { side, pivot };
  });
  group.add(body, brass.mesh(engraving()));
  const lander = craftOn(group, craft);
  return {
    group,
    open(k) {
      for (const { side, pivot } of doors) pivot.rotation.y = side * smoothstep(k, 0.2, 0.95) * 2.25;
      sink(lander, k);
    },
  };
}

function sink(craft: THREE.Group, k: number) {
  const down = smoothstep(k, 0, 0.22);
  craft.position.y = -2.6 * down;
  craft.visible = down < 0.98;
}

/** Space has no ground to stand on: rings, and what crosses them. */
export function armillary(r: number, craft: (b: Batch) => void): Globe {
  const group = new THREE.Group(), gimbal = new THREE.Group(), brass = { tint: TINT.brass }, skin = engraving();
  const piece = (draw: (b: Batch) => void) => {
    const o = new THREE.Group(), b = new Batch();
    draw(b);
    o.add(b.mesh(skin));
    gimbal.add(o);
    return o;
  };
  gimbal.position.y = centreOf(r);
  const rings = [
    { rx: 0, ry: 0, size: 1 },
    { rx: QUARTER, ry: 0, size: 0.985 },
    { rx: 0, ry: QUARTER, size: 1.015 },
  ].map(({ rx, ry, size }) => ({ rx, ry, ring: piece((b) => b.ring(r * size, 0.055, {}, { ...brass, segments: 96 })) }));
  const zodiac = piece((b) =>
    b.add(new THREE.CylinderGeometry(r * 0.97, r * 0.97, 0.34, 72, 1, true), { rx: QUARTER }, { ...brass, bias: 0.1 }),
  );
  const planets = piece((b) => {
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
        b.ring(at, 0.012, { rx: QUARTER }, { segments: 48, rings: 5 });
        b.ball(size, { x, z }, { tint });
        if (ringed) b.ring(size * 1.8, 0.03, { x, z, rx: 1.2 }, { segments: 24, rings: 5 });
      }
    });
  });
  group.add(gimbal);
  const probe = craftOn(group, (b) => {
    craft(b);
    b.cylinder(1.05, 1.05, 0.1, { y: crownOf(r) - 0.02 }, { ...brass, segments: 28, hatch: "flat" });
  });
  const open = (k: number) => {
    rings.forEach(({ ring, rx, ry }, i) => {
      const left = 1 - smoothstep(k, 0.08 + i * 0.07, 0.62 + i * 0.1);
      ring.rotation.set(rx * left, ry * left, 0);
      ring.visible = i === 0 || left > 0.001; // in one plane there is only one ring to see
    });
    const flat = 1 - smoothstep(k, 0.1, 0.7), near = 1 - smoothstep(k, 0.3, 0.8), up = smoothstep(k, 0, 0.3);
    zodiac.rotation.set(1.2 * flat, 0.3 * flat, 0, "YXZ");
    zodiac.scale.z = Math.max(0.02, flat);
    zodiac.visible = flat > 0.02;
    planets.scale.setScalar(Math.max(0.001, near));
    planets.rotation.y = (1 - near) * 5;
    planets.visible = near > 0.01;
    probe.position.y = up * 5;
    probe.scale.setScalar(1 - up * 0.7);
    probe.visible = up < 0.98;
  };
  open(0);
  return { group, open, turn: (angle) => void (gimbal.rotation.y = angle) };
}

/* ------------------------------------------------------- the printed sheets */

const wrapped = (sheet: THREE.CanvasTexture) => {
  sheet.wrapS = THREE.RepeatWrapping;
  return sheet;
};

const PAPER = "rgb(240,214,164)", SEA = "rgb(214,220,204)", SHORE = "rgba(86,136,136,.55)";

/** The Earth with every published route. On `canvas` the sea is left bare, for whoever paints it on a sail. */
export function earthSheet(routes: readonly RouteStop[][], { ink, route }: Pens, canvas = false): THREE.CanvasTexture {
  return drawnSheet(MAP_W, MAP_H, (x) => {
    x.fillStyle = SEA;
    if (!canvas) x.fillRect(0, 0, MAP_W, MAP_H);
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
    const passes: [string, number][] = canvas ? [[ink(1), 7]] : [[SHORE, 26], [ink(1), 7]];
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
function moonSheet(ink: Ink): THREE.CanvasTexture {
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

/** The sky, printed inside. Drawn, not surveyed. */
export function skySheet(paper: string): THREE.CanvasTexture {
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return drawnSheet(MAP_W, MAP_H, (x) => {
    const dot = (u: number, v: number, r: number) => {
      x.beginPath();
      x.arc(u, v, r, 0, TAU);
      x.fill();
    };
    x.fillStyle = x.strokeStyle = paper;
    for (let i = 0; i < 620; i++) {
      const u = random() * MAP_W, v = (Math.acos(1 - 2 * random()) / Math.PI) * MAP_H, r = 1.6 + random() ** 7 * 7;
      if (r <= 4.4) {
        dot(u, v, r);
        continue;
      }
      x.beginPath();
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * TAU, reach = k % 2 ? r * 0.55 : r * 2;
        x.lineTo(u + Math.cos(a) * reach, v + Math.sin(a) * reach);
      }
      x.fill();
    }
    x.lineWidth = 1.6;
    for (let i = 0; i < 34; i++) {
      const stars: [number, number][] = [[random() * 1900 + 70, 150 + random() * 720]];
      const more = 3 + Math.floor(random() * 4);
      for (let k = 0; k < more; k++) {
        const [u, v] = stars[k];
        stars.push([u + (random() - 0.4) * 120, v + (random() - 0.5) * 100]);
      }
      x.globalAlpha = 0.55;
      stars.slice(1).forEach((star, k) => line(x, stars[k], star));
      x.globalAlpha = 1;
      for (const [u, v] of stars) dot(u, v, 4.2);
    }
  });
}
