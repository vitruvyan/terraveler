/* The theatre: the crew round one lamp, the atlas on its arms, and a story.
 *
 * It is given a Storyboard (lib/crewStory.ts) and plays it line by line. Nothing
 * here knows what the story is about. The component around it
 * (CrewOrrery.tsx) owns the controls; this owns the sheet.
 *
 * A line is said at the table, out on a world, or aboard the vessel inside that
 * world (lib/crewSetting.ts). The way there and back is passage.ts, and what
 * happens aboard is aboard.ts. A vessel that cannot be had costs nothing but
 * herself: the same line is then said in the orrery.
 *
 * A closed case plays to its end and then shows the whole room. A live one has
 * no end: after the latest line it waits there, with the crew's hands still,
 * until tell() brings the next. Once the crew has ruled on the agent's work the
 * agent walks back to its place at the table, and waits there instead. */
import * as THREE from "three";
import { hostOf, vesselOf, type VesselId } from "@/lib/crewSetting";
import { nameIn, secondsFor, type CastId, type Storyboard, type StoryLine } from "@/lib/crewStory";
import type { OrreryAtlas } from "@/lib/orreryAtlas";
import { Aboard, SHIPWRIGHTS } from "./aboard";
import { Balloon, ROOM, type Spot } from "./balloons";
import { Batch, drawnSheet, TINT } from "./carpentry";
import { Figure, TALL, type Pose } from "./company";
import { centreOf, crownOf, overEarth, shoulderOf, skySheet, type Globe, type Ink, type Pens } from "./globes";
import { AGAIN, along, AWAY, between, HATCH, OUTWARD, passage, SECONDS } from "./passage";
import { engraving, Press, shared, type Shot } from "./press";
import { laySheet, SHEET } from "./sheets";
import { FREE_ARM, SCROLL_ARM, socket, WORLDS, type World } from "./worlds";

export interface TheatreState {
  /** -1 before the first line. */
  line: number;
  playing: boolean;
  /** All has been said, and the whole room is shown. In a live story: the agent has gone back to its place. */
  finished: boolean;
  /** Somebody is on the way, so nobody speaks yet: into a vessel, out of one, or across the room. */
  bound: "in" | "out" | "across" | null;
  /** The painted page lies over the scene (PaintedPage.tsx). */
  page: boolean;
  /** The reader has stopped everything on its way. */
  frozen: boolean;
  /** It cuts from line to line: asked to, or because the machine cannot keep up. */
  still: boolean;
}

export interface TheatreOptions {
  canvas: HTMLCanvasElement;
  /** The box the canvas fills; balloons are set over it. */
  stage: HTMLElement;
  /** Labels already in the page, one per realm and one for the free arm. */
  labels: ReadonlyMap<string, HTMLElement>;
  story: Storyboard;
  atlas: OrreryAtlas;
  /** The real picture, if the browser may read it; a drawn one stands in until then. A line may hold another. */
  picture?: string;
  /** Where on Earth the picture ends up: longitude, latitude. A line may name another place. */
  place?: readonly [lon: number, lat: number];
  /** What the crew works in, for the lines that do not say. */
  vessel?: VesselId | null;
  /** The story is still going on: wait at the latest line instead of ending. */
  live?: boolean;
  /** The line to begin at, for a reader who has seen the ones before it. */
  from?: number;
  /** Cut from line to line instead of moving: the reader asked for less motion. */
  still: boolean;
  onChange(state: TheatreState): void;
}

interface Member {
  id: CastId;
  figure: Figure;
  pose: Pose;
  rate: number;
  home: number;
  heading: number;
}

interface Arm {
  id: string;
  world: Omit<World, "build">;
  group: THREE.Group;
  plank: THREE.Group;
  globe?: Globe;
}

/* Where everyone sits, in degrees round the table, and what they do when nobody is talking to them. */
const SEATS: { id: CastId; bearing: number; pose: Pose; rate: number }[] = [
  { id: "editor", bearing: 288, pose: "read", rate: 0.8 },
  { id: "gate", bearing: 220, pose: "weigh", rate: 0.9 },
  { id: "chart", bearing: 324, pose: "write", rate: 1 },
  { id: "reviewer", bearing: 170, pose: "peer", rate: 0.8 },
  { id: "publisher", bearing: 10, pose: "stamp", rate: 0.8 },
  { id: "list", bearing: 128, pose: "read", rate: 0.7 },
];

const DECK = 4.7;
const FLIES = 26; // how far the orrery goes down when it has to be out of sight
const WALK = 0.34; // lengths of the whole walk per second
const HURRY = 1.35; // the camera is on its way to the world too
const OPENING = 2.4; // seconds the whole room is shown before anyone speaks
const REST = 120; // milliseconds between drawings while there is nothing to watch
const BREATH = 0.25; // seconds between turning to someone and speaking
const LINGER = 3; // seconds the crew's last word stays up before the agent goes back to its place
const UNROLL = 3.4; // seconds from standing before the scroll to being inside it
const ROLL = 1.6; // and back out
const SHOWN = 0.3; // how far in the page begins to cover the scene
const SINK = 2.4; // seconds the scaffold takes from one stop of the scroll to the next
const PATIENCE = 4; // seconds to wait for a vessel, before the line is said in the orrery

const rad = (degrees: number) => (degrees * Math.PI) / 180;
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
const toward = (from: number, to: number, k: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * k;
const ease = (dt: number, speed: number) => 1 - Math.exp(-dt * speed);

export class Theatre {
  private readonly press: Press;
  /** The orrery itself, without its worlds: the table, the lamp, the planks and whoever stands there. */
  private readonly room = new THREE.Group();
  private readonly arms: Arm[] = [];
  private readonly cast = new Map<CastId, Member>();
  private readonly guest: Member;
  private readonly picture = new THREE.Group();
  private print!: { texture: THREE.CanvasTexture; ink: Ink };
  /** Pictures that have arrived, by address; null while one is on its way. */
  private readonly prints = new Map<string, HTMLImageElement | null>();
  /** What is drawn on the sheet now. */
  private laid = "";
  private readonly balloon: Balloon;
  private readonly reply: Balloon;

  private lines: readonly StoryLine[];
  /** Is the agent of a live story at work right now? Whoever is not, stands still. */
  private busy = false;
  /** Has the crew ruled on its work, with nothing left in its hands? Then it goes back to its place. */
  private free = false;
  private state: TheatreState = { line: -1, playing: false, finished: false, bound: null, page: false, frozen: false, still: false };
  private spoken: StoryLine | null = null;
  private answered: StoryLine | null = null;
  /** Seconds since the current line began. */
  private held = 0;
  /** Seconds since anything last changed or anybody last had a way to go. */
  private calm = 0;
  private clock = 0;
  /** How far the guest has walked: 0 at the table, 1 out on the world. */
  private walk = 0;
  private walking = false;
  /** The arm the guest walks out on. */
  private road: Arm;
  private guestAt = new THREE.Vector3();
  private pictureBearing = 0;
  private spin = 0;
  private aim = 0;
  private camera: Shot = { x: 0, y: 0, z: 0, w: 30, h: 15, pitch: 0.4, yaw: 0 };
  /** The reader has taken hold of the orrery and is looking around. */
  private looking = false;
  private drag: { x: number; spin: number; hand: number } | null = null;

  private readonly pens: Pens;
  /** The vessels asked for so far: null while one is being built, "lost" if it cannot be had. */
  private readonly vessels = new Map<VesselId, Aboard | "lost" | null>();
  /** The one that the way leads to. */
  private hull: Aboard | null = null;
  /** 0 in the orrery, 1 aboard. */
  private way = 0;
  /** 0 before the scroll, 1 inside it. */
  private opened = 0;
  /** Seconds this line has waited for its vessel. */
  private waited = 0;
  /** The reader has been taken aboard before, and knows the way. */
  private known = false;
  /** The reader has stopped the crew on its way. */
  private frozen = false;
  /** How far the camera has stepped back to show the whole vessel, while the reader turns her. */
  private back = 0;

  private frame = 0;
  private before = 0;
  private pace: number[] = [];
  private stale = true;
  private still: boolean;
  private sharpness = Math.min(window.devicePixelRatio || 1, 2);
  private readonly abort = new AbortController();

  constructor(private readonly options: TheatreOptions) {
    const { canvas, stage, atlas } = options;
    this.still = options.still;
    this.lines = options.story.lines;
    const style = getComputedStyle(stage);
    const token = (name: string) => style.getPropertyValue(name).trim();
    this.press = new Press(canvas, { paper: token("--parchment"), ink: token("--ink") });
    const [r, g, b] = shared.uInk.value.toArray().map((v) => Math.round(v * 255));
    const ink: Ink = (alpha) => `rgba(${r},${g},${b},${alpha})`;
    this.pens = { ink, route: token("--route"), sky: skySheet(token("--parchment")) };

    this.press.scene.add(this.room);
    this.buildTable(atlas.stages);
    for (const realm of atlas.realms) {
      const world = WORLDS[realm.id];
      if (!world) continue;
      const globe = world.build(world.radius, atlas.routes, this.pens);
      this.addArm(realm.id, world, globe.group, globe);
    }
    this.addArm("scroll", SCROLL_ARM, SCROLL_ARM.build(SCROLL_ARM.radius, atlas.routes, this.pens).group);
    const bare = new THREE.Group();
    socket(bare);
    this.addArm("free", FREE_ARM, bare);
    this.road = this.arms[0];

    for (const seat of SEATS) {
      const x = Math.cos(rad(seat.bearing)) * 3.6, z = Math.sin(rad(seat.bearing)) * 3.6;
      this.addMember(seat.id, new Figure(seat.id, seat.id === "editor" ? TINT.indigo : TINT.none), seat, x, z);
    }
    this.guest = this.addMember("guest", new Figure("guest", TINT[options.story.coat ?? "bordeaux"]), { pose: "search", rate: 1 }, 0, DECK);
    this.guest.home = this.guest.heading = 0.5; // thinks aloud to the reader, not to the lamp
    this.buildPicture(ink);
    if (options.picture) this.fetchPrint(options.picture);

    this.balloon = new Balloon(stage, "orr-balloon");
    this.reply = new Balloon(stage, "orr-balloon is-reply");
    this.listen(canvas);
    this.sendForVessel();
    this.spin = this.aim = this.front();
    this.resize();
  }

  /* ------------------------------------------------------------- the controls */

  play() {
    if (this.state.finished && !this.options.live) {
      this.held = OPENING - 0.6; // the room has already been seen
      this.set({ line: -1, finished: false });
    }
    if (this.still && this.state.line < 0) this.held = OPENING; // nothing moves in the opening, so nothing is worth waiting for
    this.lookBack();
    this.set({ playing: true });
  }

  /** Whatever is on its way stops where it is. */
  pause() {
    this.frozen = this.underway;
    this.set({ playing: false });
  }

  /** Go straight to a line and stay on it. The latest line of a live story is where one follows it from. */
  go(line: number) {
    const neighbour = Math.abs(line - this.state.line) === 1, to = clamp(line, 0, this.last);
    this.lookBack();
    this.held = 0;
    this.set({ line: to, playing: !!this.options.live && to === this.last, finished: false }, !neighbour);
  }

  /** Get there at once. False if nobody is on the way anywhere. */
  skip(): boolean {
    if (!this.underway) return false;
    if (!this.ready) this.waited = PATIENCE + 1;
    this.lookBack();
    this.set({}, true);
    return true;
  }

  /** A live story, as it stands now. The reader stays on the line they were on, wherever it is in the new list. */
  tell(lines: readonly StoryLine[], busy: boolean, free: boolean) {
    const { line } = this;
    this.lines = lines;
    this.busy = busy;
    this.free = free;
    this.stale = true;
    this.sendForVessel();
    if (!line) return;
    const same = lines.findIndex((l) => l.id === line.id);
    const after = lines.findIndex((l) => (l.at ?? "") >= (line.at ?? "")); // an old line may have been left out to make room
    const at = same >= 0 ? same : after >= 0 ? after : this.last;
    if (same < 0) this.held = 0; // other words stand there now, and nobody has read them
    // It had been read as free and is not, or there is news in the place of what it had heard.
    const finished = this.state.finished && !(this.home && (!free || same < 0));
    if (at !== this.state.line || finished !== this.state.finished) this.set({ line: at, finished });
  }

  /** Draw only while someone can see it. */
  start() {
    if (this.frame) return;
    this.before = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  resize() {
    const { width, height } = this.options.stage.getBoundingClientRect();
    this.press.size(Math.max(2, width), Math.max(2, height), this.sharpness);
    this.spin = this.aim = this.front();
    this.move(0, true);
    this.camera = this.shot();
    this.draw();
  }

  dispose() {
    this.stop();
    this.abort.abort();
    this.balloon.remove();
    this.reply.remove();
    for (const label of this.options.labels.values()) label.removeAttribute("style"); // the still has no names on it
    this.press.dispose();
  }

  /** `jump`: a jump is a jump, and nobody waits for the walk. */
  private set(change: Partial<Pick<TheatreState, "line" | "playing" | "finished">>, jump = false) {
    const moved = change.line !== undefined && change.line !== this.state.line, before = this.line;
    this.calm = 0;
    this.state = { ...this.state, ...change };
    this.stale = true;
    if (moved) {
      // Patience is spent once, not at every line: until the vessel is there the story goes on in the orrery.
      if (this.needed && this.vessels.get(this.needed) instanceof Aboard) this.waited = 0;
      this.sendForVessel();
      const from = before?.page?.stop, to = this.line?.page?.stop;
      if (from && to && from !== to && !jump && !this.still) this.held = -SINK;
    }
    if (jump) this.arrive();
    else if ((moved || (change.finished && this.home)) && !this.still) {
      // A step of no time: nothing moves, but whoever has a way to go is on it before anyone hears of the new line.
      this.travel(0);
      this.move(0, false);
    }
    this.state.bound = this.bound;
    this.state.page = this.paged;
    this.state.frozen = this.frozen;
    this.state.still = this.still;
    this.options.onChange(this.state);
  }

  private get last() {
    return this.lines.length - 1;
  }

  private get line(): StoryLine | null {
    return this.lines[this.state.line] ?? null;
  }

  /** The line being acted out, or null when the reader sees the whole room. */
  private get scene(): StoryLine | null {
    return this.state.finished || this.looking ? null : this.line;
  }

  /** The agent of a live story is back in its place, or on its way there. */
  private get home() {
    return !!this.options.live && this.state.finished;
  }

  private lookBack() {
    this.frozen = false;
    this.looking = false;
    this.aim = this.front();
    this.hull?.release();
  }

  /* ---------------------------------------------------------------- the clock */

  private readonly tick = (now: number) => {
    const { resting } = this;
    if (resting && now - this.before < REST) {
      this.frame = requestAnimationFrame(this.tick);
      return;
    }
    const real = (now - this.before) / 1000;
    this.before = now;
    const dt = Math.min(0.1, Math.max(0, real));
    if (this.still) {
      this.wait(dt);
      this.turnPage();
      if (this.stale) this.cut();
    } else {
      if (!resting) this.keepPace(real);
      this.step(dt);
      this.draw();
    }
    this.frame = requestAnimationFrame(this.tick);
  };

  /** Everything has been said and nobody is at work: only the lamp moves, and a page left open must not cost a battery. */
  private get resting() {
    const { live } = this.options, { line, busy, drag, still, underway } = this;
    return !!live && !busy && !still && !drag && !underway && !!line && this.state.line === this.last && this.held > secondsFor(line) + 2 && this.calm > 2;
  }

  private step(dt: number) {
    const going = this.frozen ? 0 : dt;
    this.clock += going;
    const k = ease(dt, 2.6);
    this.spin += (this.aim - this.spin) * k;
    this.travel(going);
    this.move(going, false);
    const { berth } = this;
    if (!berth || this.way === 0) { // on the way in the camera leaves from where it was
      const target = this.shot(), by = this.way > AWAY ? 1 : k;
      for (const side of ["x", "y", "z", "w", "h", "pitch", "yaw"] as const) this.camera[side] += (target[side] - this.camera[side]) * by;
    }
    this.back = clamp(this.back + (this.looking ? dt : -dt) / 1.4, 0, 1);
    if (this.bound !== this.state.bound || this.paged !== this.state.page) this.set({});
    this.calm = this.underway ? 0 : this.calm + dt;
    if (!this.underway) this.wait(dt);
    this.turnPage();
  }

  /** A paused line keeps the time it has left: only the breath before it passes by itself. */
  private wait(dt: number) {
    if (this.state.playing || this.held <= BREATH) this.held += dt;
  }

  private turnPage() {
    if (!this.state.playing) return;
    const { line } = this;
    if (this.held <= (line ? secondsFor(line) : OPENING)) return;
    if (this.state.line >= this.last && this.options.live) { // whatever comes next is read at once
      if (line && this.free && !this.home && this.held > secondsFor(line) + LINGER) this.set({ finished: true });
      return;
    }
    this.held = 0;
    if (!line) this.set({ line: clamp(this.options.from ?? 0, 0, this.last) });
    else if (this.state.line < this.last) this.set({ line: this.state.line + 1, finished: false });
    else this.set({ playing: false, finished: true });
  }

  /** One drawing per line: for readers who asked for less motion, and for machines that cannot keep up. */
  private cut() {
    if (this.state.bound) this.set({}); // it was on the way when the machine gave up moving
    this.back = this.looking ? 1 : 0;
    this.arrive();
    if (this.paged !== this.state.page) this.set({});
    this.stale = false;
    this.draw();
  }

  /** A slow machine first loses sharpness, then movement; never the story. */
  private keepPace(real: number) {
    this.pace.push(real);
    if (this.pace.length < 40) return;
    const middle = [...this.pace].sort((a, b) => a - b)[20];
    this.pace = [0];
    if (middle < 0.036) return;
    if (this.sharpness > 1) {
      this.sharpness = Math.max(1, this.sharpness * 0.7);
      this.press.size(this.press.width, this.press.height, this.sharpness);
    } else if (middle > 0.075) {
      this.still = true;
      this.stale = true;
    }
  }

  /* --------------------------------------------------------- the way aboard */

  /** The vessel this line asks for. */
  private get needed(): VesselId | null {
    return this.line && vesselOf(this.line, this.options.vessel ?? null);
  }

  /** The vessel this line is said in; null when it is said in the orrery. */
  private get berth(): VesselId | null {
    const { needed } = this;
    if (!needed || this.state.finished || this.waited > PATIENCE) return null;
    return this.vessels.get(needed) !== "lost" ? needed : null;
  }

  /** The vessel is there to be boarded, or none is needed. */
  private get ready() {
    return !this.berth || this.vessels.get(this.berth) instanceof Aboard;
  }

  /** Somebody is still on the way, so nobody speaks. */
  private get underway() {
    const { berth, hull, way } = this;
    if (this.still) return false;
    if (this.opened !== (this.inside ? 1 : 0)) return true;
    if (this.walking || !berth) return this.walking || way > 0;
    return way < 1 || this.vessels.get(berth) !== hull || !!hull?.walking;
  }

  private get bound(): TheatreState["bound"] {
    const { berth } = this;
    if (!this.underway) return null;
    if (this.inside) return "in";
    if (this.opened > 0) return "out";
    if (berth) return this.way === 1 && this.vessels.get(berth) === this.hull ? "across" : "in";
    return this.way > 0 ? "out" : "across";
  }

  /** This line is said inside the scroll. */
  private get inside() {
    return !!this.line?.page && !this.state.finished;
  }

  private get paged() {
    return this.opened > SHOWN;
  }

  /** The scroll opens once the guest stands before it, and nobody walks away while it is open. */
  private unroll(dt: number) {
    if (!this.inside) this.opened = Math.max(0, this.opened - dt / ROLL);
    else if (this.walk === 1 && this.armOf(this.line) === this.road && Math.abs(this.aim - this.spin) < 6) this.opened = Math.min(1, this.opened + dt / UNROLL);
  }

  /** The next vessel the story needs is fetched and built ahead of its line. */
  private sendForVessel() {
    const { vessel = null, from = 0, atlas } = this.options, at = clamp(this.state.line < 0 ? from : this.state.line, 0, this.last);
    const line = this.lines.slice(at).find((l) => vesselOf(l, vessel)), id = line && vesselOf(line, vessel);
    if (!id || this.vessels.has(id)) return;
    this.vessels.set(id, null);
    const { radius } = this.armOf(line).world;
    SHIPWRIGHTS[id]()
      .then((build) => {
        if (this.abort.signal.aborted) return;
        const hull = new Aboard(id, (interior) => build(interior, atlas.routes, this.pens), radius, this.print.texture, this.options.story.coat);
        this.press.scene.add(hull.vessel.group);
        this.vessels.set(id, hull);
      })
      .catch(() => this.vessels.set(id, "lost"))
      .finally(() => (this.stale = true));
  }

  private armOf(line: StoryLine | null): Arm {
    const id = line?.page ? "scroll" : line?.where?.realm;
    return this.arms.find((arm) => arm.id === id) ?? this.arms[0];
  }

  /** The orrery turns, and brings the world of this line round. */
  private take(arm: Arm) {
    if (arm === this.road) return;
    this.road = arm;
    if (!this.looking) this.aim = this.front();
  }

  private travel(dt: number) {
    this.unroll(dt);
    const { berth } = this, arm = this.armOf(this.line);
    if (this.way === 0 && this.walk === 0) this.take(arm); // back to the table first, then out on the other arm
    const hull = berth && this.vessels.get(berth), boarded = hull instanceof Aboard ? hull : null;
    if (berth && arm === this.road && this.way <= HATCH) this.board(boarded);
    const inward = !!berth && arm === this.road && (this.way <= HATCH || this.hull === boarded);
    if (!inward) {
      if (this.way > 0) this.way = Math.max(0, this.way - (dt * OUTWARD) / this.length);
      return;
    }
    if (!boarded) this.waited += dt;
    if (this.way === 1 || Math.abs(this.aim - this.spin) > 25) return;
    const far = boarded && this.walk === 1 ? 1 : HATCH;
    const before = this.way;
    this.way = Math.max(before, Math.min(far, before + (dt * (this.known ? AGAIN : 1)) / this.length));
    if (this.way === 1) this.known = true;
  }

  /** One vessel at a time: whichever was left is put away. */
  private board(hull: Aboard | null) {
    if (hull !== this.hull && this.hull) this.hull.vessel.group.visible = false;
    this.hull = hull;
  }

  private get length() {
    return this.hull?.vessel.ringed ? SECONDS.ringed : SECONDS.opened;
  }

  /** Everyone and everything to where the line has them, at once. */
  private arrive() {
    const { berth } = this, hull = berth && this.vessels.get(berth), way = hull instanceof Aboard ? 1 : 0;
    this.take(this.armOf(this.line));
    this.spin = this.aim;
    const cut = way !== this.way || this.still || (!!way && hull !== this.hull);
    if (way) this.board(hull as Aboard);
    this.way = way;
    this.opened = this.inside ? 1 : 0;
    this.move(0, true, cut);
    if (cut && !way) this.camera = this.shot();
  }

  /* -------------------------------------------------------------- the staging */

  /** Taller than wide: a phone, or anything shaped like one. */
  private get tall() {
    return this.press.width < this.press.height * 1.05;
  }

  /** Where the world that the story is about faces the reader. */
  private get stand() {
    return this.tall ? 84 : 24;
  }

  /** The turn that brings that world there. */
  private front() {
    const bearing = this.stand - this.road.world.bearing;
    return bearing + 360 * Math.round((this.spin - bearing) / 360);
  }

  /** The whole room. */
  private wide(): Shot {
    const flat = { z: 0, yaw: 0 };
    return this.tall ? { ...flat, x: 0.4, y: -2.4, w: 13, h: 16, pitch: 0.5 } : { ...flat, x: 2.6, y: -1.6, w: 30, h: 15.6, pitch: 0.37 };
  }

  /** A panel holds whoever speaks and whoever is spoken to, or the picture when it is the subject, with air above for the balloon. */
  private shot(): Shot {
    const room = this.wide(), { scene } = this;
    if (!scene || this.berth) return room;
    if (this.inside || this.opened > 0) {
      const { x, z } = this.road.group.position; // up to the roll itself: the page comes down over it
      return { ...room, x, y: 2 - z * Math.tan(room.pitch), w: this.tall ? 5.4 : 9.5, h: this.tall ? 8 : 5.4 };
    }
    const flat = (p: THREE.Vector3, up: number) => ({ x: p.x, y: p.y + up - p.z * Math.tan(room.pitch) });
    const person = (id: CastId) => flat(this.cast.get(id)!.figure.group.position, 1.6);
    const a = person(scene.speaker);
    const shown = scene.picture === "set" || (scene.picture === "guest" && !scene.to); // the picture is the subject
    const b = shown ? flat(this.picture.position, -1) : person(scene.to ?? scene.speaker);
    const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
    return this.tall
      ? { ...room, x, y: y + 1.5, w: clamp(dx + 4.6, 7.2, 15), h: clamp(dy + 8.4, 9.6, 18) }
      : { ...room, x, y: y + 1, w: clamp(dx + 11, 17, 30), h: clamp(dy + 7.2, 8.6, 15.2) };
  }

  /** The orrery as it stands, and everyone in their place, here and aboard. */
  private move(dt: number, snap: boolean, cut = snap) {
    const { berth, hull, way, line } = this, now = passage(way, !!hull?.vessel.ringed);
    this.room.visible = way < 1; // whoever is aboard sees nothing of it
    this.room.position.y = -FLIES * now.cleared;
    for (const arm of this.arms) {
      const { world, group, plank, globe } = arm, a = rad(world.bearing + this.spin);
      group.position.set(Math.cos(a) * world.distance, arm === this.road ? 0 : this.room.position.y, Math.sin(a) * world.distance);
      group.visible = arm === this.road || this.room.visible;
      plank.rotation.y = -a;
      globe?.open(arm === this.road ? now.globe : 0);
      globe?.turn?.(arm === this.road ? now.yaw : 0);
    }
    this.moveCompany(dt, snap, now.down);
    if (!berth || !hull || way === 0) return; // on the way out they stay as they were
    const unseen = way < 0.7;
    hull.move({ line: line!, host: this.host }, dt, snap || unseen, cut || unseen, this.tall);
  }

  private get host(): CastId {
    return hostOf(this.lines, this.state.line, this.options.vessel ?? null);
  }

  /** Round the table: everyone turns to whoever they are talking to, and the picture goes from hand to hand.
   *  `down`: how far the guest has gone into the world it stands on. */
  private moveCompany(dt: number, snap: boolean, down: number) {
    const { scene } = this;
    this.walkGuest(dt, snap);
    this.guest.figure.group.position.y -= down * TALL * 1.05;
    this.guest.figure.group.visible = down < 1;
    const turn = snap ? 1 : ease(dt, 5);
    for (const member of this.cast.values()) {
      const facing = scene && this.partner(member.id, scene);
      let heading = member.home;
      if (facing) {
        const from = member.figure.group.position, to = this.cast.get(facing)!.figure.group.position;
        heading = Math.atan2(to.x - from.x, to.z - from.z);
        const swing = Math.atan2(Math.sin(heading - member.home), Math.cos(heading - member.home));
        if (member !== this.guest) heading = member.home + clamp(swing, -2.2, 2.2); // nobody seated turns right round
      }
      if (!(member === this.guest && this.walking)) member.heading = toward(member.heading, heading, turn);
      member.figure.group.rotation.y = member.heading;
    }
    this.carryPicture(dt, snap);
  }

  private partner(id: CastId, line: StoryLine): CastId | null {
    if (id === line.speaker) return line.to ?? null;
    return id === line.to ? line.speaker : null;
  }

  /** Round the deck, along the arm, and up onto the crown. */
  private walkGuest(dt: number, snap: boolean) {
    const { line, berth } = this, from = this.walk;
    const out = !!berth || this.inside || (line?.guestAt === "world" && !this.home), inside = this.way > HATCH; // whoever comes up comes up on the crown
    const to = inside || this.opened > 0 || (out && this.armOf(line) === this.road) ? 1 : 0;
    const pace = dt * WALK * (berth ? HURRY : 1);
    this.walk = snap || Math.abs(to - from) < 0.004 ? to : from + clamp(to - from, -pace, pace);
    this.walking = this.walk !== from ? !snap : this.walk !== to; // stopped halfway is still on the way

    const { world, group } = this.road, r = world.radius;
    const arm = rad(world.bearing + this.spin), edge = 4.1, land = world.distance - (world.beside?.shore ?? shoulderOf(r));
    const DOWN = 0.3, ACROSS = 0.82, at = new THREE.Vector3();
    if (this.walk < DOWN) {
      const a = toward(rad(this.stand + (this.tall ? -46 : 50)), arm, this.walk / DOWN);
      at.set(Math.cos(a) * edge, 0, Math.sin(a) * edge);
    } else if (this.walk < ACROSS) {
      const d = edge + ((land - edge) * (this.walk - DOWN)) / (ACROSS - DOWN);
      at.set(Math.cos(arm) * d, 0, Math.sin(arm) * d);
    } else {
      const crown = new THREE.Vector3(group.position.x - 0.55, 0, group.position.z + 0.55);
      if (world.beside) crown.set(group.position.x + world.beside.x, 0, group.position.z + world.beside.z);
      at.set(Math.cos(arm) * land, 0, Math.sin(arm) * land).lerp(crown, (this.walk - ACROSS) / (1 - ACROSS));
      const out = Math.hypot(at.x - group.position.x, at.z - group.position.z);
      if (!world.beside) at.y = Math.max(0, centreOf(r) + Math.sqrt(Math.max(0, r * r - out * out)) - 0.04);
    }
    if (this.walking) {
      const dx = at.x - this.guestAt.x, dz = at.z - this.guestAt.z;
      if (Math.hypot(dx, dz) > 1e-4) this.guest.heading = toward(this.guest.heading, Math.atan2(dx, dz), ease(dt, 9));
    }
    this.guestAt = at;
    this.guest.figure.group.position.copy(at);
  }

  private carryPicture(dt: number, snap: boolean) {
    const { line, picture, guest } = this, holder = this.berth ? undefined : line?.picture;
    const laid = 1 - THREE.MathUtils.smoothstep(this.way, 0, 0.17); // on the way out, once the world has closed
    if (line?.picture) this.lay(line);
    picture.visible = !!holder && laid > 0;
    if (!holder || !line) return;
    picture.scale.setScalar(Math.max(0.001, laid));
    if (holder === "guest") {
      const { x, y, z } = guest.figure.group.position;
      picture.position.set(x + Math.sin(guest.heading) * 0.95, y + 1.55, z + Math.cos(guest.heading) * 0.95);
      picture.rotation.set(-0.9, toward(guest.heading, 0, 0.45), 0, "YXZ"); // held so that the reader sees it too
      this.pictureBearing = Math.atan2(z, x);
    } else if (holder === "set") {
      const { id, world, group } = this.road, r = world.radius;
      const place = id === "earth" ? (line.where ? line.where.at : this.options.place) : null;
      if (place) picture.position.copy(overEarth(place, r + 0.5)).setY(picture.position.y + centreOf(r)); // over the very place
      else picture.position.set(0.75, crownOf(r) + 0.75, 0.2); // over the world, where a place has no position we can draw
      picture.position.add(group.position);
      picture.rotation.set(-0.35, 0.1, 0, "YXZ");
    } else {
      const { x, z } = this.cast.get(holder)!.figure.group.position; // slides round the table to the next pair of hands
      this.pictureBearing = toward(this.pictureBearing, Math.atan2(z, x), snap ? 1 : ease(dt, 3));
      picture.position.set(Math.cos(this.pictureBearing) * 2.25, 1.26, Math.sin(this.pictureBearing) * 2.25);
      picture.rotation.set(-1.45, 0, 0, "YXZ");
    }
  }

  /* -------------------------------------------------------------- the drawing */

  private draw() {
    if (this.opened === 1) { // the page covers everything, and has its own way of showing who speaks
      this.letter(null);
      this.placeLabels(); // or a link nobody can see could still be reached with the keyboard
      return;
    }
    const { scene, guest, hull, way, road } = this, { live } = this.options, speaking = !!scene && this.speaking;
    const carrying = this.picture.visible && this.line?.picture === "guest";
    // The latest line of a live story stays up after it has been said, and then nobody is talking.
    const said = live && !!scene && this.held > secondsFor(scene);
    const busy = (id: CastId) => !live || (id === "guest" && this.busy);
    for (const member of way > AWAY ? [] : this.cast.values()) {
      // In a closed case the room is at work. In a live one, hands that move while nothing happens would be a lie.
      let pose = busy(member.id) ? member.pose : "idle";
      if (scene?.speaker === member.id && speaking && !said) pose = "talk";
      else if (scene?.to === member.id || (member === guest && this.walk < 0.9)) pose = "idle";
      let phase = (this.clock * 3.1 + 7) * member.rate;
      if (member === guest && (carrying || this.walking)) {
        pose = carrying ? "carry" : "walk";
        phase = this.walking ? this.clock * 8 : 0;
      }
      member.figure.pose(pose, phase);
    }
    shared.uTime.value = this.clock;
    shared.uLamp.value.w = 1.12 + 0.02 * Math.sin(this.clock * 7) * Math.sin(this.clock * 2.3);
    const { x, y, z } = guest.figure.group.position, now = passage(way, !!hull?.vessel.ringed);
    shared.uLantern.value[0].set(x + 0.25, y + 2, z + 0.9, 0.8 * (1 - now.down));
    this.press.night.value = now.night;
    shared.uFar.value = 0;
    const { radius } = road.world, centre = road.group.position.clone().setY(centreOf(radius));
    const world: Shot = {
      x: centre.x, y: centre.y + radius * 0.22, z: centre.z, w: radius * (this.tall ? 2.7 : 3.4), h: radius * 3.1, pitch: 0.26, yaw: 0,
    };
    let shot = this.camera;
    if (hull) {
      const { whole, inside } = hull.shots(centre);
      if (way) shot = along(way, shot, world, { whole, inside: between(inside, whole, this.back) });
      if (this.berth) hull.pose(this.line!, speaking && !said, busy, this.clock);
      hull.draw(way, centre, this.clock);
      if (way) hull.weigh(shot, this.press);
    } else if (way) shot = along(way, shot, world);
    this.press.frame(shot, THREE.MathUtils.smoothstep(way, 0, HATCH));
    this.press.draw();
    this.letter(speaking ? scene : null);
    this.placeLabels();
  }

  /** Nobody speaks on the way: the balloon waits until the guest has arrived. */
  private get speaking() {
    return !this.underway && (this.held > BREATH || this.still || !this.state.playing);
  }

  private letter(line: StoryLine | null) {
    const previous = line ? this.lines[this.state.line - 1] : undefined;
    const answered = !this.tall && previous && previous.speaker === line?.to ? previous : null;
    if (line !== this.spoken) this.fill(this.balloon, (this.spoken = line));
    if (answered !== this.answered) this.fill(this.reply, (this.answered = answered));
    if (!line) return;
    const seat = this.balloon.seat(this.press, this.headOf(line.speaker), line.to ? this.headOf(line.to) : null, []);
    if (!answered) return;
    this.reply.seat(this.press, this.headOf(answered.speaker), this.headOf(line.speaker), [seat]);
    this.reply.show(this.reply.strain <= ROOM);
  }

  private fill(balloon: Balloon, line: StoryLine | null) {
    if (line) balloon.say(nameIn(this.options.story, line.speaker), line.words);
    else balloon.hide();
  }

  private headOf(id: CastId): Spot {
    if (this.way === 1 && this.hull) return this.press.project(this.hull.headOf(id));
    const { x, y, z } = this.cast.get(id)!.figure.group.position;
    return this.press.project(new THREE.Vector3(x, y + TALL, z));
  }

  /** The worlds are named while nobody is speaking or walking, where there is room for a name. */
  private placeLabels() {
    for (const { id, world, group } of this.arms) {
      const label = this.options.labels.get(id);
      if (!label) continue;
      const below = id === "free" || world.beside ? -0.7 : centreOf(world.radius) - world.radius;
      const p = this.press.project(new THREE.Vector3(group.position.x, below, group.position.z));
      const w = label.offsetWidth, h = label.offsetHeight, x = p.x - w / 2, y = Math.min(p.y + 6, this.press.height - h - 8);
      const inside = x > 4 && x + w < this.press.width - 4 && p.y - 30 < this.press.height;
      const clear = !this.tall || group.position.z > 0; // on a tall sheet the far worlds stand behind the table
      const fits = !this.scene && this.way === 0 && this.opened === 0 && !this.walking && inside && clear;
      label.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
      label.style.visibility = fits ? "visible" : "hidden";
    }
  }

  /* ------------------------------------------------------------- the building */

  private addMember(id: CastId, figure: Figure, { pose, rate }: { pose: Pose; rate: number }, x: number, z: number) {
    const home = Math.atan2(-x, -z), member: Member = { id, figure, pose, rate, home, heading: home };
    figure.group.position.set(x, 0, z);
    this.room.add(figure.group);
    this.cast.set(id, member);
    return member;
  }

  /** A brass plank an agent can walk, with a rail either side. */
  private addArm(id: string, world: Omit<World, "build">, group: THREE.Group, globe?: Globe) {
    const plank = new THREE.Group(), b = new Batch(), brass = { tint: TINT.brass };
    const from = 4.55, to = world.distance - (world.beside?.shore ?? shoulderOf(world.radius)) - 0.03, length = to - from; // or it would show inside
    b.box(length, 0.14, 0.62, { x: (from + to) / 2, y: -0.09 }, { ...brass, bias: 0.05 });
    for (const s of [-0.31, 0.31]) b.rod([from, -0.19, s], [to, -0.19, s], 0.05, brass);
    for (let i = 1; i < length / 0.8; i++) b.box(0.03, 0.01, 0.6, { x: from + i * 0.8 }, { bias: -0.6 });
    plank.add(b.mesh(engraving()));
    this.press.scene.add(group);
    this.room.add(plank);
    this.arms.push({ id, world, group, plank, globe });
  }

  private buildTable(stages: number) {
    const b = new Batch(), brass = { tint: TINT.brass }, TAU = Math.PI * 2;
    const around = (n: number, place: (c: number, s: number, a: number, i: number) => void) => {
      for (let i = 0; i < n; i++) place(Math.cos((i / n) * TAU), Math.sin((i / n) * TAU), (i / n) * TAU, i);
    };
    // the deck, and the column it stands on
    b.lathe([[0, -0.14], [DECK, -0.14], [DECK, 0], [0, 0]], {}, { segments: 72, bias: 0.02, hatch: "flat" });
    for (const r of [1.6, 3, 4.35]) b.ring(r, 0.018, { y: 0.01, rx: Math.PI / 2 }, { segments: 72, rings: 4, bias: -0.4 });
    b.lathe(
      [
        [1.2, -16], [1.2, -9], [1.5, -8.6], [1.2, -8.2], [0.85, -6.6], [1, -4.9], [1.5, -3.8], [1.1, -3],
        [1.3, -2.2], [3.2, -1.15], [4.3, -0.75], [4.75, -0.6], [4.75, -0.14],
      ],
      {},
      { segments: 72, bias: -0.04 },
    );
    // the great wheel: one tooth for every published stage
    const rim = { ...brass, segments: 96, hatch: "flat" } as const;
    b.lathe([[5.3, -0.62], [5.95, -0.62], [5.95, -0.36], [5.3, -0.36], [5.3, -0.62]], {}, rim);
    around(8, (c, s) => b.rod([c * 4.5, -0.6, s * 4.5], [c * 5.4, -0.5, s * 5.4], 0.06, brass));
    around(stages, (c, s, a) => b.box(0.16, 0.2, 0.042, { x: c * 6, y: -0.49, z: s * 6, ry: -a }, { ...brass, id: 0.5 }));
    // the round table, and the papers on it
    b.lathe([[1.75, 1.06], [2.7, 1.06], [2.7, 1.16], [1.75, 1.16], [1.75, 1.06]], {}, { segments: 64, bias: 0.06, hatch: "flat" });
    b.lathe([[2.55, 0.8], [2.55, 1.06]], {}, { segments: 64 });
    around(10, (c, s) => b.cylinder(0.06, 0.05, 1.06, { x: c * 2.4, y: 0.53, z: s * 2.4 }, { segments: 8 }));
    around(22, (_c, _s, a, i) => {
      const jitter = Math.sin(i * 12.9898) * 0.5 + 0.5, r = 2 + jitter * 0.4, at = a + jitter * 0.2;
      const place = { x: Math.cos(at) * r, y: 1.175 + jitter * 0.02, z: Math.sin(at) * r, ry: jitter * 17 };
      b.box(0.34, 0.012, 0.24, place, { tint: TINT.paper, bias: 0.2 });
    });
    // the lamp
    b.lathe(
      [
        [0, 0], [0.95, 0], [0.9, 0.14], [0.34, 0.3], [0.2, 0.8], [0.32, 1.2], [0.2, 1.6], [0.24, 2.2],
        [0.6, 2.45], [0.55, 2.6], [0.3, 2.66],
      ],
      {},
      { ...brass, segments: 32 },
    );
    b.lathe([[0.32, 3.66], [0.42, 3.7], [0.3, 3.85], [0.1, 3.95], [0.06, 4.15], [0, 4.2]], {}, { ...brass, segments: 24 });
    this.room.add(b.mesh(engraving()));
    const flame = new Batch();
    flame.lathe(
      [[0, 2.62], [0.34, 2.66], [0.56, 2.95], [0.58, 3.25], [0.44, 3.55], [0.3, 3.68], [0, 3.7]],
      {},
      { segments: 32, tint: TINT.lamp },
    );
    this.room.add(flame.mesh(engraving({ glow: true })));
  }

  /** The sheet that goes from hand to hand. */
  private buildPicture(ink: Ink) {
    this.print = { texture: drawnSheet(SHEET.w, SHEET.h, () => {}), ink };
    const b = new Batch();
    b.add(new THREE.PlaneGeometry(1.15, 0.8), {}, { bias: 0.7 });
    this.picture.add(b.mesh(engraving({ map: this.print.texture, mapInk: 0.5 })));
    this.picture.visible = false;
    this.press.scene.add(this.picture);
  }

  /** What this line holds: a written page, the real picture, or a sketch until the real one arrives. */
  private lay(line: StoryLine) {
    const url = line.sheet ? (line.sheet.kind === "picture" ? line.sheet.url : undefined) : this.options.picture;
    if (url) this.fetchPrint(url);
    const real = url ? this.prints.get(url) : null;
    const now = line.sheet?.kind === "page" ? "page" : real ? url! : "sketch";
    if (now === this.laid) return;
    this.laid = now;
    laySheet((this.print.texture.image as HTMLCanvasElement).getContext("2d")!, this.print.ink, now === "page" ? "page" : (real ?? "sketch"));
    this.print.texture.needsUpdate = true;
  }

  private fetchPrint(url: string) {
    if (this.prints.has(url)) return;
    this.prints.set(url, null);
    const real = new Image();
    real.crossOrigin = "anonymous";
    real.addEventListener("load", () => {
      this.prints.set(url, real);
      this.stale = true;
    }, { signal: this.abort.signal });
    real.src = url;
  }

  /** Taking hold of the orrery turns it, and stops the story where it is. */
  private listen(canvas: HTMLCanvasElement) {
    const { signal } = this.abort;
    canvas.addEventListener("pointerdown", (e) => {
      this.drag = { x: e.clientX, spin: this.spin, hand: this.hull?.hand ?? 0 };
      canvas.setPointerCapture(e.pointerId);
    }, { signal });
    canvas.addEventListener("pointermove", (e) => {
      if (!this.drag) return;
      const moved = e.clientX - this.drag.x;
      if ((!this.looking && Math.abs(moved) < 6) || (this.way > 0 && this.way < 1)) return;
      if (!this.looking) {
        this.looking = true;
        this.set({ playing: false });
      }
      if (this.way) this.hull?.turn(this.drag.hand + moved * 0.006);
      else this.spin = this.aim = this.drag.spin - moved * 0.22;
      this.stale = true;
    }, { signal });
    for (const end of ["pointerup", "pointercancel"] as const) {
      canvas.addEventListener(end, () => (this.drag = null), { signal });
    }
  }
}
