/**
 * One press, one action (ez-002). With Steam's "lizard mode" left on, a Steam Deck can send a
 * key (ArrowDown) and the webview can also see the pad's D-pad, both for one press. Whichever
 * arrives first wins; the same action from the other source inside the window is dropped.
 * Repeats from one source (a held key or a held direction) always pass. Pure.
 */
import type { PadAction } from './gamepad';

export type InputSource = 'key' | 'pad';

/** Long enough to cover a frame of polling plus event delivery, short of a deliberate repeat. */
export const ECHO_WINDOW_MS = 120;

/** The action a key stands for, when the controller has the same one. */
export function keyAction(key: string): PadAction | null {
  switch (key) {
    case 'ArrowUp':
      return 'up';
    case 'ArrowDown':
      return 'down';
    case 'ArrowLeft':
      return 'left';
    case 'ArrowRight':
      return 'right';
    case 'Enter':
      return 'activate';
    case 'Escape':
      return 'back';
    default:
      return null;
  }
}

export class EchoFilter {
  private last = new Map<PadAction, { source: InputSource; at: number }>();

  constructor(private windowMs = ECHO_WINDOW_MS) {}

  /** True when the action should run; false when it echoes the other source's press. */
  accept(source: InputSource, action: PadAction, now: number): boolean {
    const prev = this.last.get(action);
    if (prev && prev.source !== source && now - prev.at >= 0 && now - prev.at < this.windowMs) return false;
    this.last.set(action, { source, at: now });
    return true;
  }
}
