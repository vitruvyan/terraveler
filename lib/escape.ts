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
 * when it closes; Escape closes the last one to have joined, which is the one
 * on top in every arrangement this site has. */

type Entry = { close: () => void };

const stack: Entry[] = [];
let listening = false;

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== "Escape" || e.defaultPrevented) return;
  const top = stack[stack.length - 1];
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

/** While `open`, Escape calls `onEscape` — unless something opened later is
 *  still open above it. The callback may change between renders; the stack
 *  position does not. */
export function useEscape(open: boolean, onEscape: (() => void) | undefined) {
  const latest = useRef(onEscape);
  latest.current = onEscape;

  useEffect(() => {
    if (!open || !latest.current) return;
    const entry: Entry = { close: () => latest.current?.() };
    push(entry);
    return () => remove(entry);
  }, [open]);
}

/** For tests: how many surfaces are listening. */
export function escapeDepth(): number {
  return stack.length;
}
