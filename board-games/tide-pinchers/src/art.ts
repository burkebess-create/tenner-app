// Everything is drawn with canvas paths, so the game ships no image files.
import { KINDS } from "./rules.ts";

type Ctx = CanvasRenderingContext2D;
export const INK = "#0b1b33";
export const SEAT_COLORS = ["#ff6b4a", "#a77bff", "#ffc53d", "#3fc7e8"];
export const FONT = '"Trebuchet MS", Roboto, system-ui, sans-serif';

export function text(
  c: Ctx, s: string, x: number, y: number, size: number,
  color = "#fff", align: CanvasTextAlign = "center", weight = 800,
): void {
  c.font = `${weight} ${size}px ${FONT}`;
  c.textAlign = align;
  c.textBaseline = "middle";
  c.fillStyle = color;
  c.fillText(s, x, y);
}

export function pill(c: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string): void {
  c.beginPath();
  c.roundRect(x - w / 2, y - h / 2, w, h, r);
  c.fillStyle = fill;
  c.fill();
}

export function loot(c: Ctx, kind: number, x: number, y: number, r: number, alpha = 1): void {
  c.save();
  c.globalAlpha *= alpha;
  c.translate(x, y);
  c.scale(r, r);
  c.lineWidth = 0.09;
  c.lineJoin = "round";
  c.strokeStyle = INK;
  c.fillStyle = KINDS[kind].color;
  const seal = () => { c.fill(); c.stroke(); };
  c.beginPath();
  if (kind === 0) {
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5 - Math.PI / 2;
      const d = i % 2 ? 0.45 : 1;
      c.lineTo(Math.cos(a) * d, Math.sin(a) * d);
    }
    c.closePath();
    seal();
    c.fillStyle = "#fff8";
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5 - Math.PI / 2;
      c.beginPath();
      c.arc(Math.cos(a) * 0.42, Math.sin(a) * 0.42, 0.09, 0, 7);
      c.fill();
    }
  } else if (kind === 1) {
    c.moveTo(-0.22, 0.85);
    c.lineTo(-0.95, -0.1);
    for (let i = 0; i < 5; i++) {
      const a = Math.PI + (i * Math.PI) / 5;
      const b = a + Math.PI / 5;
      c.quadraticCurveTo(
        Math.cos((a + b) / 2) * 1.2, Math.sin((a + b) / 2) * 1.1 - 0.1,
        Math.cos(b) * 0.95, Math.sin(b) * 0.85 - 0.1);
    }
    c.lineTo(0.22, 0.85);
    c.closePath();
    seal();
    c.lineWidth = 0.06;
    for (const dx of [-0.5, 0, 0.5]) {
      c.beginPath();
      c.moveTo(dx * 0.25, 0.7);
      c.lineTo(dx, -0.6);
      c.stroke();
    }
  } else if (kind === 2) {
    c.moveTo(-0.75, -0.45);
    c.lineTo(0.15, -0.9);
    c.lineTo(0.9, -0.2);
    c.lineTo(0.55, 0.75);
    c.lineTo(-0.6, 0.7);
    c.closePath();
    seal();
    c.beginPath();
    c.moveTo(-0.45, -0.3);
    c.lineTo(0.1, -0.58);
    c.lineTo(-0.35, 0.3);
    c.fillStyle = "#fff9";
    c.fill();
  } else if (kind === 3) {
    c.arc(0, 0, 0.9, 0, 7);
    seal();
    c.lineWidth = 0.06;
    for (let i = 0; i < 5; i++) {
      c.save();
      c.rotate((i * Math.PI * 2) / 5);
      c.beginPath();
      c.ellipse(0, -0.42, 0.13, 0.32, 0, 0, 7);
      c.stroke();
      c.restore();
    }
  } else if (kind === 4) {
    c.arc(0, 0, 0.78, 0, 7);
    seal();
    c.beginPath();
    c.arc(-0.25, -0.28, 0.22, 0, 7);
    c.fillStyle = "#fff";
    c.fill();
  } else {
    c.arc(0, 0.25, 0.65, 0, 7);
    c.arc(0, 0.25, 0.4, 0, 7, true);
    c.fill("evenodd");
    c.beginPath();
    c.arc(0, 0.25, 0.65, 0, 7);
    c.stroke();
    c.beginPath();
    c.arc(0, 0.25, 0.4, 0, 7);
    c.stroke();
    c.beginPath();
    c.moveTo(-0.38, -0.75);
    c.lineTo(0.38, -0.75);
    c.lineTo(0, -0.2);
    c.closePath();
    c.fillStyle = "#ff5d7d";
    seal();
  }
  c.restore();
}

export function wave(c: Ctx, x: number, y: number, r: number, fill: string): void {
  c.save();
  c.translate(x, y);
  c.scale(r, r);
  c.beginPath();
  c.moveTo(-1, 0.7);
  c.bezierCurveTo(-0.8, -0.8, 0.5, -1.2, 0.85, -0.25);
  c.bezierCurveTo(0.4, -0.55, 0, -0.1, 0.35, 0.25);
  c.bezierCurveTo(0.55, 0.45, 0.8, 0.45, 1, 0.4);
  c.lineTo(1, 0.7);
  c.closePath();
  c.fillStyle = fill;
  c.fill();
  c.restore();
}

/** A hermit crab. `mood`: 0 calm, 1 excited, -1 washed out. */
export function crab(c: Ctx, x: number, y: number, r: number, color: string, t: number, mood = 0): void {
  c.save();
  c.translate(x, y + (mood > 0 ? Math.abs(Math.sin(t * 9)) * -0.16 * r : 0));
  c.scale(r, r);
  c.lineWidth = 0.08;
  c.lineCap = "round";
  c.strokeStyle = INK;
  const snap = mood > 0 ? 0.3 + Math.sin(t * 14) * 0.25 : 0.25;
  for (const s of [-1, 1]) {
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(s * 0.95, 0.05);
    c.arc(s * 0.95, 0.05, 0.34, -Math.PI / 2 + snap, Math.PI * 1.5 - snap);
    c.closePath();
    c.fill();
    c.stroke();
    for (const k of [0.35, 0.65]) {
      c.beginPath();
      c.moveTo(s * k, 0.55);
      c.lineTo(s * (k + 0.2), 0.88);
      c.stroke();
    }
  }
  c.fillStyle = "#f2dcc0";
  c.beginPath();
  c.arc(0, -0.25, 0.68, 0, 7);
  c.fill();
  c.stroke();
  c.beginPath();
  for (let a = 0; a < 11; a += 0.3) {
    c.lineTo(Math.cos(a) * a * 0.05, -0.32 + Math.sin(a) * a * 0.05);
  }
  c.stroke();
  c.fillStyle = color;
  c.beginPath();
  c.ellipse(0, 0.35, 0.72, 0.38, 0, 0, 7);
  c.fill();
  c.stroke();
  for (const s of [-0.26, 0.26]) {
    c.fillStyle = "#fff";
    c.beginPath();
    c.arc(s, 0.22, 0.17, 0, 7);
    c.fill();
    c.stroke();
    c.fillStyle = INK;
    c.beginPath();
    if (mood < 0) c.fillRect(s - 0.11, 0.19, 0.22, 0.06);
    else c.arc(s, 0.22 + (Math.sin(t * 0.7) > 0.97 ? 0.05 : 0), 0.08, 0, 7);
    c.fill();
  }
  c.restore();
}

export function background(w: number, h: number): HTMLCanvasElement {
  const el = document.createElement("canvas");
  el.width = w;
  el.height = h;
  const c = el.getContext("2d")!;
  const sand = c.createRadialGradient(w / 2, h / 2, 200, w / 2, h / 2, w * 0.62);
  sand.addColorStop(0, "#56618f");
  sand.addColorStop(1, "#262f57");
  c.fillStyle = sand;
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < 1500; i++) {
    c.fillStyle = i % 3 ? "#ffffff12" : "#0a103018";
    c.beginPath();
    c.arc(Math.random() * w, Math.random() * h, 1 + Math.random() * 2.2, 0, 7);
    c.fill();
  }
  for (const [grow, color] of [[40, "#7f88b0"], [18, "#1c6f8c"], [0, "#0f4668"]] as const) {
    c.beginPath();
    c.ellipse(w / 2, h / 2, 490 + grow, 222 + grow * 0.8, 0, 0, 7);
    c.fillStyle = color;
    c.fill();
  }
  return el;
}
