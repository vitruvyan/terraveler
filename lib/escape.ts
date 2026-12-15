"use client";

import { useEffect, useRef } from "react";

/* ESCAPE CLOSES THE TOP-MOST THING, AND ONLY THAT.
 *
 * Every popover used to add its own keydown listener, so one Escape reached
 * all of them at once: with the lightbox open over the log, both shut, and the
 * reader lost the panel they were going back to. Some surfaces had no listener
 * at all — the lens panel, the voyage switcher, Pigafetta — so Escape did
 * nothing exactly where a reader most expects it to.
 *
 * One listener, one stack. A surface joins the stack when it opens and leaves
 * when it closes; Escape closes the one on top.
 *
 * "On top" is the layer first and the order of opening second. Opening order
 * alone was not enough: a docked Pigafetta stands above every panel, so a log
 * opened after it sat underneath and still took the Escape meant for the
 * dock. A surface that floats above others says so with its layer, the same
 * ranking its z-index already states: panels 0, the docked assistant 1,
 * menus, lightboxes and the welcome invitation 2. */

type Entry = { close: () => void; layer: number };

const stack: Entry[] = [];
let listening = false;

/** The surface Escape reaches: the highest layer, and on that layer the one
 *  opened last. */
export function topOf<T extends { layer: number }>(entries: readonly T[]): T | undefined {
  let top: T | undefined;
  for (const entry of entries) if (!top || entry.layer >= top.layer) top = entry;
  return top;
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== "Escape" || e.defaultPrevented) return;
  const top = topOf(stack);
  if (!top) return;
  e.preventDefault();
  top.close();
}

function push(entry: Entry) {
  stack.push(entry);
  if (!listening && typeof document !== "undefined") {
    document.addEventListener("keydown", onKeyDown);
    listening = true;
  }
}

function remove(entry: Entry) {
  const i = stack.lastIndexOf(entry);
  if (i >= 0) stack.splice(i, 1);
  if (stack.length === 0 && listening) {
    document.removeEventListener("keydown", onKeyDown);
    listening = false;
  }
}

/** While `open`, Escape calls `onEscape` — unless something on a higher layer,
 *  or opened later on the same layer, is still open above it. The callback may
 *  change between renders; the stack position does not. */
export function useEscape(open: boolean, onEscape: (() => void) | undefined, layer = 0) {
  const latest = useRef(onEscape);
  latest.current = onEscape;

  useEffect(() => {
    if (!open || !latest.current) return;
    const entry: Entry = { close: () => latest.current?.(), layer };
    push(entry);
    return () => remove(entry);
  }, [open, layer]);
}

/** For tests: how many surfaces are listening. */
export function escapeDepth(): number {
  return stack.length;
}
