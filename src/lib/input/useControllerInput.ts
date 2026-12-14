/**
 * Controller and TV-mode input for the desktop app (ez-002). Wires the pure pieces together:
 *
 * - Keyboard first. In nav mode (TV mode on, or a controller was the last input) the arrow keys
 *   move real focus between controls (`focusNav.ts`); off nav mode the desktop keymap is as it
 *   was (↑/↓ change the volume). Esc closes the top layer (`backStack.goBack`).
 * - The Gamepad API is polled once per animation frame while a pad is connected
 *   (`gamepad.ts`: edge detection, stick deadzone, repeat). D-pad, A and B become the same
 *   arrow / Enter / Esc keys the Deck sends, so they share every handler; the other buttons call
 *   `onAction`. Nothing depends on the webview seeing a pad at all.
 * - One press is one action when a Deck sends both a key and a pad button (`dedupe.ts`).
 * - Which input is active decides the hint glyphs (`activeInput.ts`).
 */
import { useEffect, useRef, useState } from 'react';
import { goBack } from '../backStack';
import {
  INITIAL_INPUT,
  nextInput,
  padFamily,
  type InputEvent,
  type InputState,
  type PadFamily,
} from './activeInput';
import { EchoFilter, keyAction } from './dedupe';
import {
  DIRECTION_KEYS,
  activate,
  compositeAxis,
  isPadEvent,
  isTextEntry,
  moveFocus,
  ownsArrow,
  sendKey,
} from './focusNav';
import { PadReader, snapshotOf, type PadAction, type PadSnapshot } from './gamepad';
import { axisOf } from './spatial';

export interface ControllerOptions {
  /** TV mode is on (Game Mode detected, or the switch is On). */
  tv: boolean;
  /** Buttons beyond move / A / B: X, Y, LB, RB, LT, RT, Menu, View. */
  onAction: (action: PadAction) => void;
  /** A on a text field: the field has focus; say how to open the on-screen keyboard. */
  onTyping?: (field: HTMLElement) => void;
}

const ARROW: Record<'up' | 'down' | 'left' | 'right', string> = {
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
};

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** The family of the pad that is doing something (else the first one connected). */
function activeFamily(pads: PadSnapshot[]): PadFamily {
  const busy = pads.find((p) => p.buttons.some((b) => b.pressed) || p.axes.some((a) => Math.abs(a) > 0.5));
  return padFamily((busy ?? pads[0])?.id ?? '');
}

export function useControllerInput(o: ControllerOptions): { input: InputState; navMode: boolean } {
  const [input, setInput] = useState<InputState>(INITIAL_INPUT);
  const inputRef = useRef(input);
  const tvRef = useRef(o.tv);
  tvRef.current = o.tv;
  const actionRef = useRef(o.onAction);
  actionRef.current = o.onAction;
  const typingRef = useRef(o.onTyping);
  typingRef.current = o.onTyping;
  const echo = useRef(new EchoFilter());
  /** Some input arrived (a key, a click or tap, a pad button). */
  const used = useRef(false);

  // In TV mode (a Deck in Game Mode) the controller is the input until a key, click or tap says
  // otherwise, so the legend starts with its buttons (Valve: no keyboard glyphs on a controller).
  useEffect(() => {
    if (!o.tv || used.current || inputRef.current.active === 'pad') return;
    const next: InputState = { ...inputRef.current, active: 'pad' };
    inputRef.current = next;
    setInput(next);
  }, [o.tv]);

  useEffect(() => {
    const update = (ev: InputEvent) => {
      used.current = true;
      const next = nextInput(inputRef.current, ev, tvRef.current);
      if (next === inputRef.current) return;
      inputRef.current = next;
      setInput(next);
    };
    const navMode = () => tvRef.current || inputRef.current.active === 'pad';

    // Capture: drop a key that echoes a pad press, note the input, and let the cross axis
    // leave a slider or radio row before the widget takes the arrow.
    const onKeyCapture = (e: KeyboardEvent) => {
      const pad = isPadEvent(e);
      if (!pad) {
        const a = keyAction(e.key);
        if (a && !echo.current.accept('key', a, now())) {
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
        update({ kind: 'key', key: e.key });
      }
      const dir = DIRECTION_KEYS[e.key];
      if (!dir || !navMode() || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const el = document.activeElement;
      const axis = compositeAxis(el);
      if ((axis === 'x' || axis === 'y') && axis !== axisOf(dir) && moveFocus(dir, el)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    // Bubble, on the document (before the app's window-level shortcuts): what no widget used.
    const onKeyNav = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const dir = DIRECTION_KEYS[e.key];
      if (!dir || !navMode()) return;
      const el = document.activeElement;
      if (ownsArrow(el, dir)) return;
      if (moveFocus(dir, el)) e.preventDefault();
    };
    // Bubble, on the window: the one back handler. A keyboard Esc in a text field stays the
    // field's (as before); B from a controller goes back from anywhere.
    const onBack = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (!isPadEvent(e) && isTextEntry(e.target as Element | null)) return;
      if (goBack()) e.preventDefault();
    };
    const onPointer = () => update({ kind: 'pointer' });

    window.addEventListener('keydown', onKeyCapture, true);
    document.addEventListener('keydown', onKeyNav);
    window.addEventListener('keydown', onBack);
    window.addEventListener('pointerdown', onPointer, true);

    // ---- Gamepad API ----
    const reader = new PadReader();
    let raf = 0;
    let running = false;
    const runPad = (a: PadAction, family: PadFamily) => {
      if (!echo.current.accept('pad', a, now())) return;
      update({ kind: 'pad', family });
      switch (a) {
        case 'up':
        case 'down':
        case 'left':
        case 'right':
          sendKey(ARROW[a]);
          return;
        case 'activate': {
          const el = document.activeElement;
          if (activate(el) === 'typing' && el instanceof HTMLElement) typingRef.current?.(el);
          return;
        }
        case 'back':
          sendKey('Escape');
          return;
        default:
          actionRef.current(a);
      }
    };
    const readPads = (): PadSnapshot[] => {
      try {
        return Array.from(navigator.getGamepads?.() ?? [])
          .filter((g): g is Gamepad => g != null && g.connected !== false)
          .map(snapshotOf);
      } catch {
        return [];
      }
    };
    const frame = () => {
      raf = 0;
      const pads = readPads();
      if (!pads.length) {
        running = false;
        reader.reset();
        return;
      }
      // Another window or Steam's overlay has the focus: presses there aren't ours.
      if (typeof document.hasFocus === 'function' && !document.hasFocus()) reader.reset();
      else {
        const family = activeFamily(pads);
        for (const a of reader.step(pads, now())) runPad(a, family);
      }
      raf = window.requestAnimationFrame(frame);
    };
    const start = () => {
      if (running || typeof window.requestAnimationFrame !== 'function') return;
      running = true;
      raf = window.requestAnimationFrame(frame);
    };
    const hasPadApi = typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function';
    if (hasPadApi) {
      window.addEventListener('gamepadconnected', start);
      // A pad that was connected before the page loaded (a reload) needs no new event.
      if (readPads().length) start();
    }

    return () => {
      window.removeEventListener('keydown', onKeyCapture, true);
      document.removeEventListener('keydown', onKeyNav);
      window.removeEventListener('keydown', onBack);
      window.removeEventListener('pointerdown', onPointer, true);
      if (hasPadApi) window.removeEventListener('gamepadconnected', start);
      if (raf) window.cancelAnimationFrame(raf);
      running = false;
    };
  }, []);

  return { input, navMode: o.tv || input.active === 'pad' };
}
