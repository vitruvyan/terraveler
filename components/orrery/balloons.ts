/* Speech balloons: cut by hand, one shape, with the tail drawn to the speaker.
 * They are DOM over the canvas, as markers are over a map, because type set in
 * a texture is type nobody can read. */

export interface Spot {
  x: number;
  y: number;
}
type Box = readonly [left: number, top: number, right: number, bottom: number];

export class Balloon {
  /** How badly the last seat fitted. Above ROOM something is covered. */
  strain = 0;
  private readonly root = document.createElement("div");
  private readonly name = document.createElement("b");
  private readonly words = document.createElement("span");
  private readonly svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  private readonly outline = document.createElementNS("http://www.w3.org/2000/svg", "path");

  constructor(host: HTMLElement, className: string) {
    this.root.className = className;
    this.root.hidden = true;
    this.root.setAttribute("aria-hidden", "true"); // the page carries the same words as text
    const text = document.createElement("p");
    text.append(this.name, this.words);
    this.svg.append(this.outline);
    this.root.append(this.svg, text);
    host.append(this.root);
  }

  say(name: string, words: string) {
    this.name.textContent = name;
    this.words.textContent = words;
    this.root.hidden = false;
  }

  hide() {
    this.root.hidden = true;
  }

  show(visible: boolean) {
    this.root.style.visibility = visible ? "" : "hidden";
  }

  /** Above the speaker and leaning away from the listener; never over a head, never over another balloon. */
  seat(sheet: { width: number; height: number }, speaker: Spot, listener: Spot | null, taken: readonly Box[]): Box {
    const w = this.root.offsetWidth, h = this.root.offsetHeight;
    const lean = listener ? (speaker.x < listener.x ? -1 : 1) : speaker.x > sheet.width / 2 ? -1 : 1;
    const heads = [speaker, ...(listener ? [listener] : [])].map((p): Box => [p.x - 26, p.y - 14, p.x + 26, p.y + 64]);
    let best: Box = [0, 0, w, h];
    this.strain = Infinity;
    for (const side of [lean, 0, -lean]) {
      for (const lift of [34, 60, 95, 135, 10, -h - 190]) {
        const wish = speaker.y - h - lift;
        const x = clamp(speaker.x - w / 2 + side * w * 0.55, EDGE, sheet.width - w - EDGE);
        const y = clamp(wish, EDGE, sheet.height - h - EDGE);
        const box: Box = [x, y, x + w, y + h];
        let strain = Math.abs(lift - 34) * 0.4 + (side === lean ? 0 : 26) + Math.abs(wish - y) * 0.5;
        for (const head of heads) if (overlap(box, head, 0)) strain += 420;
        for (const other of taken) if (overlap(box, other, 8)) strain += 800;
        if (strain < this.strain) {
          this.strain = strain;
          best = box;
        }
      }
    }
    this.root.style.transform = `translate(${best[0].toFixed(1)}px,${best[1].toFixed(1)}px)`;
    this.svg.setAttribute("width", String(w));
    this.svg.setAttribute("height", String(h));
    this.outline.setAttribute("d", outline(w, h, speaker.x - best[0], speaker.y - best[1] - 4));
    return best;
  }

  remove() {
    this.root.remove();
  }
}

/** Above this a second balloon is not worth its place. */
export const ROOM = 300;
const EDGE = 10;

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

function overlap(a: Box, b: Box, margin: number): boolean {
  return a[0] < b[2] + margin && a[2] > b[0] - margin && a[1] < b[3] + margin && a[3] > b[1] - margin;
}

/** An uneven oblong w by h, with its tail reaching for (tx, ty). */
export function outline(w: number, h: number, tx: number, ty: number): string {
  const POINTS = 44, SQUARENESS = 2 / 4.2, REACH = 92, MOUTH = 12;
  const bulge = (v: number) => Math.sign(v) * Math.abs(v) ** SQUARENESS;
  const rim = Array.from({ length: POINTS }, (_, i): Spot => {
    const a = (i / POINTS) * Math.PI * 2, hand = 1 + 0.011 * Math.sin(i * 2.3) + 0.009 * Math.sin(i * 5.1);
    return { x: (w / 2) * (1 + bulge(Math.cos(a)) * hand), y: (h / 2) * (1 + bulge(Math.sin(a)) * hand) };
  });
  let at = 0, near = Infinity;
  rim.forEach((p, i) => {
    const d = Math.hypot(p.x - tx, p.y - ty);
    if (d < near) [near, at] = [d, i];
  });
  const root = rim[at];
  if (near > REACH) {
    tx = root.x + ((tx - root.x) * REACH) / near;
    ty = root.y + ((ty - root.y) * REACH) / near;
  }
  const lip = (step: number): Spot => {
    const p = rim[(at + step + POINTS) % POINTS], k = MOUTH / Math.hypot(p.x - root.x, p.y - root.y);
    return { x: root.x + (p.x - root.x) * k, y: root.y + (p.y - root.y) * k };
  };
  const a = lip(-1), b = lip(1), bend = (tx - (a.x + b.x) / 2) * 0.14;
  const pt = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  const round = Array.from({ length: POINTS - 1 }, (_, i) => rim[(at + i + 1) % POINTS]);
  return (
    `M${pt(b.x, b.y)}` +
    round.map((p) => `L${pt(p.x, p.y)}`).join("") +
    `L${pt(a.x, a.y)}` +
    `Q${pt((a.x + tx) / 2 + bend, (a.y + ty) / 2)} ${pt(tx, ty)}` +
    `Q${pt((b.x + tx) / 2 + bend, (b.y + ty) / 2)} ${pt(b.x, b.y)}Z`
  );
}
