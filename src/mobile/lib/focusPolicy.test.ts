import { describe, expect, it } from 'vitest';
import { INITIAL_FOCUS, onFocus, OWN_CHANGE_MS, ownChange, userMuteChanged } from './focusPolicy';

const T = 1_000_000;

describe('focus policy', () => {
  it('a call mutes, and the sound comes back when it ends', () => {
    const a = onFocus('loss_transient', INITIAL_FOCUS, T, false);
    expect(a.action).toBe('mute');
    const b = onFocus('gain', a.memo, T + 60_000, true);
    expect(b.action).toBe('unmute');
    expect(b.memo.mutedForFocus).toBe(false);
  });

  it('does not unmute what the user muted', () => {
    // Already muted when the call came in.
    const a = onFocus('loss_transient', INITIAL_FOCUS, T, true);
    expect(a.action).toBe('none');
    expect(onFocus('gain', a.memo, T + 1, true).action).toBe('none');
    // Muted by the call, then the user unmuted and muted again by hand.
    const c = onFocus('loss_transient', INITIAL_FOCUS, T, false);
    const d = userMuteChanged(c.memo);
    expect(onFocus('gain', d, T + 1, true).action).toBe('none');
  });

  it('ducking is left to Android', () => {
    expect(onFocus('duck', INITIAL_FOCUS, T, false).action).toBe('none');
  });

  it('another media app taking over mutes for good', () => {
    const a = onFocus('loss', INITIAL_FOCUS, T, false);
    expect(a.action).toBe('mute');
    expect(onFocus('gain', a.memo, T + 1, true).action).toBe('none');
    expect(onFocus('loss', INITIAL_FOCUS, T, true).action).toBe('none');
  });

  it('a loss right after our own audio change releases our request instead', () => {
    const memo = ownChange(INITIAL_FOCUS, T);
    expect(onFocus('loss', memo, T + OWN_CHANGE_MS - 1, false).action).toBe('release');
    expect(onFocus('loss', memo, T + OWN_CHANGE_MS, false).action).toBe('mute');
  });
});
