/**
 * Audio focus on the phone (pure, for tests). The playback service asks for media focus while a
 * background session is up; Android then tells us when something else wants the speaker.
 *
 * - A call or a navigation prompt (transient loss): mute, and unmute when focus comes back, unless
 *   the user changed the mute in between.
 * - Ducking: nothing (Android lowers the level itself).
 * - Another media app takes over (permanent loss): mute and stay muted.
 * - A permanent loss right after EndZone itself changed what plays is the WebView taking focus
 *   for its own playback, not another app: give up our request instead of muting.
 */

export type FocusState = 'gain' | 'loss' | 'loss_transient' | 'duck';

/** A loss this soon after our own audio change is the WebView's focus request. */
export const OWN_CHANGE_MS = 2_000;

export interface FocusMemo {
  /** We muted for a transient loss and should unmute on gain. */
  mutedForFocus: boolean;
  /** Last time EndZone started a session or moved the audio (engine/UI clock, ms). */
  lastOwnChange: number;
}

export const INITIAL_FOCUS: FocusMemo = { mutedForFocus: false, lastOwnChange: -Infinity };

export type FocusAction = 'none' | 'mute' | 'unmute' | 'release';

export function onFocus(
  state: FocusState,
  memo: FocusMemo,
  now: number,
  muted: boolean,
): { action: FocusAction; memo: FocusMemo } {
  switch (state) {
    case 'duck':
      return { action: 'none', memo };
    case 'loss_transient':
      if (muted) return { action: 'none', memo };
      return { action: 'mute', memo: { ...memo, mutedForFocus: true } };
    case 'gain':
      if (memo.mutedForFocus && muted) return { action: 'unmute', memo: { ...memo, mutedForFocus: false } };
      return { action: 'none', memo: { ...memo, mutedForFocus: false } };
    case 'loss':
      if (now - memo.lastOwnChange < OWN_CHANGE_MS) return { action: 'release', memo };
      return { action: muted ? 'none' : 'mute', memo: { ...memo, mutedForFocus: false } };
  }
}

/** EndZone started a session or moved the audio to another tile. */
export function ownChange(memo: FocusMemo, now: number): FocusMemo {
  return { ...memo, lastOwnChange: now };
}

/** The user muted or unmuted: a later gain must not undo their choice. */
export function userMuteChanged(memo: FocusMemo): FocusMemo {
  return memo.mutedForFocus ? { ...memo, mutedForFocus: false } : memo;
}
