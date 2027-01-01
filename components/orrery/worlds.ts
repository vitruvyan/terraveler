/* The worlds on their arms.
 *
 * A realm of the atlas (lib/realms.ts) is a world here: one globe, one arm, one
 * craft. Adding a realm is one entry in WORLDS; nothing in the scene counts them,
 * and test/crew-story.test.ts fails if a realm with voyages has no world.
 * The rules for how a world may be cut are in docs/CREW_ORRERY.md. */
import * as THREE from "three";
import type { RouteStop } from "@/lib/orreryAtlas";
import type { RealmId } from "@/lib/realms";
import { Batch, TINT } from "./carpentry";
import { armillary, crownOf, earthGlobe, moonGlobe, type Globe, type Pens } from "./globes";
import { engraving } from "./press";

const TAU = Math.PI * 2;

export interface World {
  /** Where its arm points, in degrees round the table. */
  bearing: number;
  /** From the lamp to the globe's centre. */
  distance: number;
  radius: number;
  /** A world nobody stands on: how far from its centre the plank ends, and where beside it a visitor waits. */
  beside?: { shore: number; x: number; z: number };
  build(radius: number, routes: readonly RouteStop[][], pens: Pens): Globe;
}

export const WORLDS: Record<RealmId, World> = {
  earth: {
    bearing: 0,
    distance: 11.2,
    radius: 3.1,
    build: (r, routes, pens) =>
      earthGlobe(r, routes, pens, (b) => b.at({ x: 1.05, y: crownOf(r) - 0.22, z: -0.2, ry: -0.35, s: 0.8 }, () => ship(b))),
  },
  surface: {
    bearing: 90,
    distance: 9.8,
    radius: 2.1,
    build: (r, _routes, pens) =>
      moonGlobe(r, pens, (b) => b.at({ x: 0.2, y: crownOf(r) - 0.12, ry: 0.3, s: 0.78 }, () => lander(b))),
  },
  space: {
    bearing: 203,
    distance: 11.8,
    radius: 2.5,
    build: (r) => armillary(r, (b) => b.at({ x: 0.35, y: crownOf(r) + 0.1, z: -0.3, ry: -0.5 }, () => probe(b))),
  },
};

/** A world of its own kind: painted, on no map and under no sky. It hangs rolled up, and the crew works inside it
 *  (PaintedPage.tsx). It is not a realm: no voyage is published in it yet. */
export const SCROLL_ARM: World = {
  bearing: 312, distance: 10.2, radius: 1.95, beside: { shore: 2.45, x: -1.35, z: 1.75 }, build: () => scroll(),
};

/** There is always one arm with nothing on it: the next section starts there. */
export const FREE_ARM = { bearing: 47, distance: 7.8, radius: 0.55 };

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

/** It also rides inside the rocket. */
export function lander(b: Batch) {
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

/** Rolled up, in its cradle. */
function scroll(): Globe {
  const group = new THREE.Group(), b = new Batch(), brass = { tint: TINT.brass }, timber = { tint: TINT.timber };
  const y = 1.95, long = 1.75, thick = 1.05, rz = Math.PI / 2;
  b.lathe([[0, -long], [thick, -long], [thick, long], [0, long]], { y, rz }, { tint: TINT.paper, segments: 64, bias: 0.12 });
  for (const s of [-1, 1]) {
    for (let k = 1; k < 7; k++) b.ring(thick * (1 - k * 0.125), 0.02, { x: s * (long + 0.01), y, ry: rz }, { bias: -0.9, segments: 40 });
    b.lathe(
      [[0, 0], [0.3, 0], [0.3, 0.14], [0.16, 0.22], [0.14, 0.4], [0.32, 0.56], [0.34, 0.78], [0.2, 0.95], [0, 1]],
      { x: s * long, y, rz: -s * rz },
      { ...brass, segments: 28 },
    );
    b.lathe([[thick + 0.01, -0.13], [thick + 0.03, 0], [thick + 0.01, 0.13]], { x: s * 0.8, y, rz }, { tint: TINT.verdigris, segments: 64 });
    for (const z of [-1, 1]) b.rod([s * 1.35, 0, z * 1.15], [s * 1.35, y - thick * 0.35, z * thick], 0.1, timber);
    b.rod([s * 1.35, y - thick * 1.02, -0.8], [s * 1.35, y - thick * 1.02, 0.8], 0.09, timber);
  }
  b.rod([-1.5, 0.35, 1.05], [1.5, 0.35, 1.05], 0.08, timber);
  b.cylinder(2.45, 2.45, 0.14, { y: -0.09 }, { ...brass, segments: 56, hatch: "flat" });
  group.add(b.mesh(engraving()));
  return { group, open() {} };
}
