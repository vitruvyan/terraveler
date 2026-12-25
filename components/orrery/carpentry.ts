/* Carpentry: solids that know which way their strokes run, merged into one mesh
 * so that a whole globe or table costs a single draw. */
import * as THREE from "three";

export type Tint = readonly [r: number, g: number, b: number, strength: number];
export type Point = readonly [x: number, y: number, z: number];
export type Profile = readonly (readonly [number, number])[];

/** The colourist's pans: thin washes. Coats are the only free colour in the room. */
export const TINT = {
  none: [1, 1, 1, 0],
  timber: [0.8, 0.56, 0.47, 0.46],
  bordeaux: [0.62, 0.2, 0.26, 0.92],
  verdigris: [0.36, 0.58, 0.5, 0.85],
  ochre: [0.86, 0.66, 0.28, 0.8],
  indigo: [0.3, 0.42, 0.6, 0.82],
  flame: [0.98, 0.78, 0.36, 0.95],
  lamp: [1, 0.88, 0.56, 1],
  paper: [0.99, 0.965, 0.9, 1],
  bone: [0.86, 0.84, 0.78, 0.8],
  wax: [0.72, 0.16, 0.16, 1],
  skin: [0.93, 0.76, 0.62, 0.8],
  brass: [0.88, 0.7, 0.36, 0.7],
  /* What the saw goes through is washed by the draughtsman's convention: timber red, iron blue, brass yellow. */
  iron: [0.42, 0.53, 0.66, 0.62],
  sawnBrass: [0.93, 0.74, 0.34, 0.85],
  sea: [0.55, 0.66, 0.66, 0.26],
  leaf: [0.42, 0.56, 0.34, 0.85],
} as const satisfies Record<string, Tint>;

/** Every solid gets its own number, and a line is cut wherever two numbers meet. */
let serial = 1;
export const nextId = () => (++serial * 0.61803398875) % 1;

export interface Placement {
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  s?: number;
  sx?: number;
  sy?: number;
  sz?: number;
}

function matrix({ x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1, sx, sy, sz }: Placement): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, "YXZ")),
    new THREE.Vector3(sx ?? s, sy ?? s, sz ?? s),
  );
}

/** How strokes lie: across a flat face, round a turned solid, or along it. */
type Hatch = "flat" | "round" | "long";

export interface Cut {
  tint?: Tint;
  /** Lighter above zero, darker below: tone the light alone would not give. */
  bias?: number;
  hatch?: Hatch;
  /** Stroke density. */
  scale?: number;
  id?: number;
  segments?: number;
  rings?: number;
  arc?: number;
  /** Which lamp lights it, inside a vessel. */
  room?: number;
}

export class Batch {
  /** The room everything is cut for, unless a cut says otherwise. */
  room = 0;
  private position: number[] = [];
  private normal: number[] = [];
  private uv: number[] = [];
  private hatch: number[] = [];
  private tint: number[] = [];
  private meta: number[] = [];
  private index: number[] = [];
  private frame = new THREE.Matrix4();

  /** Everything `build` adds is placed as one piece. */
  at(placement: Placement, build: () => void): this {
    const outer = this.frame;
    this.frame = outer.clone().multiply(matrix(placement));
    build();
    this.frame = outer;
    return this;
  }

  add(geometry: THREE.BufferGeometry, placement: Placement | THREE.Matrix4 = {}, cut: Cut = {}): this {
    const { position, normal, uv } = geometry.attributes;
    const local = placement instanceof THREE.Matrix4 ? placement : matrix(placement);
    const world = this.frame.clone().multiply(local);
    const normals = new THREE.Matrix3().getNormalMatrix(world);
    const base = this.position.length / 3;
    const id = cut.id ?? nextId();
    const { hatch = "flat", scale = 1, tint = TINT.none, bias = 0, room = this.room } = cut;
    const { strokes: ruled } = geometry.attributes; // a bent plank is ruled by whoever bent it
    const v = new THREE.Vector3(), n = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i);
      n.fromBufferAttribute(normal, i);
      const [across, along] = ruled ? [ruled.getX(i), ruled.getY(i)] : strokes(hatch, v, n);
      this.hatch.push(across * scale, along * scale);
      v.applyMatrix4(world);
      n.applyMatrix3(normals).normalize();
      this.position.push(v.x, v.y, v.z);
      this.normal.push(n.x, n.y, n.z);
      this.uv.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
      this.tint.push(...tint);
      this.meta.push(id, bias, room);
    }
    const count = geometry.index?.count ?? position.count;
    for (let i = 0; i < count; i++) this.index.push(base + (geometry.index ? geometry.index.getX(i) : i));
    geometry.dispose();
    return this;
  }

  box(w: number, h: number, d: number, at?: Placement, cut?: Cut) {
    return this.add(new THREE.BoxGeometry(w, h, d), at, cut);
  }

  cylinder(bottom: number, top: number, h: number, at?: Placement, cut: Cut = {}) {
    return this.add(new THREE.CylinderGeometry(top, bottom, h, cut.segments ?? 14), at, { hatch: "round", ...cut });
  }

  ball(r: number, at?: Placement, cut: Cut = {}) {
    return this.add(new THREE.SphereGeometry(r, cut.segments ?? 16, 12), at, { hatch: "round", ...cut });
  }

  lathe(profile: Profile, at?: Placement, cut: Cut = {}) {
    const points = profile.map(([x, y]) => new THREE.Vector2(x, y));
    return this.add(new THREE.LatheGeometry(points, cut.segments ?? 18), at, { hatch: "round", ...cut });
  }

  /** Part of a turned shell: `from` and `sweep` in radians round the axis, 0 facing the reader. */
  shell(profile: Profile, from: number, sweep: number, at?: Placement, cut: Cut = {}) {
    const points = profile.map(([x, y]) => new THREE.Vector2(x, y));
    return this.add(new THREE.LatheGeometry(points, cut.segments ?? 4, from, sweep), at, { hatch: "round", ...cut });
  }

  ring(r: number, thickness: number, at?: Placement, cut: Cut = {}) {
    return this.add(new THREE.TorusGeometry(r, thickness, cut.rings ?? 8, cut.segments ?? 24, cut.arc), at, cut);
  }

  /** A spar, a rail or a rope between two points. */
  rod(from: Point, to: Point, r: number, cut: Cut & { tip?: number } = {}) {
    const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to), way = b.clone().sub(a), length = way.length();
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize());
    const place = new THREE.Matrix4().compose(a.add(b).multiplyScalar(0.5), turn, new THREE.Vector3(1, 1, 1));
    const geometry = new THREE.CylinderGeometry(cut.tip ?? r, r, length, cut.segments ?? 8);
    return this.add(geometry, place, { hatch: "round", ...cut });
  }

  /** A board sawn to an outline. */
  board(outline: Profile, depth: number, at?: Placement, cut?: Cut) {
    const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
    return this.add(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }), at, cut);
  }

  /** One plank of a bent surface, corner by corner, with the strokes that run on from its neighbours. */
  plank(corners: readonly Point[], strokes: Profile, cut?: Cut) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(corners.flat(), 3));
    g.setAttribute("strokes", new THREE.Float32BufferAttribute(strokes.flat(), 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.computeVertexNormals();
    return this.add(g, {}, cut);
  }

  mesh(material: THREE.Material): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    const set = (name: string, values: number[], size: number) =>
      g.setAttribute(name, new THREE.Float32BufferAttribute(values, size));
    set("position", this.position, 3);
    set("normal", this.normal, 3);
    set("uv", this.uv, 2);
    set("aHatch", this.hatch, 2);
    set("aTint", this.tint, 4);
    set("aMeta", this.meta, 3);
    g.setIndex(this.index);
    const mesh = new THREE.Mesh(g, material);
    mesh.frustumCulled = false;
    return mesh;
  }
}

function strokes(hatch: Hatch, v: THREE.Vector3, n: THREE.Vector3): [across: number, along: number] {
  if (hatch !== "flat") {
    const round = Math.atan2(v.z, v.x) * Math.max(0.05, Math.hypot(v.x, v.z));
    return hatch === "round" ? [v.y, round] : [round, v.y];
  }
  const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
  if (ay > ax && ay > az) return [v.z, v.x];
  if (ax > az) return [v.y * 0.82 + v.z * 0.57, v.z];
  return [v.y, v.x];
}

/** A sheet of drawn ink, for a globe's gores or a picture. */
export function drawnSheet(w: number, h: number, draw: (x: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.anisotropy = 8;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.colorSpace = THREE.NoColorSpace;
  return texture;
}
