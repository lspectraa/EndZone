import { describe, expect, it } from 'vitest';
import { countdownLabel, FINAL_AUTO_CLOSE_MS, remaining } from './finals';

describe('finals', () => {
  it('pins the five-minute close next to the Rust bound', () => {
    // director/config.rs FinalsConfig::AUTO_CLOSE.default
    expect(FINAL_AUTO_CLOSE_MS).toBe(300_000);
    expect(remaining(1_000, 1_000 + FINAL_AUTO_CLOSE_MS)).toBe(300_000);
    expect(remaining(400_000, 300_000)).toBe(0);
    expect(countdownLabel(252_000)).toBe('4:12');
  });
});
