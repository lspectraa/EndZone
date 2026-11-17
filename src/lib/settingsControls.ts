/** Shared values for the Floodlight Settings controls (kept out of component files). */

export const SENSITIVITY_LABELS = ['', 'Calm', 'Steady', 'Easy', 'Balanced', 'Eager', 'Quick', 'Twitchy'];

export function sensitivityText(v: number): { lead: string; rest: string } {
  if (v <= 2) return { lead: 'Calm.', rest: 'Cuts only for big swings and red-zone drives. Long holds.' };
  if (v <= 4)
    return {
      lead: 'Balanced.',
      rest: 'Follows leverage, respects dwell, cuts for scores and late close games.',
    };
  if (v <= 6) return { lead: 'Eager.', rest: 'Jumps sooner on rising leverage and upset alerts.' };
  return { lead: 'Twitchy.', rest: 'Chases every high-leverage snap the dwell allows.' };
}

export const DWELL_MIN = 5;
export const DWELL_MAX = 120;
export const DWELL_STEP = 5;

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
