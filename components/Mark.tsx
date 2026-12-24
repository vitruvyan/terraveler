import type React from "react";
import { MARK_DISPLAY, MARK_SMALL } from "./markPaths";

/** Orbis, the mark of the atlas: the medieval T-O map, the world as a disc
 *  whose three lands are parted by a T of sea. The T is the name's initial,
 *  and flared it reads as a lighthouse too. It is one ink and takes it from
 *  the register it stands in, so no register needs a cut of its own.
 *
 *  Both cuts are in the drawing and the stylesheet shows one (app/brand.css):
 *  the display cut, with the ocean ring, from 32px up; the small cut below,
 *  where the ring and the sea would close. Pass `cut` only where the size is fixed and known.
 *
 *  It is a brand asset, not an icon: it never stands in for a control. The
 *  geometry comes from art/orbis.py. */
export default function Mark({ cut, className, style }: { cut?: "display" | "small"; className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className ? `brand-mark ${className}` : "brand-mark"} data-cut={cut} style={style} viewBox="0 0 256 256" aria-hidden="true" focusable="false">
      <path className="bm-display" fillRule="evenodd" d={MARK_DISPLAY} />
      <path className="bm-small" d={MARK_SMALL} />
    </svg>
  );
}
