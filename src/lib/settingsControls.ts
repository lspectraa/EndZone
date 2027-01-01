/** Shared values for the Floodlight Settings controls (kept out of component files). */

import type { Settings } from '../types';
import { cleanSports, cleanTeams } from './multipliers';

/** One director tunable shown as a shot-clock meter slider (SPEC §6 knobs exposed in Settings). */
export interface MeterSpec {
  /** Accessible name of the slider. */
  label: string;
  min: number;
  max: number;
  step: number;
  /** PgUp/PgDn step. */
  bigStep: number;
  /** Small unit after the value. */
  unit: string;
  /** Evenly spaced tick labels under the track. */
  ticks: number[];
  /** Short noun for the −/+ step buttons ("margin" → "+1 margin"). */
  noun: string;
  /** What the keys do. The phone leaves it out. */
  keys: string;
  /** What else to know. */
  hint?: string;
  /** Unit in words for screen readers ("seconds"). Defaults by `unit`. */
  spoken?: string;
}

/** The unit a screen reader hears after the value. */
export function spokenUnit(spec: MeterSpec): string {
  return spec.spoken ?? (spec.unit === '×' ? 'times' : 'points');
}

/** Hysteresis margin: points a challenger must beat the featured game by (SPEC §4.4, 10–15). */
export const MARGIN_METER: MeterSpec = {
  label: 'Switch margin',
  min: 0,
  max: 40,
  step: 1,
  bigStep: 5,
  unit: 'pts',
  ticks: [0, 10, 20, 30, 40],
  noun: 'margin',
  keys: '←/→ step 1, PgUp/PgDn 5.',
};

/** Stickiness: bonus points the featured game keeps (SPEC §4.4, 5–15). */
export const STICKINESS_METER: MeterSpec = {
  label: 'Stickiness',
  min: 0,
  max: 20,
  step: 1,
  bigStep: 5,
  unit: 'pts',
  ticks: [0, 5, 10, 15, 20],
  noun: 'stickiness',
  keys: '←/→ step 1, PgUp/PgDn 5.',
};

/** ContentTypeMultiplier for a highlight or replay (SPEC §3.8; 1 turns the discount off). */
export const HIGHLIGHT_METER: MeterSpec = {
  label: 'Highlight discount',
  min: 0.1,
  max: 1,
  step: 0.05,
  bigStep: 0.25,
  unit: '×',
  ticks: [0.1, 0.4, 0.7, 1],
  noun: 'discount',
  keys: '←/→ step 0.05, PgUp/PgDn 0.25.',
  hint: '1× scores a highlight like live play.',
};

/**
 * Watermark reader confidence (SPEC §6 "visual recognition confidence thresholds"): how sure the
 * reader must be of a REPLAY / HIGHLIGHT / LIVE tag or the network mark before the director
 * treats the picture as a replay or as live play. Mirrors `WatermarkConfig::CONFIDENCE_*`.
 */
export const WATERMARK_METER: MeterSpec = {
  label: 'Watermark confidence',
  min: 0.5,
  max: 0.95,
  step: 0.05,
  bigStep: 0.15,
  unit: '',
  ticks: [0.5, 0.65, 0.8, 0.95],
  noun: 'confidence',
  keys: '←/→ step 0.05, PgUp/PgDn 0.15.',
  hint: 'Higher waits for a clearer tag or mark; lower reacts sooner.',
  spoken: 'confidence',
};

/**
 * Timing tunables (Settings → Timing). Stored in ms; the meters read seconds. The bounds and
 * defaults mirror the core's `MsBounds` (`BreakConfig::CHECK_INTERVAL`,
 * `BudgetConfig::SCOREBOARD_INTERVAL` / `PLAYS_INTERVAL`, `BigMomentConfig::HOLD`,
 * `LatencyConfig::DEFAULT_DELAY`); the shell clamps again on save.
 */
export type TimingKey =
  | 'breakCheckMs'
  | 'scoreboardPollMs'
  | 'playsPollMs'
  | 'bigMomentHoldMs'
  | 'defaultStreamDelayMs'
  | 'autoLayoutSettleMs';

export interface TimingSpec extends MeterSpec {
  key: TimingKey;
  /** Default in ms (the value the app used before these were settings). */
  defaultMs: number;
}

const seconds = { unit: 's', spoken: 'seconds' } as const;

export const COMMERCIAL_CHECK_METER: TimingSpec = {
  key: 'breakCheckMs',
  label: 'Commercial check',
  min: 0.25,
  max: 5,
  step: 0.25,
  bigStep: 1,
  ...seconds,
  ticks: [0.25, 1.5, 2.75, 4, 5],
  noun: 'commercial check',
  keys: '←/→ step 0.25 s, PgUp/PgDn 1 s.',
  defaultMs: 1_000,
};

export const SCOREBOARD_POLL_METER: TimingSpec = {
  key: 'scoreboardPollMs',
  label: 'Scoreboard poll',
  min: 5,
  max: 120,
  step: 1,
  bigStep: 5,
  ...seconds,
  ticks: [5, 30, 60, 90, 120],
  noun: 'scoreboard poll',
  keys: '←/→ step 1 s, PgUp/PgDn 5 s.',
  defaultMs: 15_000,
};

export const PLAYS_POLL_METER: TimingSpec = {
  ...SCOREBOARD_POLL_METER,
  key: 'playsPollMs',
  label: 'Play-by-play poll',
  noun: 'play-by-play poll',
  defaultMs: 15_000,
};

export const BIG_MOMENT_HOLD_METER: TimingSpec = {
  key: 'bigMomentHoldMs',
  label: 'Big-moment hold',
  min: 0,
  max: 120,
  step: 1,
  bigStep: 5,
  ...seconds,
  ticks: [0, 30, 60, 90, 120],
  noun: 'hold',
  keys: '←/→ step 1 s, PgUp/PgDn 5 s.',
  hint: '0 cuts without holding.',
  defaultMs: 15_000,
};

export const DEFAULT_DELAY_METER: TimingSpec = {
  key: 'defaultStreamDelayMs',
  label: 'Default stream delay',
  min: 0,
  max: 180,
  step: 1,
  bigStep: 5,
  ...seconds,
  ticks: [0, 45, 90, 135, 180],
  noun: 'default delay',
  keys: '←/→ step 1 s, PgUp/PgDn 5 s.',
  defaultMs: 0,
};

/** How long Auto must want a new shape before the grid changes (core `AutoLayoutConfig::settle_ms`). */
export const AUTO_LAYOUT_SETTLE_METER: TimingSpec = {
  key: 'autoLayoutSettleMs',
  label: 'Auto layout wait',
  min: 0,
  max: 60,
  step: 1,
  bigStep: 5,
  ...seconds,
  ticks: [0, 15, 30, 45, 60],
  noun: 'layout wait',
  keys: '←/→ step 1 s, PgUp/PgDn 5 s.',
  hint: '0 changes as soon as the scores say so.',
  defaultMs: 8_000,
};

/** Auto's Focus on one game (core `AutoFocusConfig`, ez-080). The phone does it held sideways. */
export const AUTO_FOCUS_TEXT = {
  setting: 'Focus on one game',
  note: 'Auto layout shows one game alone when it scores far above the rest or a big moment is coming up, then goes back',
  phoneNote:
    'Held sideways, Auto shows one game alone when it scores far above the rest or a big moment is coming up, then goes back.',
} as const;

export const TIMING_METERS: TimingSpec[] = [
  COMMERCIAL_CHECK_METER,
  SCOREBOARD_POLL_METER,
  PLAYS_POLL_METER,
  BIG_MOMENT_HOLD_METER,
  DEFAULT_DELAY_METER,
  AUTO_LAYOUT_SETTLE_METER,
];

/** A stored timing value in ms, clamped into the meter's range; missing or junk → default. */
export function timingMs(spec: TimingSpec, raw: unknown): number {
  const v = typeof raw === 'number' && Number.isFinite(raw) ? raw : spec.defaultMs;
  return Math.round(Math.min(spec.max * 1000, Math.max(spec.min * 1000, v)));
}

/** Every timing field clamped (the browser preview's copy of the shell's sanitize). */
export function clampTiming(s: Settings): Settings {
  const out = { ...s };
  for (const spec of TIMING_METERS) out[spec.key] = timingMs(spec, s[spec.key]);
  return out;
}

/** Every stored value the shell clamps, clamped the same way (the browser preview's store). */
export function clampSettings(s: Settings): Settings {
  const out = clampTiming(s);
  const wm = Number(s.watermarkConfidence);
  out.watermarkConfidence = snapMeter(WATERMARK_METER, Number.isFinite(wm) ? wm : 0.7);
  out.sportMultipliers = cleanSports(s.sportMultipliers);
  out.teamMultipliers = cleanTeams(s.teamMultipliers);
  return out;
}

/** "1 s", "0.25 s", "15 s", "2:00". */
export function formatSeconds(ms: number): string {
  const s = ms / 1000;
  if (s >= 120) return `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
  return `${Number(s.toFixed(2))} s`;
}

/** Snap to the meter's step and range, without float noise (0.55, not 0.5500000001). */
export function snapMeter(spec: MeterSpec, v: number): number {
  const snapped = Math.round(v / spec.step) * spec.step;
  return Number(Math.min(spec.max, Math.max(spec.min, snapped)).toFixed(2));
}

export function formatMeter(spec: MeterSpec, v: number): string {
  return spec.step < 1 ? v.toFixed(2) : String(Math.round(v));
}

/** The arc spans 0–60 s; longer delays pin the arc and read m:ss. The shell allows up to 10 min. */
export const KNOB_ARC_S = 60;
export const DELAY_MAX_MS = 600_000;

export function formatKnob(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  if (s < KNOB_ARC_S) return `${s.toFixed(1)}s`;
  const whole = Math.round(s);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function knobValueText(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  if (s < KNOB_ARC_S) return `${s.toFixed(1)} seconds`;
  const whole = Math.round(s);
  return `${Math.floor(whole / 60)} min ${whole % 60} s`;
}
