import { describe, expect, it } from 'vitest';
import { countdownLabel, FINAL_AUTO_CLOSE_MS, lastMinuteLine, remaining, spokenCountdown } from './finals';

describe('finals', () => {
  it('pins the five-minute close next to the Rust bound', () => {
    // director/config.rs FinalsConfig::AUTO_CLOSE.default
    expect(FINAL_AUTO_CLOSE_MS).toBe(300_000);
    expect(remaining(1_000, 1_000 + FINAL_AUTO_CLOSE_MS)).toBe(300_000);
    expect(remaining(400_000, 300_000)).toBe(0);
    expect(countdownLabel(252_000)).toBe('4:12');
  });

  it('speaks the countdown in 30 s steps and reads one line in the last minute', () => {
    expect(spokenCountdown(252_000)).toBe('4:30');
    expect(spokenCountdown(240_000)).toBe('4:00');
    expect(spokenCountdown(239_000)).toBe('4:00');
    expect(spokenCountdown(1_000)).toBe('0:30');
    expect(spokenCountdown(0)).toBe('0:00');
    expect(lastMinuteLine(1, 61_000)).toBe('');
    expect(lastMinuteLine(1, 60_000)).toBe('Tile 2 final closes in under a minute unless you keep watching.');
    expect(lastMinuteLine(1, 1_000)).toMatch(/under a minute/);
    expect(lastMinuteLine(1, 0)).toBe('');
    expect(lastMinuteLine(1, null)).toBe('');
  });
});
