import type { ReactNode } from "react";
import { outline } from "@/components/orrery/balloons";
import "./engraving.css";

export type Sheet = readonly [width: number, height: number];

/** The balloons are drawn in the sheet's own units, and set in rem so that they grow with the reader's type. */
const rem = (units: number) => `${units / 16}rem`;

/** What somebody says in one of the crew's engravings. */
export default function Balloon({ sheet, box: [x, y, w, h], tail, who, children }: {
  sheet: Sheet;
  box: readonly [x: number, y: number, width: number, height: number];
  /** Where its tail points: the head of whoever speaks. */
  tail: readonly [x: number, y: number];
  who: string;
  children: ReactNode;
}) {
  return (
    <div className="cx-balloon" style={{ left: `${(100 * x) / sheet[0]}%`, top: `${(100 * y) / sheet[1]}%`, width: rem(w), height: rem(h) }}>
      <svg aria-hidden="true" viewBox={`0 0 ${w} ${h}`}><path d={outline(w, h, tail[0] - x, tail[1] - y)} /></svg>
      <p><b>{who}</b>{children}</p>
    </div>
  );
}
