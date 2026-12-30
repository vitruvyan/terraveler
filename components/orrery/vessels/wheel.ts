/* The wheel in section, turning inside the rings of the sky.
 *
 * After Noordung's Wohnrad (1929) and von Braun's station (1952): a rim that turns, so that
 * "down" is outward and everyone stands with their head towards the hub. The bay in hand is
 * always brought to the foot, as the orrery brings a world. A delivery goes round it. */
import * as THREE from "three";
import { Batch, TINT, type Cut, type Placement, type Point } from "../carpentry";
import type { Pose } from "../company";
import { AIR, type Interior } from "../press";
import { board, chair, dials, globe, handPress, hangingLamp, paper, plant, porthole, reels, rolls, shelf, table } from "./fittings";
import { rim, type Post, type Vessel } from "./vessel";

const TURN = Math.PI * 2;
const QUARTER = Math.PI / 2;
const BAYS = 8;
const BAY = TURN / BAYS;
/** From the hub: the floor, the middle of the tube, and the tube's own size. */
const FLOOR = 11.5;
const MID = 10.2;
const TUBE = 2;
const DEEP = 2.9;
const OUT = MID + TUBE;
const IN = MID - TUBE;
const BOTH = [-1, 1] as const;
const BRASS = { tint: TINT.brass };
const TIMBER = { tint: TINT.timber };
const SAWN = { tint: TINT.sawnBrass, bias: 0.15 };
const WINDOW = { tint: TINT.flame, bias: 1.1 };

type Section = readonly (readonly [r: number, z: number])[];

/** Half the tube, from the outer edge to the inner: -1 the far half, 1 the one the reader sees first. */
function tube(side: -1 | 1): Section {
  const STEPS = 14, square = (v: number) => Math.sign(v) * Math.abs(v) ** 0.72;
  return Array.from({ length: STEPS + 1 }, (_, i) => {
    const t = (i / STEPS) * Math.PI;
    return [MID + TUBE * square(Math.cos(t)), side * DEEP * square(Math.sin(t))] as const;
  });
}

const bearing = (a: number, r: number, z: number): Point => [Math.sin(a) * r, -Math.cos(a) * r, z];

/** A section carried round the hub, from one bearing to another. */
function sweep(b: Batch, section: Section, from: number, to: number, steps: number, cut?: Cut) {
  const position: number[] = [], strokes: number[] = [], index: number[] = [], n = section.length;
  let run = 0;
  const across = section.map(([r, z], i) => (run += i ? Math.hypot(r - section[i - 1][0], z - section[i - 1][1]) : 0));
  for (let i = 0; i <= steps; i++) {
    const a = from + ((to - from) * i) / steps;
    section.forEach(([r, z], k) => {
      position.push(...bearing(a, r, z));
      strokes.push(across[k], a * MID);
    });
  }
  for (let i = 0; i < steps; i++) {
    for (let k = 0; k < n - 1; k++) {
      const p = i * n + k;
      index.push(p, p + 1, p + n, p + 1, p + n + 1, p + n);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("strokes", new THREE.Float32BufferAttribute(strokes, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  b.add(g, {}, cut);
}

/** The far half of the rim: walls, ribs, floor plates and the partitions between bays. */
function hull(b: Batch) {
  const wall = tube(-1);
  for (let bay = 0; bay < BAYS; bay++) {
    const from = (bay - 0.5) * BAY;
    b.room = bay;
    for (let k = 0; k < 3; k++) sweep(b, wall, from + (k * BAY) / 3, from + ((k + 1) * BAY) / 3, 5);
    for (let k = 0; k <= 3; k++) {
      const a = from + (k * BAY) / 3, at = ([r, z]: Section[number]) => bearing(a, MID + (r - MID) * 0.97, z * 0.97);
      for (let j = 1; j < wall.length - 2; j++) b.rod(at(wall[j]), at(wall[j + 1]), 0.05, { segments: 5 });
    }
    for (let k = 0; k < 5; k++) sweep(b, [[FLOOR, -k * 0.46], [FLOOR, -(k + 1) * 0.46]], from, from + BAY, 10);
    b.at({ rz: from }, () => {
      b.box(0.08, FLOOR - IN - 0.1, 1.35, { y: -(FLOOR + IN) / 2, z: -1.75 }, { bias: -0.04 });
      b.box(0.16, FLOOR - IN, 0.16, { y: -(FLOOR + IN) / 2, z: -1.05 }, { hatch: "long" });
    });
  }
  b.room = AIR;
  const round = (section: Section, cut?: Cut) => sweep(b, section, 0, TURN, 160, cut);
  for (const [from, to] of [[OUT - 0.02, OUT + 0.2], [IN - 0.18, IN + 0.02], [FLOOR, FLOOR + 0.13]]) round([[from, 0], [to, 0]], SAWN);
  for (const r of [OUT + 0.2, IN - 0.18]) round([[r, 0], [r, -0.3]]);
  for (let i = 0; i < 64; i++) { // under the floor: tanks and pipes
    b.at({ rz: (i * TURN) / 64 }, () => b.box(0.05, 0.42, 0.05, { y: -(FLOOR + 0.36), z: -0.05 }, { bias: -0.2 }));
  }
  round([[FLOOR + 0.3, -0.12], [FLOOR + 0.42, -0.12]], { bias: -0.6 });
}

/** The hub, and on a truss along the axle the dock: the one part that need not be the right way up. */
function axle(b: Batch) {
  b.at({ rx: QUARTER }, () => {
    b.lathe(
      [[0, 1.55], [0.7, 1.55], [0.75, 1.2], [1.5, 1.1], [2.35, 0.65], [2.7, -0.2], [2.7, -1.9], [2.3, -2.8], [1.3, -3.2], [1.2, -3.6], [0, -3.6]],
      {},
      { segments: 48 },
    );
    for (const y of [0.42, -0.2, -1.9]) b.ring(y > 0 ? 2.5 : 2.72, 0.07, { y, rx: QUARTER }, { ...BRASS, segments: 48 });
    b.cylinder(1.55, 1.55, 3.4, { y: 9.6 }, { segments: 28 });
    for (const y of [7.95, 9.6, 11.25]) b.ring(1.57, 0.08, { y, rx: QUARTER }, { ...BRASS, segments: 28 });
    b.lathe([[1.55, 11.3], [1, 11.9], [0.55, 12], [0.55, 12.5], [0.4, 12.5], [0.4, 12.1], [0, 12.1]], {}, { segments: 24 });
    b.lathe([[0, 7.5], [0.8, 7.5], [1.55, 7.9]], {}, { segments: 28 });
    const W = 0.42, PITCH = 0.775;
    for (const s of BOTH) for (const c of BOTH) b.rod([s * W, 1.4, c * W], [s * W, 7.6, c * W], 0.055, { segments: 5 });
    for (let y = 1.4; y < 7.5; y += PITCH) {
      for (const s of BOTH) {
        b.rod([s * W, y, -W], [s * W, y + PITCH, W], 0.03, { segments: 4 });
        b.rod([-W, y, s * W], [W, y + PITCH, s * W], 0.03, { segments: 4 });
      }
    }
    for (const s of BOTH) b.box(0.9, 0.05, 1.5, { x: s * 2.35, y: 9.6 }, { tint: TINT.indigo });
  });
  for (let i = 0; i < 10; i++) b.at({ rz: (i * TURN) / 10 }, () => b.box(0.34, 0.5, 0.05, { y: -1.93, z: 0.93, rx: 0.5 }, WINDOW));
}

/** Three trusses and a lift, between the bays, and four panels that drink the sun. */
function spokes(b: Batch) {
  const TOP = -2.55, FOOT = -IN - 0.02, Z = -1.3, middle = { y: (TOP + FOOT) / 2, z: Z };
  for (let i = 0; i < 3; i++) {
    b.at({ rz: BAY / 2 + i * QUARTER }, () => {
      for (const s of BOTH) for (const c of BOTH) b.rod([s * 0.5, TOP, Z + c * 0.45], [s * 0.5, FOOT, Z + c * 0.45], 0.07, { segments: 6 });
      for (let k = 0; k < 6; k++) {
        const y = TOP - k * 0.94;
        for (const c of BOTH) {
          const z = Z + c * 0.45;
          for (const s of BOTH) b.rod([-s * 0.5, y, z], [s * 0.5, y - 0.94, z], 0.032, { segments: 4 });
          b.rod([-0.5, y, z], [0.5, y, z], 0.05, { segments: 5 });
        }
      }
      b.cylinder(0.26, 0.26, TOP - FOOT, middle, { segments: 12, bias: -0.1 });
    });
  }
  b.at({ rz: BAY / 2 + 3 * QUARTER }, () => { // the lift, glazed and lit: where weight comes back
    b.box(1.2, TOP - FOOT, 1.1, middle);
    for (let k = 0; k < 6; k++) b.box(0.8, 0.6, 0.06, { y: TOP - 0.55 - k * 0.9, z: Z + 0.55 }, WINDOW);
    for (let k = 0; k < 7; k++) b.box(1.32, 0.12, 1.2, { y: TOP - 0.1 - k * 0.9, z: Z }, BRASS);
  });
  for (const rz of [0.95, 2.2, 4.05, 5.35]) {
    b.at({ rz }, () => {
      const y = -OUT - 2.2, z = -1.2;
      b.rod([0, -OUT, z], [0, -OUT - 1, z], 0.1);
      b.box(3.5, 2.5, 0.08, { y, z }, { tint: TINT.indigo, bias: -0.1 });
      for (let i = 0; i <= 4; i++) b.box(0.05, 2.5, 0.12, { x: -1.75 + i * 0.875, y, z }, BRASS);
      for (let i = 0; i <= 3; i++) b.box(3.5, 0.05, 0.12, { y: y + 1.25 - i * 0.833, z }, BRASS);
    });
  }
}

const ROOM = { list: 0, guest: 1, gate: 2, reviewer: 3, chart: 4, publisher: 5, editor: 6, garden: 7 };

/** `on` stands something on the floor of the bay in hand, x along it from the middle. */
function bays(b: Batch, bay: (which: number, lamp: number, furnish: (on: (x: number, build: () => void) => void) => void) => void) {
  bay(ROOM.list, 0.4, (on) => {
    on(-1.7, () => board(b, 0, 1.4, -1.9, 2.4));
    on(1.7, () => {
      table(b, 0, -1.4, 1.3, 0.7);
      paper(b, 0, 0.86, -1.4);
    });
    on(3.2, () => porthole(b, 0, 1.55, -2.35, 0.42));
  });
  bay(ROOM.guest, 0.6, (on) => {
    for (let k = 0; k < 5; k++) on(-3.2 + k * 1.6, () => shelf(b, 0, -1.9, 1.5, 2.35, 11 + k * 29));
    on(2.3, () => {
      b.box(1.1, 0.5, 0.6, { y: 0.25, z: -0.95 }, TIMBER);
      for (let i = 0; i < 5; i++) b.cylinder(0.055, 0.055, 0.8, { x: -0.3 + i * 0.15, y: 0.75, z: -0.95, rz: (i - 2) * 0.12 }, { bias: 0.25, segments: 8 });
    });
  });
  bay(ROOM.gate, 0.9, (on) => {
    for (const x of [-3, -1.95, 3]) on(x, () => reels(b, 0, -1.75, 1.95));
    on(1.5, () => dials(b, 0, -1.75, 1.5));
    on(-0.3, () => {
      b.box(1.5, 0.92, 0.5, { y: 0.46, z: -1.45 });
      b.box(1.65, 0.07, 0.6, { y: 0.95, z: -1.45 });
    });
  });
  bay(ROOM.reviewer, 0.4, (on) => {
    on(-0.9, () => {
      table(b, 0, -1.5, 1.9, 0.85);
      b.box(0.5, 0.1, 0.36, { x: -0.55, y: 0.9, z: -1.5, ry: 0.3 }, { bias: 0.3 });
      paper(b, 0.3, 0.86, -1.4);
    });
    on(-3.2, () => shelf(b, 0, -1.9, 1.35, 2.1, 91));
    on(3.1, () => shelf(b, 0, -1.9, 1.35, 2.1, 17));
    on(1.35, () => porthole(b, 0, 1.6, -2.3, 0.5));
  });
  bay(ROOM.chart, 0.6, (on) => {
    on(-0.6, () => {
      table(b, 0, -1.55, 2.3, 1.05, 0.84);
      paper(b, 0, 0.885, -1.55, 2.05, 0.85);
    });
    on(-3, () => globe(b, 0, -1.35));
    on(2.9, () => rolls(b, 0, -1.8));
    on(1.3, () => porthole(b, 0, 1.6, -2.3, 0.42));
  });
  bay(ROOM.publisher, 0.9, (on) => {
    on(-1.2, () => handPress(b, 0, -1.4));
    on(2.3, () => {
      table(b, 0, -1.5, 1.4, 0.75);
      for (let i = 0; i < 6; i++) b.box(0.5, 0.05, 0.38, { x: -0.3, y: 0.87 + i * 0.05, z: -1.5, ry: i * 0.12 }, { tint: TINT.paper, bias: 0.1 });
    });
  });
  bay(ROOM.editor, 0.9, (on) => {
    on(0.4, () => {
      table(b, 0, -1.4, 1.8, 0.9);
      paper(b, 0, 0.86, -1.35, 1.3, 0.6);
    });
    on(-1.35, () => chair(b, 0, -1.35));
    on(3, () => shelf(b, 0, -1.9, 1.35, 2.1, 211));
    on(-2.9, () => porthole(b, 0, 1.55, -2.3, 0.55));
  });
  bay(ROOM.garden, 0.2, (on) => { // nobody works here: it keeps the air
    for (let k = 0; k < 7; k++) {
      on(-3.3 + k * 1.1, () => {
        b.box(1.05, 0.42, 0.55, { y: 0.21, z: -1.75 }, TIMBER);
        b.box(0.98, 0.06, 0.48, { y: 0.42, z: -1.75 }, { bias: -0.9 });
      });
    }
    const sprig = (x: number, place: Placement, h: number, seed: number) => on(x, () => b.at(place, () => plant(b, 0, 0, h, seed, false)));
    for (let k = 0; k < 15; k++) sprig(-3.6 + k * 0.52, { y: 0.12, z: -1.75 + (k % 3) * 0.12 }, 1.15 + ((k * 7) % 5) * 0.27, k * 1.7);
    for (let k = 0; k < 6; k++) sprig(-3 + k * 1.25, { y: 2.95 - (k % 2) * 0.1, z: -1.2, rx: Math.PI }, 0.75 + (k % 3) * 0.22, k * 2.3);
    on(-2.7, () => plant(b, 0, -0.75, 1.05, 4));
    on(3.1, () => plant(b, 0, -0.75, 1.35, 9));
    on(0.2, () => {
      b.box(1.5, 0.08, 0.45, { y: 0.48, z: -0.85 }, TIMBER);
      for (const s of BOTH) b.box(0.08, 0.46, 0.4, { x: s * 0.6, y: 0.23, z: -0.85 }, TIMBER);
      b.box(0.32, 0.06, 0.24, { x: 0.3, y: 0.55, z: -0.85, ry: 0.3 }, { tint: TINT.bordeaux });
    });
  });
}

/** The near half: a leaf to a bay, hinged on the outer edge, with the lamps showing through its windows. */
function leaves(turning: THREE.Group, interior: Interior) {
  const wall = tube(1), Z = DEEP + 0.03;
  const hinges = Array.from({ length: BAYS }, (_, bay) => {
    const arm = new THREE.Group(), hinge = new THREE.Group(), b = new Batch();
    arm.rotation.z = bay * BAY;
    hinge.position.y = -OUT;
    b.room = AIR;
    b.at({ y: OUT }, () => {
      for (let k = 0; k < 3; k++) {
        const from = -BAY / 2 + (k * BAY) / 3;
        for (const [a, c] of [[0, 4], [4, 10], [10, 14]]) {
          sweep(b, wall.slice(a, c + 1), from, from + BAY / 3, 5, { bias: ((bay * 3 + k * 5 + a) % 4) * 0.05 - 0.12 });
        }
      }
      for (const a of [-BAY / 2, BAY / 2]) {
        const at = ([r, z]: Section[number]) => bearing(a, r, z * 1.02);
        for (let j = 0; j < wall.length - 1; j++) b.rod(at(wall[j]), at(wall[j + 1]), 0.09, { ...BRASS, segments: 6 });
      }
      for (let k = 0; k < 3; k++) {
        if ((bay * 3 + k) % 4 === 3) continue;
        const rz = ((k - 1) * BAY) / 3, half = 0.106;
        const pane = bay === ROOM.garden ? { ...WINDOW, tint: TINT.leaf } : WINDOW;
        sweep(b, [[MID + 0.75, Z], [MID - 0.55, Z]], rz - half, rz + half, 4, pane);
        b.at({ rz }, () => {
          for (const x of [-1.05, 0, 1.05]) b.box(0.07, 1.36, 0.08, { x, y: -(MID + 0.1), z: Z });
          for (const y of [0.76, 0.1, -0.56]) b.box(2.15, 0.07, 0.08, { y: -(MID + y), z: Z });
        });
      }
    });
    hinge.add(b.mesh(interior.engraving()));
    arm.add(hinge);
    turning.add(arm);
    return hinge;
  });
  return (k: number) => hinges.forEach((hinge, i) => (hinge.rotation.x = 2.35 * THREE.MathUtils.smoothstep(k, i * 0.05, 0.6 + i * 0.05)));
}

export function wheel(interior: Interior): Vessel {
  const group = new THREE.Group(), turning = new THREE.Group();
  const b = new Batch(), flame = new Batch(), lamps = interior.uniforms.uRooms.value;
  hull(b);
  axle(b);
  spokes(b);
  bays(b, (which, lamp, furnish) => {
    const on = (batch: Batch, x: number, build: () => void) =>
      batch.at({ rz: which * BAY + x / FLOOR }, () => batch.at({ y: -FLOOR }, build));
    b.room = flame.room = which;
    furnish((x, build) => on(b, x, build));
    on(b, lamp, () => on(flame, lamp, () => hangingLamp(b, flame, 0, 2.15, -0.95, 0.5)));
    lamps[which].set(...bearing(which * BAY + lamp / FLOOR, FLOOR - 2.05, -0.35), 0);
  });
  turning.add(b.mesh(interior.engraving()), flame.mesh(interior.engraving({ glow: true })));
  group.add(turning);

  const post = (room: number, x: number, z: number, facing: number, pose: Pose): Post => {
    const middle = room * BAY * FLOOR;
    return { room, at: { x: middle + x, y: 0, z }, facing, pose, visitor: middle + x + 1.5, view: { x: middle, y: 1.55, w: 12.6, h: 5.4 } };
  };
  return {
    group,
    frame: turning,
    posts: {
      list: post(ROOM.list, 0.3, -0.75, 0.5, "read"),
      guest: post(ROOM.guest, -0.6, -0.95, 2.7, "search"),
      gate: post(ROOM.gate, -0.3, -0.75, 0.35, "weigh"),
      reviewer: post(ROOM.reviewer, -0.4, -0.75, -2.2, "peer"),
      chart: post(ROOM.chart, 0.1, -0.75, -2.3, "write"),
      publisher: post(ROOM.publisher, -0.2, -0.72, -1.9, "stamp"),
      editor: post(ROOM.editor, -0.4, -0.75, 0.6, "write"),
    },
    floor: rim(FLOOR),
    centre: [0, 0],
    reach: OUT + 0.25,
    ringed: true,
    whole: { x: 0, y: 0, w: 33, h: 33 },
    open: leaves(turning, interior),
  };
}
