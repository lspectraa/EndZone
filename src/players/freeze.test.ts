import { describe, expect, it } from 'vitest';
import {
  emptyFreezeWatch,
  FREEZE_AFTER_MS,
  FREEZE_POLL_MS,
  FREEZE_STARTUP_GRACE_MS,
  freezeTick,
  type FreezeSample,
} from './freeze';

const playing = (now: number, currentTime: number, over: Partial<FreezeSample> = {}): FreezeSample => ({
  now,
  currentTime,
  paused: false,
  readyState: 4,
  loading: false,
  failed: false,
  retrying: false,
  ...over,
});

describe('freeze detection (ez-045)', () => {
  it('flags a playing stream whose clock has not moved for more than 5 seconds', () => {
    let watch = emptyFreezeWatch();
    const t0 = 10_000;
    ({ watch } = freezeTick(watch, playing(t0, 12)));
    for (let t = t0 + FREEZE_POLL_MS; t <= t0 + FREEZE_STARTUP_GRACE_MS; t += FREEZE_POLL_MS) {
      ({ watch } = freezeTick(watch, playing(t, 12)));
    }
    const armed = watch.lastAdvanceAt ?? t0;
    let mid = { watch, frozen: false };
    for (let t = armed + FREEZE_POLL_MS; t <= armed + FREEZE_AFTER_MS; t += FREEZE_POLL_MS) {
      mid = freezeTick(mid.watch, playing(t, 12));
    }
    expect(mid.frozen).toBe(false);
    const late = freezeTick(mid.watch, playing(armed + FREEZE_AFTER_MS + FREEZE_POLL_MS, 12));
    expect(late.frozen).toBe(true);
  });

  it('does not flag startup, a pause, or a stream that is failing or retrying', () => {
    let watch = emptyFreezeWatch();
    expect(freezeTick(watch, playing(0, 0, { loading: true, readyState: 0 })).frozen).toBe(false);
    ({ watch } = freezeTick(emptyFreezeWatch(), playing(1_000, 1)));
    for (let t = 1_000 + FREEZE_POLL_MS; t < 1_000 + FREEZE_STARTUP_GRACE_MS; t += FREEZE_POLL_MS) {
      ({ watch } = freezeTick(watch, playing(t, 1)));
    }
    expect(freezeTick(watch, playing(1_000 + FREEZE_STARTUP_GRACE_MS - 1, 1)).frozen).toBe(false);
    const paused = freezeTick(watch, playing(20_000, 1, { paused: true }));
    expect(paused.frozen).toBe(false);
    expect(freezeTick(watch, playing(20_000, 1, { failed: true })).frozen).toBe(false);
    expect(freezeTick(watch, playing(20_000, 1, { retrying: true })).frozen).toBe(false);
  });

  it('clears the stall once currentTime advances again', () => {
    let watch = emptyFreezeWatch();
    ({ watch } = freezeTick(watch, playing(0, 4)));
    for (let t = FREEZE_POLL_MS; t <= FREEZE_STARTUP_GRACE_MS; t += FREEZE_POLL_MS) {
      ({ watch } = freezeTick(watch, playing(t, 4)));
    }
    const moved = FREEZE_STARTUP_GRACE_MS + FREEZE_POLL_MS;
    ({ watch } = freezeTick(watch, playing(moved, 6)));
    let still = { watch, frozen: false };
    for (let t = moved + FREEZE_POLL_MS; t <= moved + FREEZE_AFTER_MS; t += FREEZE_POLL_MS) {
      still = freezeTick(still.watch, playing(t, 6));
    }
    expect(still.frozen).toBe(false);
  });

  it('does not flag a hidden page or a long timer jump after sleep', () => {
    let watch = emptyFreezeWatch();
    const t0 = 10_000;
    ({ watch } = freezeTick(watch, playing(t0, 12)));
    for (let t = t0 + FREEZE_POLL_MS; t <= t0 + FREEZE_STARTUP_GRACE_MS; t += FREEZE_POLL_MS) {
      ({ watch } = freezeTick(watch, playing(t, 12)));
    }
    expect(freezeTick(watch, playing(t0 + FREEZE_STARTUP_GRACE_MS + 6_000, 12, { hidden: true })).frozen).toBe(
      false,
    );
    ({ watch } = freezeTick(watch, playing(t0, 12)));
    for (let t = t0 + FREEZE_POLL_MS; t <= t0 + FREEZE_STARTUP_GRACE_MS; t += FREEZE_POLL_MS) {
      ({ watch } = freezeTick(watch, playing(t, 12)));
    }
    const jumped = freezeTick(watch, playing(t0 + FREEZE_STARTUP_GRACE_MS + 60_000, 12));
    expect(jumped.frozen).toBe(false);
  });
});
