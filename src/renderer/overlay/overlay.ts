// Draws Aether's temporary marks: thin champagne circles, soft underlines, quiet arrows,
// and the optional gold ring that follows the cursor while Aether is active.
import { aether } from '../shared/bridge';
import type { Annotation } from '../../shared/types';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const g = canvas.getContext('2d')!;
const GOLD = '201, 184, 150';
const DRAW_MS = 420;
const HOLD_MS = 1300;
const FADE_MS = 420;

interface Mark {
  shape: Annotation;
  born: number;
}

let marks: Mark[] = [];
let ring = { x: 0, y: 0, tx: 0, ty: 0, alpha: 0, target: 0 };
let running = false;

function resize() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(innerWidth * dpr);
  canvas.height = Math.round(innerHeight * dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener('resize', resize);
resize();

const easeOut = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

function alphaFor(age: number): number {
  if (age < DRAW_MS) return easeOut(age / 200);
  if (age < DRAW_MS + HOLD_MS) return 1;
  return 1 - easeOut((age - DRAW_MS - HOLD_MS) / FADE_MS);
}

function label(text: string, x: number, y: number, a: number) {
  g.font = '500 12px "SF Pro Text", "Inter", "Segoe UI Variable Text", "Segoe UI", sans-serif';
  const w = g.measureText(text).width + 16;
  const h = 22;
  const lx = Math.min(innerWidth - w - 8, Math.max(8, x - w / 2));
  const ly = Math.min(innerHeight - h - 8, Math.max(8, y));
  g.fillStyle = `rgba(18, 18, 18, ${0.88 * a})`;
  g.strokeStyle = `rgba(${GOLD}, ${0.35 * a})`;
  g.lineWidth = 1;
  g.beginPath();
  g.roundRect(lx, ly, w, h, 6);
  g.fill();
  g.stroke();
  g.fillStyle = `rgba(236, 233, 227, ${0.92 * a})`;
  g.textBaseline = 'middle';
  g.fillText(text, lx + 8, ly + h / 2 + 0.5);
}

function drawMark(m: Mark, now: number): boolean {
  const age = now - m.born;
  if (age > DRAW_MS + HOLD_MS + FADE_MS) return false;
  const p = easeOut(age / DRAW_MS);
  const a = alphaFor(age);
  const s = m.shape;
  g.save();
  g.lineCap = 'round';
  g.shadowColor = `rgba(${GOLD}, ${0.35 * a})`;
  g.shadowBlur = 8;
  g.strokeStyle = `rgba(${GOLD}, ${0.95 * a})`;
  g.lineWidth = 1.5;
  if (s.kind === 'circle') {
    const start = -Math.PI / 2 - 0.4;
    g.beginPath();
    g.arc(s.x, s.y, s.r, start, start + Math.PI * 2 * p);
    g.stroke();
    if (s.label) label(s.label, s.x, s.y + s.r + 10, a * p);
  } else if (s.kind === 'box') {
    // A soft rounded outline, drawn around the element like a pen tracing it.
    const pad = 6;
    const w = s.w + pad * 2;
    const h = s.h + pad * 2;
    const rad = Math.min(12, h / 2);
    const perim = 2 * (w + h);
    g.setLineDash([perim * p, perim]);
    g.beginPath();
    g.roundRect(s.x - w / 2, s.y - h / 2, w, h, rad);
    g.stroke();
    g.setLineDash([]);
    if (s.label) label(s.label, s.x, s.y + h / 2 + 8, a * p);
  } else if (s.kind === 'underline') {
    const x0 = s.x - s.w / 2;
    g.beginPath();
    g.moveTo(x0, s.y);
    g.lineTo(x0 + s.w * p, s.y);
    g.stroke();
    if (s.label) label(s.label, s.x, s.y + 10, a * p);
  } else {
    const ex = s.x + (s.x2 - s.x) * p;
    const ey = s.y + (s.y2 - s.y) * p;
    g.beginPath();
    g.moveTo(s.x, s.y);
    g.lineTo(ex, ey);
    g.stroke();
    if (p > 0.7) {
      const ang = Math.atan2(s.y2 - s.y, s.x2 - s.x);
      const head = 9 * easeOut((p - 0.7) / 0.3);
      g.beginPath();
      g.moveTo(ex - head * Math.cos(ang - 0.45), ey - head * Math.sin(ang - 0.45));
      g.lineTo(ex, ey);
      g.lineTo(ex - head * Math.cos(ang + 0.45), ey - head * Math.sin(ang + 0.45));
      g.stroke();
    }
    if (s.label) label(s.label, s.x, s.y - 32, a * p);
  }
  g.restore();
  return true;
}

function drawRing() {
  ring.alpha += (ring.target - ring.alpha) * 0.12;
  if (ring.alpha < 0.01) return;
  // The ring sits exactly on the pointer: any lag reads as sluggishness.
  ring.x = ring.tx;
  ring.y = ring.ty;
  g.save();
  g.strokeStyle = `rgba(${GOLD}, ${0.55 * ring.alpha})`;
  g.lineWidth = 1.25;
  g.beginPath();
  g.arc(ring.x, ring.y, 17, 0, Math.PI * 2);
  g.stroke();
  g.restore();
}

function frame(now: number) {
  g.clearRect(0, 0, innerWidth, innerHeight);
  marks = marks.filter((m) => drawMark(m, now));
  drawRing();
  if (marks.length || ring.alpha > 0.01 || ring.target > 0) requestAnimationFrame(frame);
  else running = false;
}

function kick() {
  if (!running) {
    running = true;
    requestAnimationFrame(frame);
  }
}

aether.onAnnotate((shapes) => {
  const now = performance.now();
  // Staggered by 90 ms so several marks read as a sequence, not a burst.
  marks.push(...shapes.map((shape, i) => ({ shape, born: now + i * 90 })));
  kick();
});

aether.onCursor((c) => {
  if (c.visible && ring.target === 0) {
    ring.x = c.x;
    ring.y = c.y;
  }
  ring.tx = c.x;
  ring.ty = c.y;
  ring.target = c.visible ? 1 : 0;
  kick();
});
