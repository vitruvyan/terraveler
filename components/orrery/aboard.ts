/* The crew aboard: the same seven, at work in a vessel that one of the worlds holds.
 *
 * The theatre (theatre.ts) decides what is said and when; this stages it inside. The
 * crew stay in their rooms and the guest goes from one to the next, on foot, by the
 * ladder or round the rim. Places are the vessel's own (vessels/vessel.ts). */
import * as THREE from "three";
import type { CastId, Storyboard, StoryLine } from "@/lib/crewStory";
import type { VesselId } from "@/lib/crewSetting";
import { Batch, TINT } from "./carpentry";
import { Figure, type Pose } from "./company";
import { passage } from "./passage";
import { Interior, shared, type Press, type Shot, type Surface } from "./press";
import type { Place, Post, Shipwright, Vessel, View } from "./vessels/vessel";

/** Each is fetched when a story is about to need it. */
export const SHIPWRIGHTS: Record<VesselId, () => Promise<Shipwright>> = {
  ship: () => import("./vessels/ship").then((m) => m.ship),
  rocket: () => import("./vessels/rocket").then((m) => m.rocket),
  wheel: () => import("./vessels/wheel").then((m) => m.wheel),
};

/** What the theatre says is going on. */
export interface Scene {
  line: StoryLine;
  /** Whose room the guest is in. */
  host: CastId;
}

interface Hand {
  figure: Figure;
  post: Post;
  /** Where they are standing, in the vessel's own places. */
  at: Place;
  heading: number;
  rate: number;
}

const ORIGIN: Place = { x: 0, y: 0, z: 0 };
const TALL = 1.95;
const WALK = 3.6; // units a second, on foot
const LONGEST = 2.6; // seconds the longest way through the vessel takes
const SHEET = { w: 0.95, h: 0.66, up: 1.12, out: 0.7 };

const { clamp, lerp, smoothstep } = THREE.MathUtils;
const toward = (from: number, to: number, k: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * k;
const ease = (dt: number, speed: number) => 1 - Math.exp(-dt * speed);

export class Aboard {
  readonly vessel: Vessel;
  /** On the way from one room to another. */
  walking = false;
  private readonly interior = new Interior();
  private readonly crew = new Map<CastId, Hand>();
  private readonly guest: Hand;
  private readonly sheet: THREE.Mesh;
  private sheetAt: Place | null = null;
  /** Corners still ahead of the guest. */
  private path: Place[] = [];
  private pace = WALK;
  private host: CastId = "guest";
  /** What a wheel has at its foot. */
  private foot = 0;
  private view: Required<View> = { x: 0, y: 0, w: 1, h: 1, yaw: 0, pitch: 0 };
  /** How far the reader has turned her by hand, and how far that hand has got to. */
  private turned = 0;
  hand = 0;
  private readonly scale: number;
  /** The lamp that lights the guest, and what it carries: whichever room they are in. */
  private readonly near = { value: 0 };

  constructor(
    readonly id: VesselId,
    build: (interior: Interior) => Vessel,
    /** The globe that holds her. */
    radius: number,
    print: THREE.Texture,
    guestCoat: NonNullable<Storyboard["coat"]> = "bordeaux",
  ) {
    const { interior } = this, vessel = (this.vessel = build(interior));
    this.scale = (radius * (vessel.ringed ? 1 : 0.965)) / vessel.reach;
    vessel.group.scale.setScalar(this.scale);
    if (vessel.contained) interior.uniforms.uBall.value.set(...vessel.centre, 0, (radius * 0.985) / this.scale);

    Object.entries(vessel.posts).forEach(([key, post], i) => {
      const id = key as CastId, coat = id === "guest" ? TINT[guestCoat] : id === "editor" ? TINT.indigo : TINT.none;
      const cutter = (surface?: Surface) => (id === "guest" ? this.roving(surface) : interior.engraving({ ...surface, room: post.room }));
      const figure = new Figure(id, coat, cutter);
      figure.group.scale.setScalar(1);
      figure.group.rotation.order = "ZYX"; // turned to someone first, then leaning with the floor
      vessel.frame.add(figure.group);
      this.crew.set(id, { figure, post, at: post.at, heading: post.facing, rate: 0.8 + (i % 3) * 0.12 });
    });
    this.guest = this.crew.get("guest")!;

    const b = new Batch();
    b.add(new THREE.PlaneGeometry(SHEET.w, SHEET.h), {}, { bias: 0.7 });
    this.sheet = b.mesh(this.roving({ map: print, mapInk: 0.5 }));
    this.sheet.rotation.order = "ZYX";
    vessel.frame.add(this.sheet);
    vessel.group.visible = false;
  }

  private roving(surface?: Surface) {
    const material = this.interior.engraving({ ...surface, room: 0 });
    material.uniforms.uRoom = this.near;
    return material;
  }

  /* -------------------------------------------------------------- the staging */

  /** Everyone to where the line has them. `snap`: at once, for whatever the reader has not seen happen. `cut`: the
   *  camera too. */
  move({ line, host }: Scene, dt: number, snap: boolean, cut: boolean, tall: boolean) {
    this.walk(host, dt, snap);
    const turn = snap ? 1 : ease(dt, 5);
    for (const [id, hand] of this.crew) {
      if (hand === this.guest && this.walking) continue;
      hand.heading = toward(hand.heading, this.facing(id, hand, line), turn);
    }
    this.carry(line, dt, snap);
    const k = cut ? 1 : ease(dt, 2.6), { view, foot } = this.frame(line, host, tall);
    for (const side of ["x", "y", "w", "h", "yaw", "pitch"] as const) this.view[side] = lerp(this.view[side], view[side], k);
    this.foot += this.vessel.floor.across(this.foot, foot) * k;
    this.turned += (this.hand - this.turned) * (cut ? 1 : ease(dt, 8));
  }

  /** Three quarters to the reader, whoever they turn to: a figure in profile has no face and no tool. */
  private facing(id: CastId, { at, post }: Hand, line: StoryLine): number {
    const other = id === line.speaker ? line.to : id === line.to ? line.speaker : undefined;
    if (other) return Math.atan2(this.vessel.floor.across(at.x, this.crew.get(other)!.at.x), 1.2);
    return id === "guest" && (id === line.speaker || this.host !== "guest") ? 0.4 : post.facing;
  }

  private walk(host: CastId, dt: number, snap: boolean) {
    const { guest, vessel } = this, { floor, posts } = vessel, there = posts[host];
    const goal: Place = host === "guest" ? there.at : { ...there.at, x: there.visitor };
    if (snap) {
      guest.at = goal;
      this.path = [];
    } else if (host !== this.host) {
      this.path = floor.way(guest.at, goal);
      let long = 0, from = guest.at;
      for (const to of this.path) {
        long += distance(from, to);
        from = to;
      }
      this.pace = Math.max(WALK, long / LONGEST);
    }
    this.host = host;
    let left = dt * this.pace;
    this.walking = this.path.length > 0;
    while (this.path.length && left > 0) {
      const from = guest.at, to = this.path[0], far = distance(from, to), step = far > left ? left / far : 1;
      guest.at = { x: lerp(from.x, to.x, step), y: lerp(from.y, to.y, step), z: lerp(from.z, to.z, step) };
      const climbing = Math.abs(to.y - from.y) > 0.01;
      if (climbing || Math.abs(to.x - from.x) > 0.05) {
        const heading = climbing ? Math.PI : Math.atan2(to.x - from.x, 0.25);
        guest.heading = toward(guest.heading, heading, ease(dt, 10));
      }
      left -= far;
      if (step === 1) this.path.shift();
    }
  }

  /** What is being talked about goes from hand to hand, held so that the reader sees it too. */
  private carry(line: StoryLine, dt: number, snap: boolean) {
    const holder = line.picture && line.picture !== "set" ? this.crew.get(line.picture)! : null;
    this.sheet.visible = !!holder;
    if (!holder) {
      this.sheetAt = null;
      return;
    }
    const { at, heading } = holder, { floor } = this.vessel;
    const goal = { x: at.x + Math.sin(heading) * SHEET.out, y: at.y + SHEET.up, z: at.z + Math.max(0.3, Math.cos(heading) * SHEET.out) };
    const from = this.sheetAt ?? goal, k = snap || (holder === this.guest && this.walking) ? 1 : ease(dt, 4);
    this.sheetAt = { x: from.x + floor.across(from.x, goal.x) * k, y: lerp(from.y, goal.y, k), z: lerp(from.z, goal.z, k) };
    const { x, y, lean } = floor.stand(this.sheetAt, 0);
    this.sheet.position.set(x, y, this.sheetAt.z);
    this.sheet.rotation.set(-0.3, heading * 0.5, lean);
  }

  /** One room when they are together, both rooms when they are not, with air above for the balloon. */
  private frame(line: StoryLine, host: CastId, tall: boolean): { view: Required<View>; foot: number } {
    const { posts, floor } = this.vessel;
    const roomOf = (id: CastId) => (id === "guest" ? host : id);
    const room = roomOf(line.speaker), other = line.to ? roomOf(line.to) : room;
    const whole = (view: View): Required<View> => ({ yaw: 0, pitch: 0.1, ...view });
    if (room === other) {
      const { view, at, visitor } = posts[room], close = tall ? 0.64 : 1; // on a narrow sheet, the people and not the room
      const people = room === "guest" ? at.x : (at.x + visitor) / 2;
      const x = tall ? lerp(view.x, people, 0.9) : view.x, { x: u, y: v } = floor.stand({ x, y: view.y, z: 0 }, x);
      return { view: whole({ ...view, x: u, y: v, w: view.w * close, h: view.h * close }), foot: x };
    }
    const a = posts[room], b = posts[other], foot = a.at.x + floor.across(a.at.x, b.at.x) / 2;
    const ends = [floor.stand(a.at, foot), floor.stand(b.at, foot)], low = Math.min(ends[0].y, ends[1].y, floor.stand({ ...a.at, x: foot }, foot).y);
    const high = Math.max(ends[0].y, ends[1].y), [va, vb] = [whole(a.view), whole(b.view)];
    return {
      view: {
        x: (ends[0].x + ends[1].x) / 2,
        y: (low + high) / 2 + 1.6,
        w: Math.abs(ends[0].x - ends[1].x) + (tall ? 3.4 : 6),
        h: high - low + 4.6,
        yaw: (va.yaw + vb.yaw) / 2,
        pitch: (va.pitch + vb.pitch) / 2,
      },
      foot,
    };
  }

  /* -------------------------------------------------------------- the drawing */

  /** The two frames the camera needs: all of her, and the room in hand. */
  shots(centre: THREE.Vector3): { whole: Shot; inside: Shot } {
    const { centre: [cx, cy], whole, ringed } = this.vessel, s = this.scale;
    const place = ({ x, y, w, h, yaw = 0, pitch = 0.1 }: View): Shot => ({
      x: centre.x + (x - cx) * s, y: centre.y + (y - cy) * s, z: centre.z, w: w * s, h: h * s, yaw, pitch,
    });
    return { whole: place({ ...whole, yaw: (whole.yaw ?? 0) + (ringed ? 0 : -this.turned) }), inside: place(this.view) };
  }

  /** The reader's hand on her: a wheel turns, and a ship or a rocket shows a little more of one side. */
  turn(by: number) {
    this.hand = this.vessel.ringed ? by : clamp(by, -0.35, 0.35);
  }

  /** Lets go of her: she comes back the short way. */
  release() {
    this.hand = 0;
    this.turned = Math.atan2(Math.sin(this.turned), Math.cos(this.turned));
  }

  /** `speaking`: is the line being said now? `busy`: who is at work while nobody is talking to them? */
  pose(line: StoryLine, speaking: boolean, busy: (id: CastId) => boolean, clock: number) {
    for (const [id, hand] of this.crew) {
      const { figure, post, at, heading, rate } = hand, holds = line.picture === id;
      const away = hand === this.guest && this.host !== "guest";
      let pose: Pose = busy(id) && !away ? post.pose : "idle", phase = (clock * 3.1 + 7) * rate;
      if (id === line.speaker && speaking) pose = "talk";
      else if (id === line.to || id === line.speaker) pose = "idle";
      if (holds) {
        pose = id === "guest" ? "carry" : "read";
        if (id === "guest" || !speaking) phase = 0;
      }
      if (hand === this.guest && this.walking) {
        pose = holds ? "carry" : "walk";
        phase = clock * 8;
      }
      figure.pose(pose, phase);
      const { x, y, lean } = this.vessel.floor.stand(at, 0);
      figure.group.position.set(x, y, at.z);
      figure.group.rotation.set(0, heading, lean);
    }
  }

  /** Her place in the world that holds her, how far she is open, and her lamps. */
  draw(way: number, centre: THREE.Vector3, clock: number) {
    const { group, frame, centre: [cx, cy], floor, ringed } = this.vessel, { uniforms } = this.interior, now = passage(way, !!ringed);
    group.visible = now.seen;
    if (!now.seen) return;
    group.position.set(centre.x - cx * this.scale, centre.y - cy * this.scale, centre.z);
    group.rotation.y = now.yaw;
    if (ringed) frame.rotation.z = floor.stand(ORIGIN, this.foot).lean + now.spin + this.turned;
    this.vessel.open(now.vessel);
    this.vessel.live?.(clock);
    this.interior.follow(frame);
    uniforms.uSweep.value = now.drawn;
    uniforms.uRooms.value.forEach((lamp, room) => {
      const flicker = 1 + 0.02 * Math.sin(clock * 7 + room * 2) * Math.sin(clock * 2.3 + room);
      lamp.w = now.lamp(room) * flicker;
    });
    const { at } = this.guest, { x, y } = floor.stand({ ...at, y: at.y + 1.65 }, 0);
    uniforms.uGuest.value.set(x, y, at.z + 0.45, 0.7 * now.lantern);
    this.near.value = this.roomAt(at);
  }

  private roomAt(at: Place): number {
    const { posts, floor } = this.vessel, far = (p: Post) => Math.abs(p.at.y - at.y) * 10 + Math.abs(floor.across(at.x, p.at.x));
    return Object.values(posts).reduce((a, b) => (far(b) < far(a) ? b : a)).room;
  }

  /** Seen whole she is small: fewer lines and more lamp, or her rooms would close up into black. */
  weigh(shot: Shot, press: Press) {
    const pixels = this.scale / Math.max(shot.w / press.width, shot.h / press.height);
    shared.uFar.value = 1 - smoothstep(pixels, 34, 82);
  }

  headOf(id: CastId): THREE.Vector3 {
    return this.crew.get(id)!.figure.group.localToWorld(new THREE.Vector3(0, TALL, 0));
  }
}

const distance = (a: Place, b: Place) => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
