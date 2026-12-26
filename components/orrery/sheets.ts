/* What the crew hand each other, drawn on one small sheet: the picture an agent
 * found, a sketch while that picture is on its way, or the page of a source. */
import type { Ink } from "./worlds";

export const SHEET = { w: 320, h: 224 };

type Sheet = "page" | "sketch" | HTMLImageElement;

export function laySheet(x: CanvasRenderingContext2D, ink: Ink, sheet: Sheet) {
  x.save();
  x.fillStyle = "rgb(250,240,214)";
  x.fillRect(0, 0, SHEET.w, SHEET.h);
  if (sheet === "page") page(x, ink);
  else if (sheet === "sketch") sketch(x, ink);
  else print(x, sheet);
  x.restore();
}

/** The whole sheet is covered, as by a plate cut to its mount. */
function print(x: CanvasRenderingContext2D, picture: HTMLImageElement) {
  const { w: W, h: H } = SHEET, scale = Math.max(W / picture.naturalWidth, H / picture.naturalHeight);
  const w = picture.naturalWidth * scale, h = picture.naturalHeight * scale;
  x.drawImage(picture, (W - w) / 2, (H - h) / 2, w, h);
}

/** A coast that belongs to nowhere. */
function sketch(x: CanvasRenderingContext2D, ink: Ink) {
  const { w: W, h: H } = SHEET;
  x.beginPath();
  x.moveTo(120, 0);
  x.bezierCurveTo(90, 60, 190, 70, 150, 120);
  x.bezierCurveTo(110, 160, 190, 170, 170, H);
  x.lineTo(0, H);
  x.lineTo(0, 0);
  x.fillStyle = "rgb(214,180,128)";
  x.fill();
  x.lineWidth = 6;
  x.strokeStyle = ink(1);
  x.stroke();
  frame(x, ink);
}

/** An open book with one passage marked. No words: what the passage says is for the atlas to print. */
function page(x: CanvasRenderingContext2D, ink: Ink) {
  const { w: W, h: H } = SHEET, middle = W / 2, top = 34, leading = 17;
  x.lineCap = "round";
  for (const [left, right] of [[26, middle - 20], [middle + 20, W - 26]]) {
    for (let i = 0; i < 10; i++) {
      const marked = left > middle && i >= 3 && i <= 5, y = top + i * leading;
      x.strokeStyle = ink(marked ? 1 : 0.55);
      x.lineWidth = marked ? 7 : 4;
      x.beginPath();
      x.moveTo(left + (i % 5 === 0 ? 14 : 0), y);
      x.lineTo(right - (i % 5 === 4 ? 46 : (i * 7) % 11), y);
      x.stroke();
    }
  }
  x.strokeStyle = ink(1);
  x.lineWidth = 3;
  x.beginPath();
  x.moveTo(middle, 9);
  x.lineTo(middle, H - 9);
  x.stroke();
  frame(x, ink);
}

function frame(x: CanvasRenderingContext2D, ink: Ink) {
  x.strokeStyle = ink(1);
  x.lineWidth = 2.5;
  x.strokeRect(9, 9, SHEET.w - 18, SHEET.h - 18);
}
