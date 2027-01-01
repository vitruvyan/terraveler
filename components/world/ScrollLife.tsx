"use client";

import { useEffect, useRef, useState } from "react";
import { useEscape } from "@/lib/escape";
import type { ScrollData } from "@/lib/paintedMap";
import type { Panel, ScrollHandle } from "./mountScroll";

/** Starts the roll (mountScroll.ts) and puts what it opens on the site's one Escape stack. Draws nothing. */
export default function ScrollLife({ data }: { data: ScrollData }) {
  const life = useRef<ScrollHandle | null>(null);
  const [open, setOpen] = useState<Record<Panel, boolean>>({ figure: false, ribbon: false, road: false });

  useEffect(() => {
    const page = document.querySelector<HTMLElement>(".pw");
    if (!page) return;
    let left = false;
    import("./mountScroll").then(({ mountScroll }) => {
      if (!left) life.current = mountScroll(page, data, (panel, on) => setOpen((o) => (o[panel] === on ? o : { ...o, [panel]: on })));
    });
    return () => { left = true; life.current?.destroy(); life.current = null; };
  }, [data]);

  useEscape(open.road, () => life.current?.close("road"), 1);
  useEscape(open.ribbon, () => life.current?.close("ribbon"));
  useEscape(open.figure, () => life.current?.close("figure"));
  return null;
}
