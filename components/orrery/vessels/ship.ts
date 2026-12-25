/* The ship in section, afloat inside the Earth.
 *
 * After the section plates of the 1700s: a hull sawn open along her length, stern to the
 * left, and everything aboard behind the cut. She is the crew's own ship and nobody's in
 * particular: the voyage a story is about had its own. A delivery goes down to the hold,
 * where only open archives are stowed, and climbs deck by deck to the great cabin. */
import * as THREE from "three";
import type { RouteStop } from "@/lib/orreryAtlas";
import { Batch, nextId, TINT, type Cut, type Point, type Profile } from "../carpentry";
import { earthSheet, type Pens } from "../globes";
import { AIR, type Interior } from "../press";
import { barrel, chair, chest, globe, handPress, hangingLamp, ladder, paper, rolls, shelf, table } from "./fittings";
import { decks, type Vessel } from "./vessel";

const ROOM = { hold: 0, gate: 1, review: 2, chart: 3, berth: 4, press: 5, cabin: 6, desks: 7 };
/** Height of each deck above the keel. */
const Y = { hold: 0.3, lower: 2.9, upper: 5.5, deck: 8.1, poop: 10.5 };
/** The ladder through the decks, and the opening it goes through. */
const LADDER = { x: 0.17, z: -1.25 };
const WELL = [-0.6, 0.95] as const;
const PLANK = 0.42;
const QUARTER = Math.PI / 2;
const BOTH = [-1, 1] as const;
const BRASS = { tint: TINT.brass };
const SAWN = { tint: TINT.timber, bias: 0.12 };
const { lerp } = THREE.MathUtils;

/** A fair curve through the stations, as a shipwright's batten would lie. */
function batten(stations: Profile) {
  return (y: number) => {
    let i = 0;
    while (i < stations.length - 2 && y > stations[i + 1][0]) i++;
    const a = stations[i], b = stations[i + 1], before = stations[i - 1] ?? a, after = stations[i + 2] ?? b;
    const h = b[0] - a[0], t = THREE.MathUtils.clamp((y - a[0]) / h, -0.2, 1.2), t2 = t * t, t3 = t2 * t;
    const from = ((b[1] - before[1]) / (b[0] - before[0] || 1)) * h, to = ((after[1] - a[1]) / (after[0] - a[0] || 1)) * h;
    return (2 * t3 - 3 * t2 + 1) * a[1] + (t3 - 2 * t2 + t) * from + (-2 * t3 + 3 * t2) * b[1] + (t3 - t2) * to;
  };
}
const stern = batten([[-0.2, -12.6], [0.3, -13], [1.6, -13.6], [2.9, -14.1], [5.5, -15], [8.1, -16], [10.5, -17.1], [11.6, -17.7]]);
const stem = batten([[-0.2, 8.4], [0.3, 10.3], [1.2, 12], [2.9, 13.7], [5.5, 15.1], [8.1, 15.9], [9.6, 16.5], [11, 17.2]]);
const beam = batten([[-0.2, 1.9], [0.3, 2.55], [1.4, 3.1], [2.9, 3.4], [5.5, 3.5], [8.1, 3.3], [11, 2.9]]);

/** Half her breadth at a point of the section. */
function half(x: number, y: number) {
  const aft = Math.max(0, x - stern(y)), fore = Math.max(0, stem(y) - x);
  return beam(y) * Math.min(1, Math.sqrt(aft / 5 + 0.42)) * Math.min(1, Math.sqrt(fore / 7.5 + 0.015));
}

/** Which lamp lights a point of the section. */
function roomAt(x: number, y: number) {
  if (y < 2.75) return ROOM.hold;
  if (y < 5.35) return x < -6.7 ? ROOM.review : x < 1.05 ? ROOM.gate : ROOM.berth;
  if (y < 7.95) return x < -8.1 ? ROOM.chart : x < 1.05 ? ROOM.press : ROOM.desks;
  return y < 10.4 && x < -9.2 ? ROOM.cabin : AIR;
}

/** One side of the hull, strake by strake: -1 the far one, 1 the near one that the saw takes away. */
function planking(b: Batch, side: -1 | 1) {
  for (let y = 0.3, strake = 0; y < 11.3; y += PLANK, strake++) {
    const above = y + PLANK;
    const wale = side > 0 && [11, 12, 18, 20].includes(strake), out = wale ? 0.12 : 0;
    let id: number | null = null;
    for (let x = -17.4; x < 16.6; x += 0.6) {
      if (y + 0.1 > (x < -9.2 ? 11.4 : x > 12 ? 9.3 : 9)) continue;
      const a = Math.max(x, stern(y)), c = Math.min(x + 0.6, stem(y));
      const d = Math.max(x, stern(above)), e = Math.min(x + 0.6, stem(above));
      if (c - a < 0.02 && e - d < 0.02) continue;
      const step = Math.round((x + strake * 1.7) / 0.6);
      if (id === null || step % 9 === 0) id = nextId(); // where one plank ends and the next is nailed on
      const z = (x: number, y: number) => side * (half(x, y) + out);
      const corners: Point[] = [[a, y, z(a, y)], [c, y, z(c, y)], [e, above, z(e, above)], [d, above, z(d, above)]];
      const strokes: Profile = [[y, a], [y, c], [above, e], [above, d]];
      const room = side > 0 ? AIR : roomAt((a + c) / 2, (y + above) / 2);
      const cut: Cut = { id, room, bias: room === AIR ? -0.12 : 0 };
      if (side > 0) {
        const port = (strake === 15 || strake === 16) && x > -8 && x < 11 && Math.round((x + 8) / 0.6) % 5 === 0;
        cut.bias = port ? -1 : wale ? -0.28 : y < 3 ? -0.12 : -0.02;
        cut.tint = !wale && y >= 3 && y < 9 ? TINT.ochre : TINT.none;
        if (port) cut.id = 0.21;
      }
      b.plank(corners, strokes, cut);
    }
  }
  for (let y = -0.1; y < 11.2; y += PLANK) {
    const at = (y: number) => ({ x: stern(y) + 0.03, y, z: side * half(stern(y) + 0.03, y) }), low = at(y), high = at(y + PLANK);
    const room = side > 0 ? AIR : roomAt(low.x + 0.5, y + 0.2);
    b.plank(
      [[low.x, low.y, low.z], [low.x, low.y, 0], [high.x, high.y, 0], [high.x, high.y, high.z]],
      [[low.y, low.z], [low.y, 0], [high.y, 0], [high.y, high.z]],
      { room, bias: room === AIR ? -0.15 : 0 },
    );
  }
}

/** The boards of a deck on one side of the cut. The number of each decides where a line is drawn between two. */
function boards(b: Batch, side: -1 | 1, y: number, from: number, to: number, room: (x: number) => number, open = false) {
  for (let x = from; x < to - 0.01; x += 0.5) {
    const end = Math.min(x + 0.5, to), middle = (x + end) / 2, near = half(x, y), far = half(end, y);
    const well = open && middle > WELL[0] && middle < WELL[1];
    for (let row = 0; row * PLANK < Math.max(near, far); row++) {
      const a = row * PLANK, c = a + PLANK;
      if (well && a < 1.6) continue;
      const id = ((row * 7 + Math.floor((x - from + row * 1.3) / 3.6)) * 0.381966 + y * 0.11) % 1;
      const z = (d: number, edge: number) => side * Math.min(d, edge);
      b.plank(
        [[x, y, z(a, near)], [end, y, z(a, far)], [end, y, z(c, far)], [x, y, z(c, near)]],
        [[a, x], [a, end], [c, end], [c, x]],
        { id, room: room(middle) },
      );
    }
  }
}

function deck(b: Batch, y: number, from: number, to: number, open = false) {
  const THICK = 0.24, inWell = (x: number, more = 0) => open && x > WELL[0] - more && x < WELL[1] + more;
  boards(b, -1, y, from, to, (x) => roomAt(x, y + 0.5), open);
  for (let x = from; x < to - 0.01; x += 0.5) {
    const end = Math.min(x + 0.5, to), middle = (x + end) / 2;
    if (inWell(middle)) continue;
    b.box(end - x, THICK, 0.1, { x: middle, y: y - THICK / 2 }, { ...SAWN, id: 0.77 + y * 0.01, room: AIR });
    if (y > 0.5) {
      const deep = half(middle, y);
      b.box(end - x, 0.02, deep, { x: middle, y: y - THICK, z: -deep / 2 }, { id: 0.33, room: roomAt(middle, y - 0.5), bias: -0.05 });
    }
  }
  if (y < 0.5) return;
  for (let x = from + 0.7; x < to - 0.3; x += 1.45) {
    if (inWell(x, 0.15)) continue;
    const deep = half(x, y); // the beams that carry it
    b.box(0.24, 0.22, Math.max(0.2, deep - 0.12), { x, y: y - THICK - 0.11, z: -deep / 2 + 0.03 }, { room: roomAt(x, y - 0.5), bias: 0.02 });
  }
}

/** Open towards the reader, so that a body can pass. */
function bulkhead(b: Batch, x: number, y: number, top: number) {
  const height = top - y, middle = (y + top) / 2, deep = Math.max(0.5, half(x, middle) - 1.35);
  for (const s of BOTH) b.box(0.05, height, deep, { x: x + s * 0.035, y: middle, z: -1.35 - deep / 2 }, { room: roomAt(x + s * 0.3, middle) });
  b.box(0.14, height, 0.14, { x, y: middle, z: -1.35 }, { room: roomAt(x + 0.3, y + 0.3), hatch: "long" });
}

/** Keel, stem and stern, and the edge the saw left. */
function backbone(b: Batch) {
  const side = (line: (y: number) => number, from: number, to: number, out: number) =>
    Array.from({ length: 23 }, (_, i): [number, number] => {
      const y = lerp(from, to, i / 22);
      return [line(y) + out, y];
    });
  const outline: [number, number][] = [
    ...side(stern, 11.6, 0.5, -0.36), [-13.1, -0.2], [-12.7, -0.72], [8.2, -0.72], [10.4, -0.25], ...side(stem, 0.9, 9.6, 0.36),
    ...side(stem, 9.6, 0.06, 0), ...side(stern, 0.06, 11.6, 0),
  ];
  b.board(outline, 0.2, { z: -0.1 }, { ...SAWN, id: 0.815 });
  b.box(21.6, 0.34, 0.5, { x: -2.1, y: -0.9, z: -0.05 }, { tint: TINT.timber });
  const rudder: Profile = [
    [-13.15, -1.05], [-13.6, 1], [-14.5, 2.9], [-15.35, 5.4], [-16.2, 5.4], [-15.6, 2.9], [-15, 1], [-14.9, -1.05],
  ];
  b.board(rudder, 0.16, { z: -0.12 }, { bias: -0.12 });
  const inner = side(stem, 0.9, 9.6, 0.37);
  const knee = inner.map(([x, y]): [number, number] => {
    const t = (y - 0.9) / 8.7;
    return [x + 0.12 + 1.55 * t ** 3 + 0.25 * Math.sin(t * Math.PI), y + 0.5 * t * t];
  });
  b.board([[10.45, -0.25], ...inner, ...knee.reverse(), [10.9, -0.4]], 0.16, { z: -0.14 }, { bias: -0.1 });
  b.at({ x: 18.75, y: 10.55, z: -0.05 }, () => { // a compass rose at the prow
    b.cylinder(0.36, 0.36, 0.12, { rx: QUARTER }, { ...BRASS, segments: 24, hatch: "flat" });
    for (let i = 0; i < 16; i++) {
      b.at({ rz: (i * Math.PI) / 8 }, () => b.board([[0.42, -0.085], [i % 2 ? 0.66 : 0.88, 0], [0.42, 0.085]], 0.06, { z: -0.03 }, BRASS));
    }
  });
}

function rigging(b: Batch) {
  const mast = (x: number, top: number, r: number) => {
    const z = -1.7, foot = x < -9.2 ? Y.poop : Y.deck, joint = top * 0.62;
    for (const [from, to] of [[0.3, 2.66], [2.9, 5.26], [5.5, 7.86]]) b.rod([x, from, z], [x, to, z], r, { room: roomAt(x, from + 1), bias: 0.05 });
    if (x < -9.2) b.rod([x, Y.deck, z], [x, Y.poop, z], r, { room: ROOM.cabin });
    b.rod([x, foot, z], [x, joint, z], r, { tip: r * 0.85 });
    b.box(1.5, 0.12, 1.1, { x, y: joint, z });
    b.rod([x, joint - 0.4, z + 0.05], [x, top, z + 0.05], r * 0.7, { tip: r * 0.3 });
    b.ball(r * 0.7, { x, y: top, z: z + 0.05 });
  };
  mast(3, 25.4, 0.26);
  mast(11.2, 21.2, 0.21);
  mast(-11.2, 20, 0.19);
  b.rod([13.6, 8.9, -1.6], [23.6, 14.1, -1.2], 0.2, { tip: 0.08 });

  const yard = (x: number, y: number, w: number, z: number) => {
    for (const s of BOTH) b.rod([x, y + 0.06, z], [x + (s * w) / 2, y, z], 0.13, { tip: 0.05 });
  };
  yard(3, 19.4, 13.6, -1.25);
  yard(3, 12.15, 12.6, -1.25);
  yard(3, 23.6, 7.4, -1.25);
  yard(11.2, 17, 7.4, -3);
  yard(11.2, 11.9, 6.8, -3);
  b.rod([-11.2, 17.8, -1.6], [-16.4, 19.6, -1.6], 0.07);
  b.rod([-11.2, 12.2, -1.6], [-17.8, 12.6, -1.6], 0.08);

  const rope = (from: Point, to: Point, r = 0.022) => b.rod(from, to, r, { segments: 4, bias: -0.5 });
  rope([3, 25, -1.7], [11.2, 17, -1.7]);
  rope([11.2, 21, -1.7], [23.2, 13.5, -0.7]);
  rope([11.2, 15.6, -1.7], [19.6, 11.6, -0.7]);
  rope([3, 24.8, -1.7], [-11.2, 16, -1.7]);
  rope([-11.2, 19.6, -1.6], [-17.2, 11.5, -1.5]);
  for (const [x, top, spread] of [[3, 15.6, 2.1], [11.2, 13, 1.6], [-11.2, 12.8, 1]]) { // shrouds and ratlines
    const foot = x < -9 ? 11.3 : 9.6, side = 0.05 - half(x, 9);
    for (let i = -3; i <= 3; i++) rope([x + (i / 3) * spread, foot, side], [x + i * 0.07, top, -1.9]);
    for (let k = 1; k < 9; k++) {
      const t = k / 9.6, w = lerp(spread, 0.2, t), y = lerp(foot, top, t), z = lerp(side, -1.9, t);
      rope([x - w, y, z], [x + w, y, z], 0.015);
    }
  }
}

function upperWorks(b: Batch) {
  const rail = (y: number, from: number, to: number, step: number) => {
    const at = (x: number): Point => [x, y + 0.78, 0.1 - half(x, y)], middle = (from + to) / 2;
    for (let x = from; x <= to; x += step) b.cylinder(0.05, 0.035, 0.75, { x, y: y + 0.37, z: 0.1 - half(x, y) }, { segments: 6 });
    b.rod(at(from), at(middle), 0.055);
    b.rod(at(middle), at(to), 0.055);
  };
  rail(9, -8.6, 11.6, 0.8);
  rail(11.3, -16.8, -9.4, 0.7);
  for (let z = -0.3; z > -2.8; z -= 0.55) b.cylinder(0.05, 0.035, 0.75, { x: -9.25, y: Y.poop + 0.37, z }, { segments: 6 });
  b.rod([-9.25, Y.poop + 0.78, 0], [-9.25, Y.poop + 0.78, -2.9], 0.055);
  for (let i = 0; i < 9; i++) b.box(0.32, 0.06, 0.8, { x: -7.1 - i * 0.235, y: Y.deck + 0.25 + i * 0.26, z: -2 });
  b.rod([-6.9, Y.deck, -1.6], [-9.1, Y.poop, -1.6], 0.05);

  b.at({ x: 6.6, y: Y.deck, z: -1.6 }, () => { // the capstan
    b.lathe([[0, 0], [0.5, 0], [0.42, 0.15], [0.3, 0.3], [0.34, 0.75], [0.5, 0.85], [0.5, 1], [0, 1]]);
    for (let i = 0; i < 6; i++) b.at({ ry: (i * Math.PI) / 3, y: 0.9 }, () => b.rod([0.3, 0, 0], [1.05, 0, 0], 0.035, { segments: 6 }));
  });
  b.at({ x: -15.3, y: Y.poop, z: -1.5 }, () => { // the helm
    b.cylinder(0.12, 0.09, 1, { y: 0.5 });
    b.at({ y: 1.05, z: 0.15 }, () => {
      b.ring(0.52, 0.045, {}, { segments: 30 });
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        b.rod([0, 0, 0], [Math.cos(a) * 0.7, Math.sin(a) * 0.7, 0], 0.025, { segments: 5 });
      }
      b.ball(0.09, {}, BRASS);
    });
  });
  b.at({ x: 13.3, y: Y.deck, z: -1 }, () => { // the bell
    for (const s of BOTH) b.box(0.12, 1.7, 0.12, { x: s * 0.5, y: 0.85 }, { hatch: "long" });
    b.board([[-0.8, 0], [0.8, 0], [0, 0.5]], 0.3, { y: 1.7, z: -0.15 });
    b.lathe([[0, -0.02], [0.06, 0], [0.12, -0.12], [0.17, -0.36], [0.24, -0.46], [0.22, -0.46], [0, -0.1]], { y: 1.68, s: 1.7 }, BRASS);
  });
  b.at({ x: -17.1, y: 13.3, z: -1.5 }, () => { // the stern lantern
    b.rod([0.5, -1.7, 0], [0, -0.1, 0], 0.05);
    b.cylinder(0.2, 0.16, 0.1, {}, { ...BRASS, segments: 6 });
    b.cylinder(0.15, 0.19, 0.4, { y: 0.25 }, { bias: 0.5, segments: 6 });
    b.cylinder(0.24, 0.04, 0.2, { y: 0.55 }, { ...BRASS, segments: 6 });
  });
  barrel(b, 8.6, Y.deck, -2.4, 0.85);
  barrel(b, 9.2, Y.deck, -2.2, 0.85);
  for (let i = 0; i < 3; i++) b.ring(0.3 - i * 0.02, 0.06, { x: -4.5, y: Y.deck + 0.07 + i * 0.11, z: -2, rx: QUARTER }, { segments: 20 });
  b.at({ x: 3, y: Y.deck + 1.35, z: -1.36 }, () => { // the board, on the open deck: slips, one for every missing place
    b.box(1.75, 1.35, 0.08, {}, { bias: -0.08 });
    b.box(1.9, 0.1, 0.16, { y: 0.71 });
    for (let i = 0; i < 20; i++) {
      if ((i * 7) % 9 === 4) continue; // taken
      b.at({ x: -0.66 + (i % 5) * 0.33, y: 0.48 - Math.floor(i / 5) * 0.28, z: 0.06, rz: Math.sin(i * 7.3) * 0.07 }, () => {
        b.box(0.22, 0.2, 0.012, {}, { tint: TINT.paper, bias: 0.2 });
        for (let k = 0; k < 3; k++) b.box(0.15, 0.012, 0.006, { y: 0.05 - k * 0.045, z: 0.008 }, { bias: -1 });
      });
    }
  });
}

/** Who works where, and with what. `lamp` hangs one and tells the room about it. */
function rooms(b: Batch, lamp: (x: number, y: number, z: number, light?: number) => void) {
  const room = (which: number, y: number, furnish: () => void) => {
    b.room = which;
    b.at({ y }, furnish);
  };
  room(ROOM.hold, Y.hold, () => {
    for (const [x, z, w, seed] of [[-6.9, -2.05, 1.9, 11], [-4.8, -2.2, 1.9, 29], [3.4, -2.2, 1.7, 47], [5.3, -2.05, 1.7, 71]]) shelf(b, x, z, w, 1.95, seed);
    chest(b, -3, -1.35, 1.35, true);
    chest(b, 2.3, -1.25, 1.2);
    chest(b, 6.9, -1, 1.15);
    for (const [x, y, z, s] of [[-9.1, 0, -0.85, 1], [-8.45, 0, -1.1, 1], [-8.8, 0.84, -1, 0.92], [-9.9, 0, -0.7, 0.9]]) barrel(b, x, y, z, s);
    barrel(b, 8.2, 0.3, -0.55, 0.85, QUARTER);
    for (let i = 0; i < 7; i++) {
      const roll = { x: -3.45 + i * 0.15, y: 0.72, z: -1.35 + (i % 2) * 0.12, rz: (i - 3) * 0.1, rx: -0.2 };
      b.cylinder(0.055, 0.055, 0.8 + (i % 3) * 0.1, roll, { bias: 0.25 });
    }
  });
  lamp(-1.6, 2.05, -1.5);
  room(ROOM.gate, Y.lower, () => {
    b.box(1.9, 0.95, 0.6, { x: -3.5, y: 0.475, z: -1.45 });
    b.box(2.05, 0.07, 0.72, { x: -3.5, y: 0.98, z: -1.45 });
    for (let i = 0; i < 4; i++) b.box(0.38, 0.6, 0.03, { x: -4.2 + i * 0.47, y: 0.5, z: -1.14 }, { bias: -0.08 });
    shelf(b, -5.6, -2.5, 1.3, 1.9, 5);
    barrel(b, -1.45, 0, -2.2, 0.9);
    b.box(0.9, 1.15, 0.04, { x: -1.9, y: 1.35, z: -2.85 }, { bias: 0.25 }); // the contract, posted
    for (let i = 0; i < 6; i++) b.box(0.62, 0.02, 0.02, { x: -1.9, y: 1 + i * 0.14, z: -2.82 }, { bias: -0.8 });
  });
  lamp(-4.55, Y.lower + 1.8, -1.4, -3.2);
  room(ROOM.review, Y.lower, () => {
    table(b, -10.4, -1.55, 1.9, 0.85);
    shelf(b, -12, -1.9, 1.35, 1.9, 91);
    shelf(b, -8.2, -2.6, 1.3, 1.9, 17);
    b.box(0.5, 0.1, 0.36, { x: -10.95, y: 0.88, z: -1.6, ry: 0.3 }, { bias: 0.3 });
    b.box(0.44, 0.09, 0.32, { x: -10.95, y: 0.975, z: -1.6, ry: 0.1 });
  });
  lamp(-9.05, Y.lower + 1.82, -1.4, -10);
  room(ROOM.berth, Y.lower, () => {
    for (const [x, y, z] of [[8.4, 1.35, -1.5], [10.9, 1.3, -1.1]]) hammock(b, x, y, z);
    chest(b, 4.7, -1.5, 1.2);
    chest(b, 6.4, -2.1, 1);
    barrel(b, 2.4, 0, -2, 0.95);
  });
  lamp(5.6, Y.lower + 1.8, -1.6);
  room(ROOM.chart, Y.upper, () => {
    table(b, -11.6, -1.6, 2.5, 1.15, 0.84);
    paper(b, -11.6, 0.885, -1.6, 2.2, 0.95);
    globe(b, -13.9, -1.35);
    rolls(b, -9.2, -2.6);
  });
  lamp(-11.5, Y.upper + 1.8, -1.5);
  room(ROOM.press, Y.upper, () => {
    handPress(b, -5.2, -1.6);
    table(b, -2.2, -1.9, 1.5, 0.8, 0.82);
    b.box(0.7, 0.5, 0.08, { x: -2.3, y: 1.12, z: -2, rx: -0.5 }, { scale: 1.5 });
    barrel(b, -7.3, 0, -2.4, 0.9);
    b.box(3.3, 0.34, 0.05, { x: -2.6, y: 1.98, z: -2.7 }, { bias: 0.1 }); // eight questions, each with its seal
    for (let i = 0; i < 8; i++) {
      b.box(0.3, 0.4, 0.02, { x: -4 + i * 0.4, y: 1.86, z: -2.62 }, { tint: TINT.paper, bias: 0.3 });
      b.cylinder(0.12, 0.12, 0.05, { x: -4 + i * 0.4, y: 1.84, z: -2.57, rx: QUARTER }, { tint: TINT.wax, bias: 0.3, hatch: "flat", segments: 12 });
    }
  });
  lamp(-6.85, Y.upper + 1.75, -1.2, -4);
  room(ROOM.desks, Y.upper, () => {
    for (let i = 0; i < 4; i++) {
      b.at({ x: 3.9 + i * 2.35, z: i === 3 ? -1.35 : -1.7 }, () => {
        b.box(1, 0.06, 0.62, { x: 0.55, y: 0.98, rx: 0.28 });
        b.box(0.86, 0.92, 0.08, { x: 0.55, y: 0.46, z: -0.2 });
        b.box(0.5, 0.06, 0.4, { x: -0.28, y: 0.5 });
        for (const s of BOTH) b.cylinder(0.035, 0.035, 0.5, { x: -0.28 + s * 0.18, y: 0.25 }, { segments: 6 });
      });
    }
    shelf(b, 6, -3.05, 2.2, 1.95, 131);
    shelf(b, 8.4, -2.9, 2, 1.95, 151);
  });
  lamp(7.2, Y.upper + 1.8, -1.4);
  room(ROOM.cabin, Y.deck, () => {
    table(b, -12.7, -1.6, 1.9, 0.95);
    paper(b, -12.7, 0.845, -1.55, 1.5, 0.7);
    chair(b, -13.95, -1.5);
    shelf(b, -10.3, -2.4, 1.3, 1.8, 211);
    for (let i = 0; i < 3; i++) { // the stern windows
      b.at({ x: stern(9.2) + 0.2, y: 1.15, z: -0.55 - i * 0.85, ry: QUARTER }, () => {
        b.box(0.66, 1.25, 0.04, {}, { bias: 0.9 });
        for (const x of [-0.33, 0, 0.33]) b.box(0.03, 1.25, 0.07, { x });
        for (const y of [-0.6, -0.2, 0.2, 0.6]) b.box(0.66, 0.03, 0.07, { y });
      });
    }
  });
  lamp(-12.2, Y.deck + 1.72, -1.4);
}

function hammock(b: Batch, x: number, y: number, z: number) {
  const PARTS = 12, sag = (t: number) => y - 0.5 + (t * 2 - 1) ** 2 * 0.5, slack = (t: number) => 0.12 * (1 - Math.abs(t * 2 - 1));
  for (let i = 0; i < PARTS; i++) {
    const a = i / PARTS, c = (i + 1) / PARTS, at = (t: number) => x - 1.05 + t * 2.1;
    b.plank(
      [[at(a), sag(a), z + 0.34], [at(c), sag(c), z + 0.34], [at(c), sag(c) - slack(c), z - 0.3], [at(a), sag(a) - slack(a), z - 0.3]],
      [[0, at(a)], [0, at(c)], [0.6, at(c)], [0.6, at(a)]],
      { id: 0.41 + x * 0.01 },
    );
  }
  for (const s of BOTH) b.rod([x + s * 1.05, y, z], [x + s * 1.3, 2.3, z], 0.02, { segments: 4 });
}

function sails(group: THREE.Group, interior: Interior, routes: readonly RouteStop[][], pens: Pens) {
  const canvas = interior.engraving();
  const sail = (w: number, h: number, x: number, y: number, z: number, bias: number, material: THREE.Material = canvas) => {
    const g = new THREE.PlaneGeometry(w, h, 28, 16), { position, uv } = g.attributes, b = new Batch();
    for (let i = 0; i < position.count; i++) position.setZ(i, Math.sin(uv.getX(i) * Math.PI) * Math.sin(uv.getY(i) * 2.2 + 0.35) * 1.2);
    g.computeVertexNormals();
    b.room = AIR;
    b.add(g, { x, y, z }, { bias });
    group.add(b.mesh(material));
  };
  sail(12.6, 7, 3, 15.75, -1, 0.12, interior.engraving({ map: earthSheet(routes, pens, true) })); // the mainsail is the atlas
  sail(6.6, 5, 11.2, 14.4, -3, -0.02);
  sail(6.6, 3.7, 3, 21.6, -1.6, 0.05);
  const b = new Batch(), pennant = new THREE.PlaneGeometry(3.4, 0.7, 24, 1), { position } = pennant.attributes;
  b.room = AIR;
  b.plank([[-11.35, 12.4, -1.6], [-17.4, 12.8, -1.6], [-16.2, 19.3, -1.6], [-11.35, 17.6, -1.6]], [[0, 0], [6, 0], [6, 6], [0, 6]], { bias: -0.02 });
  b.board([[22.6, 13], [12.4, 19.2], [15.6, 11.9]], 0.01, { z: -0.9 });
  for (let i = 0; i < position.count; i++) {
    const t = (position.getX(i) + 1.7) / 3.4;
    position.setY(i, position.getY(i) * (1 - t * 0.8) + Math.sin(t * 7) * 0.12 * t);
  }
  b.add(pennant, { x: 4.75, y: 25, z: -1.6 }, { tint: TINT.bordeaux, bias: 0.1 }); // the guest's colours, at the main
  group.add(b.mesh(canvas));
}

/** The sea, in cut-out strips, like a stage machine's. */
function sea(group: THREE.Group, interior: Interior) {
  const water = interior.engraving(), PARTS = 220, FROM = -46, TO = 50, DEPTHS = [0, 0.35, 0.9, 2, 4];
  const strips = [
    { z: -12, y: 4.6, size: 1, pace: 0.5, deep: 6.5 },
    { z: -8.4, y: 3.6, size: 1.25, pace: 0.62, deep: 6.5 },
    { z: -5, y: 2.5, size: 1.5, pace: 0.8, deep: 6.5 },
    { z: 1.8, y: -0.55, size: 1.9, pace: 1, deep: 9 },
    { z: 4.6, y: -1.9, size: 2.2, pace: 1.25, deep: 30 },
    { z: 8.4, y: -3.6, size: 2.4, pace: 1.4, deep: 30 },
  ].map(({ z, y, size, pace, deep }, i) => {
    const b = new Batch(), floors = [...DEPTHS, deep];
    const crest = (x: number) => {
      const wave = Math.abs(Math.sin(((x * 0.62) / (size * 0.8) + i * 1.7) / 2));
      return size * 0.3 * (wave ** 0.55 - 0.5) + 0.06 * Math.sin(x * 0.37 + i);
    };
    b.room = AIR;
    for (let k = 0; k < PARTS; k++) {
      const a = lerp(FROM, TO, k / PARTS), c = lerp(FROM, TO, (k + 1) / PARTS);
      for (let s = 0; s < DEPTHS.length; s++) {
        const top = floors[s], foot = floors[s + 1], at = (x: number, d: number): Point => [x, crest(x) / (1 + d * 0.8) - d, 0];
        b.plank(
          [at(a, foot), at(c, foot), at(c, top), at(a, top)],
          [[-foot * 0.8, a], [-foot * 0.8, c], [-top * 0.8, c], [-top * 0.8, a]],
          { id: 0.05 + i * 0.17, tint: TINT.sea, bias: 0.12 - Math.min(0.34, top * 0.07) - (i > 2 ? 0.04 : 0) },
        );
      }
    }
    const strip = b.mesh(water);
    strip.position.set(0, y, z);
    group.add(strip);
    return { strip, y, pace };
  });
  return (clock: number) => {
    for (const { strip, y, pace } of strips) {
      strip.position.x = Math.sin(clock * 0.22 * pace) * 0.9;
      strip.position.y = y + Math.sin(clock * 0.5 * pace + y) * 0.07;
    }
  };
}

export function ship(interior: Interior, routes: readonly RouteStop[][], pens: Pens): Vessel {
  const group = new THREE.Group(), b = new Batch(), flame = new Batch(), lamps = interior.uniforms.uRooms.value;
  b.room = AIR;
  planking(b, -1);
  for (let x = -13; x < 13; x += 1.9) { // her ribs, seen from inside
    for (let y = 0.5; y < 7.9; y += 0.55) {
      if (x < stern(y) + 0.4 || x > stem(y) - 0.4) continue;
      const at = (y: number): Point => [x, y, 0.1 - half(x, y)];
      b.rod(at(y), at(y + 0.55), 0.1, { segments: 5, room: roomAt(x, y), id: (x * 0.137 + 9) % 1 });
    }
  }
  deck(b, Y.hold, stern(Y.hold), stem(Y.hold));
  for (const y of [Y.lower, Y.upper, Y.deck]) deck(b, y, stern(y), stem(y), true);
  deck(b, Y.poop, stern(Y.poop), -9.2);
  const under = (y: number) => y - 0.24;
  bulkhead(b, -6.7, Y.lower, under(Y.upper));
  bulkhead(b, 1.05, Y.lower, under(Y.upper));
  bulkhead(b, -8.1, Y.upper, under(Y.deck));
  bulkhead(b, 1.05, Y.upper, under(Y.deck));
  bulkhead(b, -9.2, Y.deck, under(Y.poop));
  backbone(b);
  rigging(b);
  upperWorks(b);
  for (const [from, to] of [[Y.hold, Y.lower], [Y.lower, Y.upper], [Y.upper, Y.deck]]) {
    b.room = roomAt(LADDER.x, from + 1);
    ladder(b, LADDER.x, LADDER.z, from, to + 0.5);
  }
  rooms(b, (x, y, z, light = x) => {
    flame.room = b.room;
    hangingLamp(b, flame, x, y, z);
    lamps[b.room].set(light, y - 0.1, z + 0.35, 0);
  });
  group.add(b.mesh(interior.engraving()), flame.mesh(interior.engraving({ glow: true })));
  sails(group, interior, routes, pens);
  const roll = sea(group, interior);

  // what the saw takes away, from stern to bow
  const near = new Batch(), sawn = interior.engraving();
  near.room = AIR;
  planking(near, 1);
  boards(near, 1, Y.deck, -9.2, stem(Y.deck), () => AIR);
  boards(near, 1, Y.poop, stern(Y.poop), -9.2, () => AIR);
  const side = near.mesh(sawn);
  group.add(side);

  return {
    group,
    frame: group,
    posts: {
      list: {
        room: AIR, at: { x: 1.75, y: Y.deck, z: -0.95 }, facing: 0.7, pose: "read", visitor: 3.6,
        view: { x: 3.6, y: 9.75, w: 13, h: 5.6, yaw: -0.16, pitch: 0.12 },
      },
      guest: {
        room: ROOM.hold, at: { x: -4.3, y: Y.hold, z: -0.8 }, facing: 2.6, pose: "search", visitor: -2.6,
        view: { x: -2.4, y: 1.75, w: 12, h: 4.4, yaw: 0.08, pitch: 0.1 },
      },
      gate: {
        room: ROOM.gate, at: { x: -3.55, y: Y.lower, z: -0.72 }, facing: 0.5, pose: "weigh", visitor: -1.9,
        view: { x: -2.7, y: 4.2, w: 9.8, h: 4.2, yaw: 0.12, pitch: 0.1 },
      },
      reviewer: {
        room: ROOM.review, at: { x: -9.95, y: Y.lower, z: -0.8 }, facing: -2.15, pose: "peer", visitor: -8.3,
        view: { x: -10, y: 4.25, w: 9.4, h: 4.2, yaw: 0.16, pitch: 0.1 },
      },
      chart: {
        room: ROOM.chart, at: { x: -10.95, y: Y.upper, z: -0.75 }, facing: -2.2, pose: "write", visitor: -9.3,
        view: { x: -11.4, y: 6.85, w: 9.4, h: 4.2, yaw: 0.16, pitch: 0.1 },
      },
      publisher: {
        room: ROOM.press, at: { x: -4.25, y: Y.upper, z: -0.72 }, facing: -1.9, pose: "stamp", visitor: -2.5,
        view: { x: -3.6, y: 6.9, w: 9, h: 4.2, yaw: 0.1, pitch: 0.08 },
      },
      editor: {
        room: ROOM.cabin, at: { x: -13.2, y: Y.deck, z: -0.9 }, facing: 0.62, pose: "write", visitor: -11.4,
        view: { x: -12.6, y: 9.4, w: 9, h: 4.2, yaw: 0.14, pitch: 0.08 },
      },
    },
    floor: decks({ x: LADDER.x, z: LADDER.z + 0.45 }),
    centre: [2.6, 11.4],
    reach: 21.8,
    contained: true,
    whole: { x: 2.4, y: 11.6, w: 45, h: 30, yaw: -0.14, pitch: 0.12 },
    open(k) {
      sawn.uniforms.uSaw.value = lerp(-19, 19, THREE.MathUtils.smoothstep(k, 0, 1));
      side.visible = k < 1;
    },
    live: roll,
  };
}
