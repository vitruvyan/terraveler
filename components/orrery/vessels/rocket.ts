/* The rocket in section, standing inside the Moon.
 *
 * After the cutaway sheets of the Apollo years: a stack of round rooms, the adapter that
 * carried the lander, the ring of instruments, and one cone on top for people. She is not a
 * Saturn V. She is the crew's own ship, and her rooms are theirs. A delivery starts at the
 * foot and climbs one floor at every check. */
import * as THREE from "three";
import { Batch, TINT, type Point, type Profile } from "../carpentry";
import { AIR, type Interior } from "../press";
import { lander } from "../worlds";
import { board, dials, globe, handPress, hangingLamp, ladder, paper, porthole, reels, shelf, table } from "./fittings";
import { decks, type Vessel } from "./vessel";

/** Height of each floor, foot to tip, in the order a delivery climbs them. */
const F = { list: 0, guest: 2.85, gate: 6.35, reviewer: 9.05, chart: 11.85, publisher: 15.95, editor: 18.85 };
type Storey = keyof typeof F;
const STOREYS = Object.keys(F) as Storey[];
const TIP = 22.5;
/** Two bodies and the cones that join them. */
const WIDE = 4.2;
const NARROW = 2.95;
const SHOULDER = 12.2;
const NECK = F.editor + 0.15;
const NOSE = 0.62;
const SKIN = 0.17;
const LADDER = { x: 1.85, z: -1.25 };
const QUARTER = Math.PI / 2;
const BOTH = [-1, 1] as const;
const BRASS = { tint: TINT.brass };
const SAWN = { tint: TINT.iron, bias: 0.12 };
const { lerp, smoothstep, clamp } = THREE.MathUtils;

/** How wide she is at a height. */
function radius(y: number) {
  if (y <= SHOULDER) return WIDE;
  if (y <= F.publisher) return lerp(WIDE, NARROW, (y - SHOULDER) / (F.publisher - SHOULDER));
  return lerp(NARROW, NOSE, clamp((y - NECK) / (TIP - NECK), 0, 1));
}

/** Walls, ribs and floor of one storey, drawn from the middle of her outwards. */
function storey(b: Batch, room: number) {
  const id = STOREYS[room], foot = F[id], top = room + 1 < STOREYS.length ? F[STOREYS[room + 1]] : TIP;
  const wall: [number, number][] = [foot, ...[SHOULDER, NECK].filter((y) => y > foot && y < top), top].map((y) => [radius(y), y]);
  b.room = room;
  for (let i = 0; i < 6; i++) b.shell(wall, QUARTER + (i * Math.PI) / 6, Math.PI / 6, {}, { segments: 5 });
  for (let i = 1; i < 12; i++) {
    const a = QUARTER + (i * Math.PI) / 12, at = ([r, y]: [number, number]): Point => [Math.sin(a) * (r - 0.05), y, Math.cos(a) * (r - 0.05)];
    for (let k = 1; k < wall.length; k++) b.rod(at(wall[k - 1]), at(wall[k]), i % 2 ? 0.035 : 0.06, { segments: 5 });
  }
  for (const k of [0.33, 0.66]) {
    const y = lerp(foot, top, k);
    b.ring(radius(y) - 0.04, 0.045, { y, rx: -QUARTER }, { rings: 5, segments: 26, arc: Math.PI });
  }
  const r = radius(foot), half = (z: number) => Math.sqrt(Math.max(0, r * r - z * z));
  for (let k = 0; k < 7; k++) {
    const near = (-k * r) / 7, far = (-(k + 1) * r) / 7;
    b.plank(
      [[-half(near), foot, near], [half(near), foot, near], [half(far), foot, far], [-half(far), foot, far]],
      [[near, -half(near)], [near, half(near)], [far, half(far)], [far, -half(far)]],
    );
  }
  b.shell([[0, 0], [r, 0]], QUARTER, Math.PI, { y: foot - 0.17 }, { hatch: "flat", segments: 20, room: Math.max(0, room - 1) });
  b.box(r * 2, 0.17, 0.09, { y: foot - 0.085, z: -0.02 }, { ...SAWN, room: AIR });
}

/** What the saw does not go through: engines, fins, the tower on the nose, and the stand she waits on. */
function outside(b: Batch) {
  b.room = AIR;
  const outline: [number, number][] = [[WIDE, -0.2], [WIDE, SHOULDER], [NARROW, F.publisher], [NARROW, NECK], [NOSE, TIP]];
  for (const s of BOTH) {
    const skin = outline.map(([x, y]): [number, number] => [s * (x + SKIN), y]);
    b.board([...skin, ...outline.map(([x, y]): [number, number] => [s * x, y]).reverse()], 0.1, { z: -0.07 }, SAWN);
  }
  b.box(1.5, 0.16, 0.1, { y: TIP + 0.04, z: -0.02 }, SAWN);

  b.cylinder(WIDE + SKIN, WIDE + SKIN, 1.15, { y: -0.78 }, { segments: 48, bias: -0.55 });
  for (const y of [-0.2, -1.34]) b.cylinder(WIDE + 0.24, WIDE + 0.24, 0.12, { y }, { segments: 48 });
  for (const [x, z] of [[-2.55, 1.5], [2.55, 1.5], [0, 0], [-2.55, -1.8], [2.55, -1.8]]) {
    b.at({ x, y: -1.35, z }, () => {
      const bell: Profile = [[0.42, 0], [0.5, -0.4], [0.95, -1.35], [1.22, -2.3], [1.15, -2.3], [0.85, -1.35], [0.3, -0.3]];
      b.lathe(bell, {}, { segments: 28, bias: 0.05 });
      for (const y of [-0.7, -1.15, -1.6, -2.05]) b.ring(0.62 + (-y - 0.4) * 0.36, 0.03, { y, rx: QUARTER }, { segments: 28, bias: -0.3 });
    });
  }
  for (const s of BOTH) {
    b.board([[WIDE + 0.15, 2.2], [WIDE + 1.75, -0.9], [WIDE + 1.75, -1.9], [WIDE + 0.15, -1.35]].map(([x, y]) => [s * x, y]), 0.12, { z: -0.5 }, { bias: -0.1 });
  }

  b.at({ y: TIP }, () => { // the tower that would carry the people off
    for (const s of BOTH) for (const c of BOTH) b.rod([s * 0.5, 0, c * 0.5], [s * 0.2, 1.25, c * 0.2], 0.04, { segments: 5 });
    for (let i = 0; i < 3; i++) {
      const y = 0.08 + i * 0.38, w = 0.47 - i * 0.09;
      for (const s of BOTH) b.rod([-s * w, y, w], [s * w, y + 0.4, w - 0.06], 0.022, { segments: 4 });
    }
    b.lathe([[0, 1.2], [0.36, 1.2], [0.3, 1.5], [0.24, 1.6], [0.24, 2.7], [0.1, 3.2], [0.03, 3.6], [0, 3.6]]);
  });
  b.cylinder(6.6, 6.9, 0.3, { y: -4.1 }, { ...BRASS, segments: 56 });
  b.ring(6.2, 0.1, { y: -3.9, rx: QUARTER }, { ...BRASS, segments: 56 });
  for (const s of BOTH) for (const c of BOTH) b.rod([s * 3.4, -3.95, c * 2.6], [s * 3.1, -1.4, c * 2.4], 0.12, BRASS);
}

/** What each floor is for. `lamp` hangs one and tells the room about it. */
function rooms(b: Batch, lamp: (x: number, y: number, z: number, drop?: number) => void) {
  const room = (id: Storey, furnish: () => void) => {
    b.room = STOREYS.indexOf(id);
    b.at({ y: F[id] }, furnish);
  };
  room("list", () => {
    board(b, -1.2, 1.35, -1.9, 2.4);
    table(b, -2.8, -0.95, 1.2, 0.7);
    paper(b, -2.8, 0.85, -0.95, 0.5, 0.4);
    b.box(0.95, 1.95, 0.12, { x: 3.55, y: 1, z: -1.6, ry: -0.9 }, { bias: -0.15 }); // the hatch a visitor comes in by
    b.ring(0.2, 0.03, { x: 3.4, y: 1.15, z: -1.5, ry: -0.9 }, BRASS);
    b.box(0.8, 0.55, 0.6, { x: 0.55, y: 0.28, z: -2.6 }, { tint: TINT.timber });
    b.box(0.55, 0.55, 0.6, { x: 0.6, y: 0.83, z: -2.5 }, { tint: TINT.timber });
  });
  lamp(-0.1, F.guest - 0.85, -0.9);
  room("guest", () => { // the tank, full of books: what she burns is sources
    for (let i = 0; i < 6; i++) {
      const a = QUARTER + 0.36 + (i * (Math.PI - 0.72)) / 5, r = WIDE - 0.42;
      shelf(b, Math.sin(a) * r, Math.cos(a) * r, 1.72, 2.85, 11 + i * 37, a + Math.PI);
    }
    b.at({ x: -1.75, z: -2.1, rx: -0.2 }, () => ladder(b, 0, 0, 0, 2.8));
    table(b, -0.1, -1.15, 1.3, 0.75);
    for (let i = 0; i < 4; i++) {
      b.box(0.42 - i * 0.03, 0.08, 0.3, { x: -0.45, y: 0.88 + i * 0.08, z: -1.15, ry: i * 0.3 }, { tint: i % 2 ? TINT.bordeaux : TINT.none });
    }
  });
  lamp(0.2, F.gate - 0.85, -1);
  room("gate", () => { // the ring of instruments: it steered the real one, and asked nobody's opinion
    for (let i = 0; i < 9; i++) {
      const a = QUARTER + 0.3 + (i * (Math.PI - 0.6)) / 8, x = Math.sin(a) * (WIDE - 0.3), z = Math.cos(a) * (WIDE - 0.3);
      if (i % 3 === 1) reels(b, x, z, 1.85, a + Math.PI);
      else dials(b, x, z, 1.15, a + Math.PI);
    }
    b.box(1.7, 0.92, 0.55, { x: -0.55, y: 0.46, z: -1.5 });
    b.box(1.85, 0.07, 0.66, { x: -0.55, y: 0.95, z: -1.5 });
  });
  lamp(0.35, F.reviewer - 0.8, -1);
  room("reviewer", () => {
    table(b, -1.1, -1.55, 2, 0.9);
    b.box(0.5, 0.1, 0.36, { x: -1.7, y: 0.9, z: -1.6, ry: 0.3 }, { bias: 0.3 });
    paper(b, -0.8, 0.86, -1.45, 0.6, 0.45, -0.2);
    shelf(b, 0.55, -3.25, 1.5, 1.9, 91);
    shelf(b, -2.9, -2.2, 1.3, 1.9, 17, 0.85);
    porthole(b, -0.9, 1.75, -3.85, 0.5);
    porthole(b, 3.1, 1.6, -2.55, 0.42, -0.9);
  });
  lamp(0.1, F.chart - 0.8, -1);
  room("chart", () => { // where the lander rides
    b.at({ x: -2.15, z: -1.7, s: 0.98, ry: 0.35 }, () => lander(b));
    for (const s of BOTH) b.rod([-2.15 + s * 0.5, 2.2, -1.7], [-2.15 + s * 1.05, 3.4, -1.9], 0.035);
    table(b, 0.35, -1.75, 1.7, 0.95, 0.84);
    paper(b, 0.35, 0.885, -1.75, 1.5, 0.8);
    globe(b, 3.05, -1.5, 0.36);
    for (let i = 0; i < 7; i++) {
      const roll = { x: 2.5 + (i % 4) * 0.16, y: 0.1 + Math.floor(i / 4) * 0.14, z: -2.9, rx: QUARTER };
      b.cylinder(0.07, 0.07, 0.6, roll, { segments: 9, bias: 0.15 });
    }
  });
  lamp(0.2, F.publisher - 1.35, -0.9, 0.9);
  room("publisher", () => {
    handPress(b, -1.05, -1.35);
    table(b, 0.75, -2.1, 0.9, 0.6);
    b.box(0.5, 0.18, 0.36, { x: 0.75, y: 0.93, z: -2.1 }, { tint: TINT.paper, bias: 0.2 });
  });
  lamp(0.55, F.editor - 0.85, -0.8);
  room("editor", () => {
    table(b, 0.35, -1, 1.35, 0.7);
    paper(b, 0.35, 0.86, -0.95, 0.8, 0.5);
    const couch = { tint: TINT.bordeaux };
    b.box(0.07, 0.95, 0.5, { x: -1.35, y: 0.95, z: -0.95, rz: 0.12 }, couch);
    b.box(0.6, 0.08, 0.5, { x: -1.05, y: 0.5, z: -0.95 }, couch);
    for (const s of BOTH) b.rod([-1.05 + s * 0.24, 0, -0.95], [-1.05 + s * 0.24, 0.48, -0.95], 0.035);
    for (const x of [-0.55, 0.5]) porthole(b, x, 1.85, -1.62, 0.3);
  });
  lamp(0.35, F.editor + 2.35, -0.55, 0.5);
}

/** Her near skin: panels that swing out from the seam and fall away, as the adapter's did in flight. */
function skin(group: THREE.Group, interior: Interior) {
  const PARTS = 4;
  const panels = BOTH.flatMap((side) => {
    const panel = (hinge: number, late: number, bands: readonly [profile: Profile, dark: (k: number) => boolean][]) => {
      const pivot = new THREE.Group(), b = new Batch(), out = hinge + SKIN;
      b.room = AIR;
      b.at({ x: -side * out }, () => {
        for (const [profile, dark] of bands) {
          const from = side < 0 ? -QUARTER : 0, worn = profile.map(([x, y]) => [x + SKIN, y] as const);
          for (let k = 0; k < PARTS; k++) b.shell(worn, from + (k * QUARTER) / PARTS, QUARTER / PARTS, {}, { bias: dark(k) ? -0.78 : 0.16 });
        }
      });
      pivot.add(b.mesh(interior.engraving()));
      group.add(pivot);
      return { pivot, side, out, late };
    };
    const body = (r: number, from: number, to: number): Profile => [[r, from], [r, to]];
    return [
      panel(WIDE, 0.3, [
        [body(WIDE, -0.2, F.guest), (k) => k % 2 === 0],
        [body(WIDE, F.guest, F.gate), () => false],
        [body(WIDE, F.gate, F.gate + 0.6), () => true],
        [body(WIDE, F.gate + 0.6, F.reviewer), () => false],
        [body(WIDE, F.reviewer, SHOULDER), (k) => k % 2 === 1],
      ]),
      panel((WIDE + NARROW) / 2, 0.12, [[[[WIDE, SHOULDER], [NARROW, F.publisher]], () => false]]),
      panel(NARROW, 0, [
        [body(NARROW, F.publisher, F.editor), (k) => k === (side < 0 ? PARTS - 1 : 0)],
        [[[NARROW, F.editor], [NARROW, NECK], [NOSE, TIP]], () => false],
      ]),
    ];
  });
  return (k: number) => {
    for (const { pivot, side, out, late } of panels) {
      const swing = smoothstep(k, late, late + 0.55), gone = smoothstep(k, late + 0.42, late + 0.7);
      pivot.rotation.y = side * swing * 2;
      pivot.position.set(side * (out + gone * 9), -gone * 5, 0);
      pivot.scale.setScalar(Math.max(0.001, 1 - gone));
      pivot.visible = gone < 0.99;
    }
  };
}

export function rocket(interior: Interior): Vessel {
  const group = new THREE.Group(), b = new Batch(), flame = new Batch(), lamps = interior.uniforms.uRooms.value;
  STOREYS.forEach((_, room) => storey(b, room));
  outside(b);
  rooms(b, (x, y, z, drop = 0.35) => {
    flame.room = b.room;
    hangingLamp(b, flame, x, y, z, drop);
    lamps[b.room].set(x * 0.6, y - 0.1, z + 0.55, 0);
  });
  for (let room = 0; room + 1 < STOREYS.length; room++) {
    const foot = F[STOREYS[room]];
    b.room = room;
    ladder(b, LADDER.x, LADDER.z, foot, F[STOREYS[room + 1]]);
    if (room) b.box(0.85, 0.02, 0.8, { ...LADDER, y: foot + 0.012 }, { bias: -1.2 }); // the way down
  }
  group.add(b.mesh(interior.engraving()), flame.mesh(interior.engraving({ glow: true })));

  const post = (id: Storey, x: number, z: number, visitor: number, facing: number, pose: Vessel["posts"][Storey]["pose"], show: [x: number, up: number, w: number, h: number]) => ({
    room: STOREYS.indexOf(id),
    at: { x, y: F[id], z },
    facing,
    pose,
    visitor,
    view: { x: show[0], y: F[id] + show[1], w: show[2], h: show[3] },
  });
  return {
    group,
    frame: group,
    posts: {
      list: post("list", 0.2, -0.8, 1.6, 0.45, "read", [-0.2, 1.45, 8.6, 3.7]),
      guest: post("guest", -1.2, -0.85, 0.5, 2.6, "search", [-0.2, 1.65, 8.6, 4.2]),
      gate: post("gate", -0.55, -0.75, 1, 0.4, "weigh", [-0.2, 1.3, 8.6, 3.6]),
      reviewer: post("reviewer", -0.6, -0.8, 1, -2.2, "peer", [-0.2, 1.3, 8.6, 3.7]),
      chart: post("chart", 0.85, -0.9, -0.7, -2.4, "write", [-0.2, 1.75, 8.8, 4.6]),
      publisher: post("publisher", -0.05, -0.65, 1.3, -1.9, "stamp", [-0.1, 1.35, 7.2, 3.7]),
      editor: post("editor", -0.4, -0.62, 0.95, 0.6, "write", [0, 1.55, 7.2, 4.2]),
    },
    floor: decks({ x: LADDER.x, z: LADDER.z + 0.45 }),
    centre: [0, 10.9],
    reach: 15.4,
    whole: { x: 0, y: 11, w: 17, h: 31.5 },
    open: skin(group, interior),
  };
}
