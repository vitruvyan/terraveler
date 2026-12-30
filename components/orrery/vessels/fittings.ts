/* What stands in the rooms. Everything is placed with its floor at y = 0 and the reader at +z. */
import * as THREE from "three";
import { Batch, TINT, type Profile, type Tint } from "../carpentry";

const TAU = Math.PI * 2;
const QUARTER = Math.PI / 2;
const BOTH = [-1, 1] as const;
const BRASS = { tint: TINT.brass };
const PAPER = { tint: TINT.paper, bias: 0.3 };
const BOUND = { tint: TINT.bordeaux };

export function table(b: Batch, x: number, z: number, w: number, d: number, h = 0.8, tint: Tint = TINT.none) {
  b.at({ x, z }, () => {
    b.box(w, 0.07, d, { y: h }, { tint });
    for (const s of BOTH) {
      for (const c of BOTH) b.cylinder(0.05, 0.04, h, { x: s * (w / 2 - 0.1), y: h / 2, z: c * (d / 2 - 0.1) }, { segments: 8 });
    }
  });
}

/** Something written, lying on a table. */
export function paper(b: Batch, x: number, y: number, z: number, w = 0.6, d = 0.45, ry = 0) {
  b.box(w, 0.02, d, { x, y, z, ry }, { ...PAPER, bias: 0.4 });
}

/** Books, boxes or reels: the open archives. `seed` decides which are missing and which have fallen over. */
export function shelf(b: Batch, x: number, z: number, w: number, h: number, seed: number, ry = 0) {
  b.at({ x, z, ry }, () => {
    b.box(w, h, 0.06, { y: h / 2, z: -0.2 }, { bias: -0.1 });
    for (const s of BOTH) b.box(0.06, h, 0.4, { x: (s * w) / 2, y: h / 2 });
    const rows = Math.round(h / 0.47), pitch = h / rows;
    let q = seed;
    for (let row = 0; row <= rows; row++) {
      b.box(w, 0.04, 0.4, { y: row * pitch });
      if (row === rows) break;
      for (let u = -w / 2 + 0.06; u < w / 2 - 0.1; ) {
        q = (q * 9301 + 49297) % 233280;
        const luck = q / 233280, thick = 0.06 + luck * 0.07;
        const tall = (pitch - 0.06) * (0.66 + 0.3 * (((q * 7) % 100) / 100));
        const place = { x: u + thick / 2, y: row * pitch + 0.02 + tall / 2, z: 0.02, rz: luck > 0.93 ? 0.12 : 0 };
        if (luck > 0.06) b.box(thick, tall, 0.26, place, { hatch: "long", tint: luck > 0.86 ? TINT.bordeaux : TINT.none });
        u += thick + 0.008;
      }
    }
  });
}

/** A hand press, for whoever adds the seal. */
export function handPress(b: Batch, x: number, z: number) {
  b.at({ x, z }, () => {
    for (const s of BOTH) {
      b.box(0.2, 2.02, 0.3, { x: s * 0.72, y: 1.01 }, { hatch: "long" });
      b.box(0.34, 0.12, 0.9, { x: s * 0.72, y: 0.06 });
      b.box(0.09, 0.7, 0.09, { x: s * 0.55 + 0.1, y: 0.35, z: 0.3 });
    }
    b.box(1.7, 0.22, 0.34, { y: 1.92 });
    b.box(1.3, 0.14, 0.3, { y: 1.3 });
    b.box(1.75, 0.12, 0.72, { x: 0.1, y: 0.74, z: 0.1 });
    b.box(0.9, 0.05, 0.56, { x: 0.1, y: 0.83, z: 0.1 }, PAPER);
    b.cylinder(0.09, 0.09, 0.55, { y: 1.58 });
    b.box(0.8, 0.1, 0.5, { y: 1.08, z: 0.08 });
    b.box(0.1, 0.1, 1.3, { y: 1.5, z: 0.35 }, BRASS);
  });
}

export function globe(b: Batch, x: number, z: number, r = 0.42) {
  b.at({ x, z }, () => {
    const y = 0.56 + r;
    b.cylinder(0.07, 0.05, 0.5, { y: 0.25 });
    b.cylinder(0.3, 0.3, 0.05, { y: 0.03 });
    b.ball(r, { y, rz: 0.4 }, { bias: 0.1 });
    b.ring(r + 0.08, 0.025, { y, rz: 0.4 }, { ...BRASS, segments: 30 });
    b.ring(r + 0.08, 0.03, { y, rx: QUARTER }, { ...BRASS, segments: 30 });
  });
}

/** Charts, rolled and stacked, seen from the end. */
export function rolls(b: Batch, x: number, z: number) {
  for (let i = 0; i < 24; i++) {
    const row = Math.floor(i / 6), u = x - 0.45 + (i % 6) * 0.165 + (row % 2) * 0.08;
    b.cylinder(0.075, 0.075, 0.5, { x: u, y: 0.1 + row * 0.145, z, rx: QUARTER }, { bias: 0.15, segments: 9 });
  }
}

export function chair(b: Batch, x: number, z: number) {
  b.at({ x, z }, () => {
    b.box(0.6, 0.08, 0.52, { y: 0.5 }, BOUND);
    b.box(0.07, 0.95, 0.52, { x: -0.3, y: 0.97, rz: 0.1 }, BOUND);
    for (const s of BOTH) b.rod([s * 0.24, 0, 0], [s * 0.24, 0.48, 0], 0.035);
  });
}

/** A desk of dials, sloped towards whoever works it. */
export function dials(b: Batch, x: number, z: number, w: number, ry = 0) {
  b.at({ x, z, ry }, () => {
    b.box(w, 0.86, 0.5, { y: 0.43 });
    b.box(w * 0.9, 0.03, 0.34, { y: 0.88, z: 0.14 }, { ...PAPER, bias: 0.1 });
    b.at({ y: 1.18, z: -0.14, rx: -0.28 }, () => {
      b.box(w, 0.75, 0.1, {}, { bias: 0.06 });
      const across = Math.max(2, Math.round(w / 0.34));
      for (let i = 0; i < across; i++) {
        const u = -w / 2 + (w * (i + 0.5)) / across, needle = i * 2.3;
        b.ring(0.1, 0.018, { x: u, y: 0.16, z: 0.06 }, { ...BRASS, segments: 16 });
        b.cylinder(0.09, 0.09, 0.02, { x: u, y: 0.16, z: 0.055, rx: QUARTER }, { bias: 0.5, segments: 16, hatch: "flat" });
        b.rod([u, 0.16, 0.08], [u + 0.06 * Math.cos(needle), 0.16 + 0.06 * Math.sin(needle), 0.08], 0.008, { segments: 4, bias: -1 });
        for (let k = 0; k < 3; k++) {
          const lit = (i * 2 + k) % 5 === 0;
          b.box(0.13, 0.05, 0.03, { x: u, y: -0.06 - k * 0.1, z: 0.06 }, { bias: lit ? 0.6 : -0.6, tint: lit ? TINT.flame : TINT.none });
        }
      }
    });
  });
}

/** Two reels and a row of switches: the checks that nobody argues with. */
export function reels(b: Batch, x: number, z: number, h = 1.9, ry = 0) {
  b.at({ x, z, ry }, () => {
    b.box(0.92, h, 0.5, { y: h / 2 });
    b.box(0.8, h * 0.44, 0.04, { y: h * 0.72, z: 0.26 }, { bias: -0.5 });
    for (const s of BOTH) {
      const at = { x: s * 0.2, y: h * 0.74 };
      b.cylinder(0.17, 0.17, 0.05, { ...at, z: 0.3, rx: QUARTER }, { hatch: "flat", segments: 20, bias: 0.4 });
      b.ring(0.17, 0.02, { ...at, z: 0.33 }, { ...BRASS, segments: 20 });
      b.ball(0.035, { ...at, z: 0.34 }, BRASS);
    }
    for (let i = 0; i < 12; i++) {
      const at = { x: -0.3 + (i % 6) * 0.12, y: h * (0.4 - Math.floor(i / 6) * 0.07), z: 0.26 };
      b.box(0.08, 0.05, 0.03, at, { bias: i % 3 ? -0.6 : 0.6, tint: i % 4 ? TINT.none : TINT.wax });
    }
  });
}

/** A window, and the sky in it. */
export function porthole(b: Batch, x: number, y: number, z: number, r: number, ry = 0) {
  b.at({ x, y, z, ry }, () => {
    b.cylinder(r, r, 0.04, { rx: QUARTER }, { hatch: "flat", bias: -1.2, segments: 28 });
    b.ring(r, r * 0.16, {}, { ...BRASS, segments: 28 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      b.ball(r * 0.06, { x: Math.cos(a) * r, y: Math.sin(a) * r, z: r * 0.14 }, { segments: 6, bias: -0.4 });
    }
    for (let i = 0; i < 6; i++) {
      b.ball(r * 0.05, { x: r * 0.7 * Math.sin(i * 4.1), y: r * 0.6 * Math.cos(i * 2.7), z: 0.03 }, { segments: 5, bias: 1.4 });
    }
  });
}

/** The board: slips, each one a place the atlas is missing. */
export function board(b: Batch, x: number, y: number, z: number, w = 1.75) {
  b.at({ x, y, z }, () => {
    b.box(w, 1.3, 0.08, {}, { tint: TINT.timber });
    b.box(w + 0.15, 0.1, 0.16, { y: 0.7 }, { tint: TINT.timber });
    const across = Math.floor((w - 0.2) / 0.32);
    for (let i = 0; i < across * 4; i++) {
      if ((i * 7) % 9 === 4) continue; // taken
      const slip = { x: ((i % across) - (across - 1) / 2) * 0.32, y: 0.45 - Math.floor(i / across) * 0.29, z: 0.06 };
      b.at({ ...slip, rz: Math.sin(i * 7.3) * 0.07 }, () => {
        b.box(0.23, 0.2, 0.012, {}, { ...PAPER, bias: 0.2 });
        for (let k = 0; k < 3; k++) b.box(0.15, 0.012, 0.006, { y: 0.05 - k * 0.045, z: 0.008 }, { bias: -1 });
      });
    }
  });
}

/** The brass goes in one batch and the flame in another, because a flame is not lit by anything. */
export function hangingLamp(b: Batch, flame: Batch, x: number, y: number, z: number, drop = 0.4) {
  b.rod([x, y + 0.24, z], [x, y + 0.24 + drop, z], 0.012, { segments: 4 });
  b.cylinder(0.14, 0.06, 0.1, { x, y: y + 0.22, z }, BRASS);
  b.cylinder(0.1, 0.12, 0.05, { x, y: y - 0.12, z }, BRASS);
  flame.cylinder(0.085, 0.1, 0.27, { x, y: y + 0.03, z }, { tint: TINT.flame, segments: 8 });
}

export function plant(b: Batch, x: number, z: number, h: number, seed: number, pot = true) {
  b.at({ x, z }, () => {
    if (pot) b.cylinder(0.16, 0.22, 0.3, { y: 0.15 }, { tint: TINT.timber, segments: 12 });
    b.rod([0, 0.3, 0], [0, 0.3 + h * 0.8, 0], 0.03, { segments: 5 });
    for (let i = 0; i < 13; i++) {
      const long = (0.5 - i * 0.022) * (0.8 + 0.3 * Math.sin(i * 3 + seed));
      const leaf: Profile = [[0, 0], [long * 0.45, 0.09], [long, 0], [long * 0.45, -0.09]];
      b.board(leaf, 0.01, { y: 0.42 + (h * 0.85 * i) / 13, ry: i * 2.4 + seed, rz: 0.55 }, { tint: TINT.leaf, scale: 1.6 });
    }
  });
}

export function ladder(b: Batch, x: number, z: number, from: number, to: number) {
  for (const s of BOTH) b.rod([x + s * 0.27, from, z], [x + s * 0.27, to, z], 0.04, { segments: 6 });
  for (let y = from + 0.25; y < to - 0.05; y += 0.3) b.rod([x - 0.27, y, z], [x + 0.27, y, z], 0.028, { segments: 5 });
}

export function barrel(b: Batch, x: number, y: number, z: number, s = 1, rz = 0) {
  b.at({ x, y, z, s, rz }, () => {
    b.lathe([[0, 0], [0.27, 0], [0.33, 0.22], [0.345, 0.42], [0.33, 0.62], [0.27, 0.84], [0, 0.84]]);
    for (const k of [0.16, 0.3, 0.54, 0.68]) b.ring(0.335 - Math.abs(k - 0.42) * 0.16, 0.016, { y: k, rx: QUARTER }, { bias: -0.4 });
  });
}

export function chest(b: Batch, x: number, z: number, w: number, open = false) {
  b.at({ x, z }, () => {
    b.box(w, 0.5, 0.62, { y: 0.25 }, { tint: TINT.timber });
    for (const s of BOTH) b.box(0.06, 0.52, 0.64, { x: s * w * 0.33, y: 0.26 }, { bias: -0.35 });
    b.at({ y: 0.5, z: -0.31, rx: open ? -1.15 : 0 }, () =>
      b.add(new THREE.CylinderGeometry(0.31, 0.31, w, 12, 1, false, 0, Math.PI), { z: 0.31, rz: QUARTER }, { hatch: "long" }),
    );
  });
}
