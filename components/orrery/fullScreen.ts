"use client";

import { useCallback, useEffect, useState, type RefObject } from "react";

/* The scene over the whole screen.
 *
 * Where the browser can give an element the screen, it does. Where it cannot
 * (Safari on an iPhone keeps that for video), the scene takes the whole window
 * instead, in the browser's top layer: a fixed box would not do, because the
 * page puts everything it holds in a stacking order of its own
 * (.tp-page > * in app/globals.css) and the header would lie across it. */

/** What the scene has: the whole screen, or the whole of the window. */
export type Full = "screen" | "window" | null;

export function useFullScreen(ref: RefObject<HTMLElement | null>): [Full, () => void] {
  const [full, setFull] = useState<Full>(null);

  // The reader may also leave with the browser's own key or gesture, so the browser is asked and not remembered.
  useEffect(() => {
    const change = () => setFull((now) => (document.fullscreenElement === ref.current ? "screen" : now === "screen" ? null : now));
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, [ref]);

  useEffect(() => {
    const el = ref.current;
    if (full !== "window" || !el) return;
    el.setAttribute("popover", "manual");
    el.showPopover?.();
    const leave = (e: KeyboardEvent) => { if (e.key === "Escape") setFull(null); };
    document.addEventListener("keydown", leave);
    // What lies under the scene cannot be seen, so neither the keyboard nor a screen reader goes there.
    const covered: HTMLElement[] = [];
    for (let at: HTMLElement = el; at !== document.body && at.parentElement; at = at.parentElement) {
      for (const beside of at.parentElement.children) {
        if (beside === at || !(beside instanceof HTMLElement) || beside.inert) continue;
        beside.inert = true;
        covered.push(beside);
      }
    }
    return () => {
      document.removeEventListener("keydown", leave);
      for (const one of covered) one.inert = false;
      el.hidePopover?.();
      el.removeAttribute("popover");
    };
  }, [full, ref]);

  const toggle = useCallback(async () => {
    if (full === "window") return setFull(null);
    try {
      if (full) return await document.exitFullscreen();
      if (!document.fullscreenEnabled) throw new Error("no full screen here");
      await ref.current!.requestFullscreen();
    } catch {
      setFull(full ? null : "window");
    }
  }, [full, ref]);

  return [full, toggle];
}
