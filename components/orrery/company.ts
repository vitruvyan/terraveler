/* The company. After Larmessin's trades (1695), dressed in their own tools, and
 * Jaquet-Droz's Writer (1774): a machine is drawn as a machine, with its
 * instrument for a head and a key in its back that turns only while it works.
 * The one human aboard is the only one with a face. */
import * as THREE from "three";
import type { CastId } from "@/lib/crewStory";
import { Batch, TINT, type Tint } from "./carpentry";
import { engraving, type Surface } from "./press";

const TAU = Math.PI * 2;
const BOTH = [-1, 1] as const;

const HEADS: Record<CastId, (b: Batch) => void> = {
  /* A lantern: the visitor brings its own light. */
  guest(b) {
    b.cylinder(0.15, 0.17, 0.05, { y: 0.05 }, { tint: TINT.brass });
    b.cylinder(0.21, 0.1, 0.16, { y: 0.53 }, { tint: TINT.brass, segments: 6 });
    b.ring(0.075, 0.018, { y: 0.67 }, { tint: TINT.brass });
    for (let i = 0; i < 6; i++) {
      const c = Math.cos((i / 6) * TAU), s = Math.sin((i / 6) * TAU);
      b.rod([c * 0.17, 0.07, s * 0.17], [c * 0.19, 0.45, s * 0.19], 0.013, { segments: 5 });
    }
  },
  /* Scales: weighs, does not judge. */
  gate(b) {
    b.cylinder(0.035, 0.025, 0.52, { y: 0.26 });
    b.ball(0.05, { y: 0.54 });
    b.rod([-0.36, 0.46, 0], [0.36, 0.46, 0], 0.022);
    for (const s of BOTH) {
      b.rod([s * 0.34, 0.46, 0], [s * 0.24, 0.2, 0], 0.008, { segments: 4 });
      b.rod([s * 0.34, 0.46, 0], [s * 0.44, 0.2, 0], 0.008, { segments: 4 });
      b.lathe([[0, 0.12], [0.08, 0.14], [0.125, 0.2], [0.115, 0.2], [0, 0.15]], { x: s * 0.34 }, { tint: TINT.brass });
    }
  },
  /* A lens: opens the source again, for itself. */
  reviewer(b) {
    b.cylinder(0.03, 0.035, 0.14, { y: 0.06 });
    b.ring(0.215, 0.035, { y: 0.36 }, { tint: TINT.brass, segments: 32 });
    b.cylinder(0.195, 0.195, 0.02, { y: 0.36, rx: Math.PI / 2 }, { bias: 0.5, segments: 28, hatch: "flat" });
  },
  /* Dividers: finds the one stage and its one empty field. */
  chart(b) {
    b.ball(0.065, { y: 0.56 }, { tint: TINT.brass });
    b.rod([0, 0.56, 0], [-0.17, 0.06, 0], 0.035, { tip: 0.012 });
    b.rod([0, 0.56, 0], [0.17, 0.06, 0], 0.035, { tip: 0.012 });
    b.ring(0.17, 0.014, { y: 0.31, rz: Math.PI * 0.14 }, { arc: Math.PI * 0.72 });
  },
  /* A seal: adds no judgement, only the stamp. */
  publisher(b) {
    b.cylinder(0.2, 0.2, 0.09, { y: 0.09 }, { tint: TINT.wax });
    b.cylinder(0.07, 0.045, 0.2, { y: 0.24 });
    b.lathe([[0, 0.3], [0.06, 0.31], [0.125, 0.4], [0.12, 0.48], [0.06, 0.55], [0, 0.56]]);
  },
  /* An hourglass: the list is refilled every hour. */
  list(b) {
    for (const y of [0.05, 0.55]) b.cylinder(0.17, 0.17, 0.045, { y });
    b.lathe([[0.13, 0.08], [0.13, 0.18], [0.02, 0.3], [0.13, 0.42], [0.13, 0.52]], {}, { bias: 0.3 });
    b.lathe([[0, 0.08], [0.12, 0.08], [0.09, 0.17], [0, 0.2]], {}, { tint: TINT.ochre });
    for (const s of BOTH) b.rod([s * 0.155, 0.05, 0], [s * 0.155, 0.55, 0], 0.014);
  },
  /* A face, and a three-cornered hat. */
  editor(b) {
    b.cylinder(0.055, 0.06, 0.1, { y: 0.03 }, { tint: TINT.skin });
    b.lathe(
      [[0, 0.05], [0.09, 0.07], [0.14, 0.17], [0.15, 0.27], [0.12, 0.38], [0, 0.43]],
      {},
      { tint: TINT.skin, bias: 0.5 },
    );
    b.ball(0.032, { y: 0.22, z: 0.155, sy: 1.5 }, { tint: TINT.skin, bias: 0.3 });
    for (const s of BOTH) {
      b.ball(0.017, { x: s * 0.058, y: 0.28, z: 0.128 }, { bias: -1.2, segments: 8 });
      b.box(0.055, 0.012, 0.02, { x: s * 0.058, y: 0.325, z: 0.125, rz: -s * 0.1 }, { bias: -1 });
    }
    b.box(0.06, 0.01, 0.02, { y: 0.145, z: 0.128 }, { bias: -1 });
    b.lathe([[0.15, 0.2], [0.18, 0.26], [0.17, 0.38], [0.1, 0.46], [0, 0.48]], { z: -0.035 }, { scale: 1.4, bias: -0.18 });
    b.ball(0.06, { y: 0.2, z: -0.2 }, { bias: -0.2 });
    b.at({ y: 0.43 }, () => {
      b.lathe([[0, 0.13], [0.1, 0.12], [0.13, 0], [0, 0]], {}, { bias: -0.35 });
      for (let i = 0; i < 3; i++) {
        b.at({ ry: (i * TAU) / 3 + Math.PI / 3 }, () =>
          b.board([[-0.27, 0], [0.27, 0], [0.13, 0.12], [-0.13, 0.12]], 0.02, { z: 0.13, rx: -0.25 }, { bias: -0.35 }),
        );
      }
    });
  },
};

export type Pose = "idle" | "walk" | "carry" | "read" | "peer" | "write" | "stamp" | "weigh" | "talk" | "search";

/** The world's units a figure stands tall, at the size everyone is drawn. */
const SCALE = 1.42;
export const TALL = SCALE * 1.95;

export class Figure {
  readonly group = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly legs: THREE.Group[];
  private readonly arms: { shoulder: THREE.Group; elbow: THREE.Group }[];
  private readonly key?: THREE.Group;

  constructor(who: CastId, coat: Tint = TINT.none, cutter: (surface?: Surface) => THREE.Material = engraving) {
    const human = who === "editor";
    const cut = { tint: coat };
    const skin = cutter();
    const part = (draw: (b: Batch) => void, material: THREE.Material = skin) => {
      const b = new Batch();
      draw(b);
      return b.mesh(material);
    };
    this.group.scale.setScalar(SCALE);
    this.group.add(this.body);

    this.body.add(
      part((b) => {
        b.lathe(
          [[0, 0.44], [0.31, 0.42], [0.325, 0.46], [0.27, 0.66], [0.195, 0.86], [0.225, 1.06], [0.19, 1.18], [0.085, 1.25], [0, 1.26]],
          { sz: 0.82 },
          cut,
        );
        b.rod([0, 0.47, 0.255], [0, 1.16, 0.165], 0.012, { segments: 5, bias: -0.6 });
        for (let i = 0; i < 4; i++) {
          const z = 0.225 - i * 0.012 + (i === 0 ? 0.02 : 0);
          b.ball(0.022, { x: 0.045, y: 0.62 + i * 0.14, z }, { segments: 8, tint: TINT.brass });
        }
        b.lathe([[0.1, 1.2], [0.135, 1.23], [0.1, 1.29], [0.06, 1.29]], {}, { tint: TINT.paper });
      }),
    );

    this.legs = BOTH.map((side) => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.1, 0.52, 0);
      hip.add(
        part((b) => {
          b.cylinder(0.052, 0.068, 0.44, { y: -0.24 }, { bias: 0.15 });
          b.box(0.1, 0.075, 0.2, { y: -0.48, z: 0.035 }, { bias: -0.5 });
        }),
      );
      this.body.add(hip);
      return hip;
    });

    this.arms = BOTH.map((side) => {
      const shoulder = new THREE.Group(), elbow = new THREE.Group();
      shoulder.position.set(side * 0.225, 1.13, 0);
      shoulder.add(
        part((b) => {
          b.ball(0.075, {}, cut);
          b.cylinder(0.06, 0.07, 0.3, { y: -0.15 }, cut);
        }),
      );
      elbow.position.y = -0.3;
      elbow.add(
        part((b) => {
          b.cylinder(0.072, 0.055, 0.24, { y: -0.11 }, cut);
          b.cylinder(0.05, 0.05, 0.04, { y: -0.24 }, { tint: TINT.paper });
          b.ball(0.052, { y: -0.29 }, { tint: human ? TINT.skin : TINT.brass });
        }),
      );
      shoulder.add(elbow);
      this.body.add(shoulder);
      return { shoulder, elbow };
    });

    this.head.position.y = 1.27;
    this.head.add(part(HEADS[who]));
    if (who === "guest") {
      const flame = (b: Batch) => b.cylinder(0.145, 0.165, 0.36, { y: 0.26 }, { tint: TINT.flame, segments: 6 });
      this.head.add(part(flame, cutter({ glow: true })));
    }
    this.body.add(this.head);

    if (!human) {
      this.key = new THREE.Group();
      this.key.position.set(0, 0.98, -0.2);
      this.key.add(
        part((b) => {
          b.rod([0, 0, 0], [0, 0, -0.17], 0.02, { tint: TINT.brass });
          for (const s of BOTH) b.ring(0.062, 0.02, { x: s * 0.075, z: -0.2 }, { tint: TINT.brass, segments: 14 });
        }),
      );
      this.body.add(this.key);
    }
  }

  /** `phase` is a running angle, so the same clock always gives the same drawing. */
  pose(name: Pose, phase: number) {
    const [left, right] = this.arms, [legL, legR] = this.legs, { body, head } = this;
    const s = Math.sin(phase), c = Math.cos(phase);
    const arm = (a: typeof left, lift: number, bend: number, out = 0) => {
      a.shoulder.rotation.set(lift, 0, out);
      a.elbow.rotation.x = bend;
    };
    const stride = (swing: number) => {
      legL.rotation.x = s * swing;
      legR.rotation.x = -s * swing;
    };
    body.position.set(0, 0, 0);
    body.rotation.set(0, 0, 0);
    head.rotation.set(0, 0, 0);
    stride(0);
    switch (name) {
      case "walk":
        stride(0.62);
        arm(left, -s * 0.5, -0.25);
        arm(right, s * 0.5, -0.25);
        body.position.y = Math.abs(c) * 0.035;
        body.rotation.x = 0.06;
        break;
      case "carry":
        stride(0.55);
        arm(left, -0.75, -0.75);
        arm(right, -0.75, -0.75);
        body.position.y = Math.abs(c) * 0.03;
        break;
      case "read":
        arm(left, -0.95, -0.85, 0.1);
        arm(right, -0.95, -0.85, -0.1);
        head.rotation.x = 0.22 + 0.05 * s;
        break;
      case "search":
        arm(left, -1 + s * 0.35, -0.3);
        arm(right, -1 - s * 0.35, -0.3);
        body.rotation.x = 0.42;
        head.rotation.x = 0.25;
        break;
      case "peer":
        arm(left, -0.6, -0.95, 0.1);
        arm(right, -1.15 + 0.12 * s, -0.5, -0.05);
        body.rotation.x = 0.26 + 0.03 * s;
        head.rotation.set(0.38, 0.3 * Math.sin(phase * 0.5), 0);
        break;
      case "write":
        arm(left, -0.7, -0.8, 0.1);
        arm(right, -0.95 + 0.05 * s, -0.62 + 0.06 * c, 0.12 * s);
        body.rotation.x = 0.12;
        head.rotation.x = 0.3;
        break;
      case "stamp": {
        const down = Math.max(0, s);
        arm(left, -0.55, -0.7, 0.1);
        arm(right, -2 + down, -0.35);
        body.rotation.x = 0.1 + 0.12 * down;
        head.rotation.x = 0.2;
        break;
      }
      case "weigh":
        arm(left, -1.2, -0.3, 0.25);
        arm(right, -1.2, -0.3, -0.25);
        head.rotation.z = 0.06 * Math.sin(phase * 0.7);
        break;
      case "talk":
        arm(left, -0.35, -0.75, 0.06);
        arm(right, -0.85 + 0.3 * s, -1 + 0.35 * c, -0.22 - 0.12 * s);
        head.rotation.set(0.06 * Math.sin(phase * 1.7), 0, 0.07 * Math.sin(phase * 0.6));
        body.rotation.x = 0.05;
        break;
      case "idle":
        arm(left, -0.05, -0.12);
        arm(right, -0.05, -0.12);
        head.rotation.y = 0.18 * Math.sin(phase * 0.3);
        break;
    }
    if (this.key && name !== "idle") this.key.rotation.z = phase * 0.8;
  }
}
