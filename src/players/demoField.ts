import type { GameView } from '../types';
import { ballX } from '../lib/format';
import type { Player } from './types';

/**
 * Demo-mode "video": canvas-drawn broadcast-angle field graphics (no footage, no marks).
 * Ported from the Control Room mockup. One shared rAF loop drives every demo tile.
 */

export interface FieldState {
  game: GameView | null;
  inBreak: boolean;
  seed: number;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const easeInOut = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const rnd = (s: number) => {
  const x = Math.sin(s * 127.1) * 43758.5453;
  return x - Math.floor(x);
};

function drawAd(c: CanvasRenderingContext2D, W: number, H: number, T: number, seed: number) {
  // Abstract colour fields — never an ad, never a brand.
  const k = T / 2600 + seed;
  const hue = (seed * 80 + Math.floor(k) * 67) % 360;
  c.fillStyle = `hsl(${hue} 35% 22%)`;
  c.fillRect(0, 0, W, H);
  for (let i = 0; i < 4; i++) {
    c.fillStyle = `hsla(${(hue + i * 40) % 360} 50% ${30 + i * 8}% / .55)`;
    const r = H * (0.3 + 0.15 * i);
    c.beginPath();
    c.arc(W * (0.2 + 0.22 * i) + Math.sin(k * 2 + i) * W * 0.05, H * (0.5 + Math.cos(k + i) * 0.15), r, 0, 7);
    c.fill();
  }
}

export function drawField(
  c: CanvasRenderingContext2D,
  W: number,
  H: number,
  T: number,
  st: FieldState,
  still: boolean,
) {
  const g = st.game;
  if (st.inBreak) {
    drawAd(c, W, H, still ? 0 : T, st.seed);
    return;
  }
  const away = g?.away.color ?? '#3f7fe0';
  const home = g?.home.color ?? '#e0a43f';
  const bx = g ? ballX(g) : 50;
  const dir = g?.possession === 'home' ? -1 : 1;
  const tt = still ? 0 : T;
  const camX = bx + Math.sin(tt / 3000 + st.seed) * 1.5;
  const span = 34;
  const ppy = W / span;
  const proj = (x: number, d: number): [number, number] => {
    const s = 0.72 + 0.5 * d;
    return [W / 2 + (x - camX) * ppy * s, H * (0.06 + 0.9 * d)];
  };
  c.fillStyle = '#1d4a2a';
  c.fillRect(0, 0, W, H);
  const sg = c.createLinearGradient(0, 0, 0, H * 0.1);
  sg.addColorStop(0, '#14181f');
  sg.addColorStop(1, '#1f2a26');
  c.fillStyle = sg;
  c.fillRect(0, 0, W, H * 0.07);
  for (let x = Math.floor(camX - span); x < camX + span; x += 5) {
    const [a1] = proj(x, 0);
    const [b1] = proj(x, 1);
    const [a2] = proj(x + 5, 0);
    const [b2] = proj(x + 5, 1);
    c.fillStyle = Math.floor(x / 5) % 2 ? '#2a6b3a' : '#2f7540';
    c.beginPath();
    c.moveTo(a1, H * 0.06);
    c.lineTo(a2, H * 0.06);
    c.lineTo(b2, H * 0.96);
    c.lineTo(b1, H * 0.96);
    c.fill();
    if (x < 0 || x >= 100) {
      c.save();
      c.globalAlpha = 0.35;
      c.fillStyle = x < 0 ? away : home;
      c.fill();
      c.restore();
    }
    if (x >= 0 && x <= 100) {
      c.strokeStyle = 'rgba(255,255,255,.75)';
      c.lineWidth = Math.max(1, W / 700);
      c.beginPath();
      c.moveTo(a1, H * 0.06);
      c.lineTo(b1, H * 0.96);
      c.stroke();
      if (x % 10 === 0 && x > 0 && x < 100) {
        const n = x <= 50 ? x : 100 - x;
        const [nx, ny] = proj(x, 0.82);
        c.fillStyle = 'rgba(255,255,255,.7)';
        c.font = `700 ${Math.round(H * 0.07)}px sans-serif`;
        c.textAlign = 'center';
        c.fillText(String(n), nx, ny);
      }
    }
  }
  const line = (x: number, col: string) => {
    const [a] = proj(x, 0);
    const [b] = proj(x, 1);
    c.strokeStyle = col;
    c.lineWidth = Math.max(2, W / 260);
    c.beginPath();
    c.moveTo(a, H * 0.06);
    c.lineTo(b, H * 0.96);
    c.stroke();
  };
  line(bx, 'rgba(80,150,255,.85)');
  // Players: 11 v 11 dots with a looping snap.
  const ph = ((tt / 1000 + st.seed * 3) % 7) / 7;
  const snap = ph > 0.45 ? easeInOut(clamp((ph - 0.45) / 0.4, 0, 1)) : 0;
  const offC = dir === 1 ? away : home;
  const defC = dir === 1 ? home : away;
  const pts: { x: number; y: number; off: boolean }[] = [];
  for (let i = 0; i < 22; i++) {
    const off = i < 11;
    const r1 = rnd(st.seed * 31 + i);
    const r2 = rnd(st.seed * 17 + i * 3);
    let x = bx - dir * (off ? (i === 0 ? 6 : 1 + r1 * 4) : -(1 + r1 * 9));
    let y = off ? (i < 5 ? 0.45 + (i - 2) * 0.05 : 0.15 + r2 * 0.7) : 0.1 + r2 * 0.8;
    if (off && i === 0) y = 0.5;
    x += dir * snap * (off ? 2 + r1 * 10 : 1 + r2 * 6) + Math.sin(tt / 400 + i) * 0.25;
    y += Math.sin(tt / 700 + i * 2) * 0.01 + snap * (r2 - 0.5) * 0.25;
    pts.push({ x, y: clamp(y, 0.04, 0.96), off });
  }
  pts
    .sort((p, q) => p.y - q.y)
    .forEach((p) => {
      const [x, y] = proj(p.x, p.y);
      const r = Math.max(2, H * 0.022 * (0.7 + 0.5 * p.y));
      c.fillStyle = 'rgba(0,0,0,.35)';
      c.beginPath();
      c.ellipse(x + r * 0.5, y + r * 0.9, r * 1.1, r * 0.45, 0, 0, 7);
      c.fill();
      c.fillStyle = p.off ? offC : defC;
      c.beginPath();
      c.arc(x, y - r * 0.4, r, 0, 7);
      c.fill();
      c.lineWidth = Math.max(1, r * 0.25);
      c.strokeStyle = 'rgba(0,0,0,.55)';
      c.stroke();
    });
  const vg = c.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, W * 0.75);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,.45)');
  c.fillStyle = vg;
  c.fillRect(0, 0, W, H);
}

type Entry = { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; state: FieldState };
const registry = new Set<Entry>();
let raf = 0;
let reduced = false;

export function setReducedMotion(on: boolean) {
  reduced = on;
}

function frame(T: number) {
  for (const e of registry) {
    const { canvas, ctx } = e;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    drawField(ctx, w, h, T, e.state, reduced);
  }
  raf = registry.size ? requestAnimationFrame(frame) : 0;
}

/** Canvas "player" for demo tiles. */
export class DemoFieldPlayer implements Player {
  readonly backend = 'demo' as const;
  readonly canReadFrames = false;
  readonly isExternalWindow = false;
  private entry: Entry | null = null;
  private canvas: HTMLCanvasElement;
  state: FieldState;

  constructor(seed: number) {
    this.canvas = document.createElement('canvas');
    this.canvas.setAttribute('aria-hidden', 'true');
    this.state = { game: null, inBreak: false, seed };
  }

  attach(container: HTMLElement): void {
    container.prepend(this.canvas);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return; // jsdom / no canvas
    this.entry = { canvas: this.canvas, ctx, state: this.state };
    registry.add(this.entry);
    if (!raf && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(frame);
  }

  update(game: GameView | null, inBreak: boolean) {
    this.state.game = game;
    this.state.inBreak = inBreak;
  }

  setMuted(): void {}
  setVolume(): void {}
  setQuality(): void {}

  destroy(): void {
    if (this.entry) registry.delete(this.entry);
    this.canvas.remove();
  }
}
