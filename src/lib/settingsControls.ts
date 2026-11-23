/** Shared values for the Floodlight Settings controls (kept out of component files). */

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
  hint: string;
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
  hint: '←/→ step 1, PgUp/PgDn 5.',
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
  hint: '←/→ step 1, PgUp/PgDn 5.',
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
  hint: '←/→ step 0.05, PgUp/PgDn 0.25. 1× scores a highlight like live play.',
};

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
