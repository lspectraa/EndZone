/**
 * Detect a decoded live stream that has stopped advancing (ez-045).
 * Startup, an intentional pause, and a stream that is already failing or retrying are left alone.
 */

/** `currentTime` must stay put longer than this before the stream counts as frozen. */
export const FREEZE_AFTER_MS = 5_000;
/** After the first frame, ignore a stall this long so startup does not look frozen. */
export const FREEZE_STARTUP_GRACE_MS = 5_000;
/** How often the tile samples the media clock. */
export const FREEZE_POLL_MS = 500;
/** A clock move smaller than this is jitter, not playback. */
const ADVANCE_S = 0.05;

export interface FreezeSample {
  now: number;
  currentTime: number;
  paused: boolean;
  readyState: number;
  loading: boolean;
  failed: boolean;
  retrying: boolean;
}

export interface FreezeWatch {
  startedAt: number | null;
  lastTime: number | null;
  lastAdvanceAt: number | null;
}

export const emptyFreezeWatch = (): FreezeWatch => ({
  startedAt: null,
  lastTime: null,
  lastAdvanceAt: null,
});

/**
 * One poll of the media clock. `frozen` is true only after more than {@link FREEZE_AFTER_MS}
 * of a playing, ready stream whose `currentTime` has not advanced.
 */
export function freezeTick(watch: FreezeWatch, sample: FreezeSample): { watch: FreezeWatch; frozen: boolean } {
  if (sample.failed || sample.retrying || sample.loading || sample.paused || sample.readyState < 2) {
    return { watch: emptyFreezeWatch(), frozen: false };
  }
  const startedAt = watch.startedAt ?? sample.now;
  if (sample.now - startedAt < FREEZE_STARTUP_GRACE_MS) {
    return {
      watch: { startedAt, lastTime: sample.currentTime, lastAdvanceAt: sample.now },
      frozen: false,
    };
  }
  const advanced =
    watch.lastTime == null || Math.abs(sample.currentTime - watch.lastTime) > ADVANCE_S;
  const lastAdvanceAt = advanced ? sample.now : (watch.lastAdvanceAt ?? sample.now);
  const frozen = sample.now - lastAdvanceAt > FREEZE_AFTER_MS;
  return {
    watch: { startedAt, lastTime: sample.currentTime, lastAdvanceAt: frozen ? sample.now : lastAdvanceAt },
    frozen,
  };
}
