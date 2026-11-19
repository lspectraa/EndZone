import type { TileView } from '../types';

// Multiview v3 helpers shared by the tile overlays, the tile and the control bar.

export type Quality = 'auto' | '1080' | '720' | '480';
export const QUALITIES: { id: Quality; label: string; sub: string; rate: string; short: [string, string] }[] =
  [
    {
      id: 'auto',
      label: 'Auto',
      sub: 'by tile size · main full quality',
      rate: 'best',
      short: ['AUTO', 'by size'],
    },
    {
      id: '1080',
      label: '1080p',
      sub: 'every visible tile',
      rate: '≈6 Mb/s each',
      short: ['1080P', 'fixed'],
    },
    { id: '720', label: '720p', sub: 'every visible tile', rate: '≈3 Mb/s', short: ['720P', 'fixed'] },
    { id: '480', label: '480p', sub: 'data saver', rate: '≈1.2 Mb/s', short: ['480P', 'saver'] },
  ];

/** Tile size bands the overlays switch on (mockup container queries, measured in JS). */
export interface TileSize {
  /** ≤ 900 px wide: medium (quad, 1 + 3 main at small windows). */
  mid: boolean;
  /** ≤ 560 px wide: compact (6-up / 8-up). */
  compact: boolean;
  /** ≤ 400 px wide. */
  tiny: boolean;
  /** ≤ 260 px tall. */
  short: boolean;
}

export type OffState = 'break' | 'halftime' | 'intermission' | 'delay';

/** The break kinds drawn as a lower-third, with titles, typical length and the timer label. */
export const BREAK_KINDS: Record<
  'commercial' | 'halftime' | 'intermission' | 'delay',
  { long: string; short: string; typ: number; t: string }
> = {
  commercial: { long: 'Commercial break', short: 'Break', typ: 150, t: 'In break' },
  halftime: { long: 'Halftime', short: 'Half', typ: 1200, t: 'Half' },
  intermission: { long: 'Intermission', short: 'Int', typ: 1080, t: 'Break' },
  delay: { long: 'Weather delay', short: 'Delay', typ: 2400, t: 'Delayed' },
};

export function breakKind(t: TileView): keyof typeof BREAK_KINDS | null {
  switch (t.brk.state) {
    case 'break':
      return t.brk.halftime ? 'halftime' : 'commercial';
    case 'halftime':
      return 'halftime';
    case 'intermission':
      return 'intermission';
    case 'delay':
      return 'delay';
    default:
      return null;
  }
}

/** Seconds in the break, from the engine's clock (never the system clock). */
export function secondsInBreak(t: TileView, now: number): number {
  return Math.max(0, Math.floor((now - t.brk.since) / 1000));
}

/** Ten-segment meter against the typical length of this kind of break. */
export function meterSegments(kind: keyof typeof BREAK_KINDS, secs: number): number {
  return Math.min(10, Math.round((secs / BREAK_KINDS[kind].typ) * 10));
}

/** Size bands (mockup container queries): medium ≤ 900, compact ≤ 560, tiny ≤ 400 wide; short ≤ 260 tall. */
export function tileSize(w: number | null, h: number | null): TileSize {
  if (w == null || h == null || w <= 0) return { mid: false, compact: false, tiny: false, short: false };
  return { mid: w <= 900, compact: w <= 560, tiny: w <= 400, short: h <= 260 };
}
