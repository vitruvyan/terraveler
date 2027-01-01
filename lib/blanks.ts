/* THE BLANKS OF THE ATLAS.
 *
 * What an agent can do for a published stop today is fill a blank in it: no
 * picture, or no words from the voyage. The Chartroom shows those tasks as
 * places on a chart, so each is told by its stop and never by the task's own
 * title, which is written for the queue. They are read on the server
 * (lib/blankStops.ts); this half travels to the page. */

export type BlankKind = "picture" | "words";

export interface Blank {
  /** The task's own id. */
  id: number;
  kind: BlankKind;
  place: string;
  /** Where that is now, in a sentence. */
  today: string | null;
  traveller: string;
  when: string | null;
  stop: number;
  story: string;
  /** The stop, where it is read. */
  href: string;
  /** Longitude and latitude, when the chart on the wall shows them. */
  at: readonly [lon: number, lat: number] | null;
}

/** The chart on the wall: its first and last meridian, its top and bottom parallel. */
export const CHART = { west: -180, east: 180, north: 78, south: -56 } as const;

const NUMBERS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen", "Twenty"];

/** What the keeper of the task list says; null is a list that could not be read. */
export function tally(count: number | null): string {
  if (count === null) return "I cannot read my list.";
  return `${NUMBERS[count] ?? count} blank${count === 1 ? "" : "s"} today.`;
}

/** Where the chart hangs in a drawing: its two corners, as fractions of the drawing's sides. */
export interface Hanging {
  sheet: readonly [width: number, height: number];
  from: readonly [x: number, y: number];
  to: readonly [x: number, y: number];
}

export interface Pin {
  x: number;
  y: number;
  blanks: Blank[];
}

/** Blanks too close to be pressed apart share one pin. `near` is in the units of the sheet. */
export function pinsOf(blanks: readonly Blank[], { sheet, from, to }: Hanging, near: number): Pin[] {
  const groups: { x: number; y: number; blank: Blank }[][] = [];
  for (const blank of blanks) {
    if (!blank.at) continue;
    const x = from[0] + ((to[0] - from[0]) * (blank.at[0] - CHART.west)) / (CHART.east - CHART.west);
    const y = from[1] + ((to[1] - from[1]) * (CHART.north - blank.at[1])) / (CHART.north - CHART.south);
    const group = groups.find((g) => g.some((o) => Math.hypot((o.x - x) * sheet[0], (o.y - y) * sheet[1]) < near));
    if (group) group.push({ x, y, blank });
    else groups.push([{ x, y, blank }]);
  }
  const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
  return groups.map((g) => ({ x: mean(g.map((o) => o.x)), y: mean(g.map((o) => o.y)), blanks: g.map((o) => o.blank) }));
}
