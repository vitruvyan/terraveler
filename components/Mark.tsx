import type React from "react";
import { MARK_DISPLAY, MARK_SMALL, MARK_SUN } from "./markPaths";

/** Sun Rose, the mark of the atlas: a sun at the heart of a compass rose,
 *  drawn the way a chart shades one. It is one ink and takes it from the
 *  register it stands in, so no register needs a cut of its own.
 *
 *  Both cuts are in the drawing and the stylesheet shows one (app/brand.css):
 *  the display cut from 32px up, the small cut below, where half a point is a
 *  hair. Pass `cut` only where the size is fixed and known.
 *
 *  It is a brand asset, not an icon: it never stands in for a control. The
 *  geometry comes from art/sun-rose.py. */
export default function Mark({ cut, className, style }: { cut?: "display" | "small"; className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className ? `brand-mark ${className}` : "brand-mark"} data-cut={cut} style={style} viewBox="0 0 256 256" aria-hidden="true" focusable="false">
      <circle cx={MARK_SUN.cx} cy={MARK_SUN.cy} r={MARK_SUN.r} />
      <path className="bm-display" d={MARK_DISPLAY} />
      <path className="bm-small" d={MARK_SMALL} />
    </svg>
  );
}
