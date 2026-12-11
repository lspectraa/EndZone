import { DEFAULT_SETTINGS } from '../bridge/types';
import {
  BIG_MOMENT_HOLD_METER,
  COMMERCIAL_CHECK_METER,
  DEFAULT_DELAY_METER,
  SCOREBOARD_POLL_METER,
  TIMING_METERS,
  WATERMARK_METER,
  clampSettings,
  clampTiming,
  formatSeconds,
  snapMeter,
  spokenUnit,
  timingMs,
} from './settingsControls';

describe('timing controls', () => {
  it('default to the values the app used before they were settings', () => {
    // The 1 s frame sampler / shell tick, the 15 s polls, a 15 s hold and no assumed delay.
    for (const spec of TIMING_METERS) {
      expect(DEFAULT_SETTINGS[spec.key]).toBe(spec.defaultMs);
      expect(spec.defaultMs).toBeGreaterThanOrEqual(spec.min * 1000);
      expect(spec.defaultMs).toBeLessThanOrEqual(spec.max * 1000);
    }
    expect(DEFAULT_SETTINGS.breakCheckMs).toBe(1_000);
    expect(DEFAULT_SETTINGS.scoreboardPollMs).toBe(15_000);
    expect(DEFAULT_SETTINGS.playsPollMs).toBe(15_000);
  });

  it('mirror the shell bounds (MsBounds in the core)', () => {
    expect([COMMERCIAL_CHECK_METER.min, COMMERCIAL_CHECK_METER.max]).toEqual([0.25, 5]);
    expect([SCOREBOARD_POLL_METER.min, SCOREBOARD_POLL_METER.max]).toEqual([5, 120]);
    expect([BIG_MOMENT_HOLD_METER.min, BIG_MOMENT_HOLD_METER.max]).toEqual([0, 120]);
    expect([DEFAULT_DELAY_METER.min, DEFAULT_DELAY_METER.max]).toEqual([0, 180]);
  });

  it('clamp stored values and fall back to the default for junk', () => {
    expect(timingMs(SCOREBOARD_POLL_METER, 1)).toBe(5_000);
    expect(timingMs(SCOREBOARD_POLL_METER, 1e9)).toBe(120_000);
    expect(timingMs(SCOREBOARD_POLL_METER, 'fast')).toBe(15_000);
    expect(timingMs(BIG_MOMENT_HOLD_METER, Number.NaN)).toBe(15_000);
    expect(timingMs(DEFAULT_DELAY_METER, undefined)).toBe(0);
    const c = clampTiming({ ...DEFAULT_SETTINGS, breakCheckMs: 0, defaultStreamDelayMs: 999_999 });
    expect([c.breakCheckMs, c.defaultStreamDelayMs]).toEqual([250, 180_000]);
    expect(c.directorMargin).toBe(DEFAULT_SETTINGS.directorMargin);
  });

  it('snap to quarter seconds and read as seconds', () => {
    expect(snapMeter(COMMERCIAL_CHECK_METER, 1.1)).toBe(1);
    expect(snapMeter(COMMERCIAL_CHECK_METER, 9)).toBe(5);
    expect(spokenUnit(COMMERCIAL_CHECK_METER)).toBe('seconds');
    expect(formatSeconds(250)).toBe('0.25 s');
    expect(formatSeconds(15_000)).toBe('15 s');
    expect(formatSeconds(150_000)).toBe('2:30');
  });
});

describe('watermark confidence', () => {
  it('defaults to the core value and mirrors its bounds', () => {
    expect(DEFAULT_SETTINGS.watermarkConfidence).toBe(0.7);
    expect([WATERMARK_METER.min, WATERMARK_METER.max]).toEqual([0.5, 0.95]);
    expect(spokenUnit(WATERMARK_METER)).toBe('confidence');
  });

  it('is clamped and snapped with the rest of the stored settings', () => {
    const c = clampSettings({ ...DEFAULT_SETTINGS, watermarkConfidence: 0.2, breakCheckMs: 0 });
    expect([c.watermarkConfidence, c.breakCheckMs]).toEqual([0.5, 250]);
    expect(clampSettings({ ...DEFAULT_SETTINGS, watermarkConfidence: 0.83 }).watermarkConfidence).toBe(0.85);
    expect(clampSettings({ ...DEFAULT_SETTINGS, watermarkConfidence: Number.NaN }).watermarkConfidence).toBe(
      0.7,
    );
  });
});
