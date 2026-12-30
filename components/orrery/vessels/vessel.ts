/* What the scene asks of a vessel.
 *
 * Every world carries one, and the crew works aboard her: the same seven, each at a post
 * of its own. Places are given as if her floor were unrolled: x along it, y the height of
 * the deck, z towards the reader, with the saw's cut at z = 0. On a ship that is where
 * things are; on a wheel the floor is a ring, and "up" points to the hub. */
import type * as THREE from "three";
import type { CastId } from "@/lib/crewStory";
import type { RouteStop } from "@/lib/orreryAtlas";
import type { Pose } from "../company";
import type { Pens } from "../globes";
import type { Interior } from "../press";

export interface Place {
  x: number;
  y: number;
  z: number;
}

/** A piece of her section to show. */
export interface View {
  x: number;
  y: number;
  w: number;
  h: number;
  yaw?: number;
  pitch?: number;
}

export interface Post {
  /** The lamp that lights it. */
  room: number;
  at: Place;
  /** Where its holder looks when at work: 0 is towards the reader. */
  facing: number;
  pose: Pose;
  /** Where a visitor stands to talk. */
  visitor: number;
  view: View;
}

export interface Floor {
  /** Where something that stands at a place is on the section, and how far it leans, with `foot` brought to the bottom. */
  stand(at: Place, foot: number): { x: number; y: number; lean: number };
  /** From one x to another, the short way. */
  across(from: number, to: number): number;
  /** On foot from one place to another: every corner of the way, and the end. */
  way(from: Place, to: Place): Place[];
}

export interface Vessel {
  group: THREE.Group;
  /** What the lamps and the crew are fixed to: the vessel, or on a wheel the part that turns. */
  frame: THREE.Group;
  posts: Record<CastId, Post>;
  floor: Floor;
  /** What sits at the centre of the world that holds her, and how far she reaches from it. */
  centre: readonly [x: number, y: number];
  reach: number;
  whole: View;
  /** The globe cuts her off where it ends, as it does a sea. */
  contained?: boolean;
  /** Her world has no shell: its rings become her rim, and she turns (passage.ts). */
  ringed?: boolean;
  /** 0 shut, 1 sawn open. */
  open(k: number): void;
  /** Her small life: a sea that rolls. */
  live?(clock: number): void;
}

/** `routes` and `pens`: for whatever aboard carries the atlas. */
export type Shipwright = (interior: Interior, routes: readonly RouteStop[][], pens: Pens) => Vessel;

/** Decks one above the other, and one ladder through them all. */
export function decks(ladder: Omit<Place, "y">): Floor {
  return {
    stand: ({ x, y }) => ({ x, y, lean: 0 }),
    across: (from, to) => to - from,
    way: (from, to) => (from.y === to.y ? [to] : [{ ...ladder, y: from.y }, { ...ladder, y: to.y }, to]),
  };
}

/** One floor that comes back to where it began. */
export function rim(radius: number): Floor {
  const round = 2 * Math.PI * radius;
  const across = (from: number, to: number) => to - from - round * Math.round((to - from) / round);
  return {
    stand({ x, y }, foot) {
      const lean = (x - foot) / radius;
      return { x: Math.sin(lean) * (radius - y), y: -Math.cos(lean) * (radius - y), lean };
    },
    across,
    way: (from, to) => [{ ...to, x: from.x + across(from.x, to.x) }],
  };
}
