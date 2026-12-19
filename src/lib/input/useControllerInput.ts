/**
 * Controller input for the desktop app (ez-002). One mode: a keyboard, a controller and a Steam
 * Deck all work at once, with nothing to switch on. Wires the pure pieces together:
 *
 * - Keyboard first. The arrow keys move real focus between controls (`focusNav.ts`), so a Steam
 *   layout that sends arrows for the D-pad drives the app too. Esc closes the top layer
 *   (`backStack.goBack`).
 * - Controllers come two ways, merged into one set of held buttons (`gamepad.ts`: edge
 *   detection, stick deadzone, repeat): the webview's Gamepad API, polled once per animation
 *   frame, and the pads the desktop shell reads natively (`nativePads`, the `pads` event), since
 *   the webview can miss a pad entirely. A press both see acts once. D-pad / left stick, A and B
 *   become the same arrow / Enter / Esc keys, so they share every handler; the other buttons call
 *   `onAction`.
 * - One press is one action when a Deck sends both a key and a pad button (`dedupe.ts`).
 * - Which input is active decides the hint glyphs (`activeInput.ts`). While a controller is
 *   connected (or on a Deck), the arrows, Enter and Esc a Steam layout sends count as it.
 * - Hold A on a card with a menu (`data-item-menu`: the Live page's games and channels) or a
 *   multiview tile for its menu: the ContextMenu key goes to the focused control after
 *   `HOLD_MS`. A shorter press acts on release there; everywhere else A acts on the press. Enter
 *   from a Steam layout does the same while a controller is the input.
 * - While a controller is the input, the controls a card's menu has (`data-pad-skip`) are no
 *   stops (`focusNav.ts`).
 * - A slider is one more stop to a controller: A starts adjusting it (`data-pad-grab`), the
 *   D-pad's left and right then change the value, and A or B ends it (so does moving off it).
 *   A keyboard's arrows change a slider at once, as before.
 * - Enter toggles a checkbox (browsers only do that for Space), so A and a Steam layout's Enter
 *   both tick the multiview's Select boxes.
 * - A control marked `data-pad-trigger="<action>"` takes that button while it shows: LT and RT
 *   press the Live picks bar's "Add to multiview" and "Clear" instead of setting the volume. Once
 *   per press: a held trigger doesn't repeat, even after the bar goes away.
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
  triggerFor,
} from './focusNav';
import { PadReader, snapshotOf, type PadAction, type PadSnapshot } from './gamepad';
import { axisOf } from './spatial';

export interface ControllerOptions {
  /** Buttons beyond move / A / B: X, Y, LB, RB, LT, RT, Menu, View. */
  onAction: (action: PadAction) => void;
  /** A on a text field: the field has focus; say how to open the on-screen keyboard. */
  onTyping?: (field: HTMLElement) => void;
  /**
   * Subscribe to the controllers the desktop shell reads natively (`bridge.onPads`); returns an
   * unsubscribe. Read once, when the hook mounts.
   */
  nativePads?: (cb: (pads: PadSnapshot[]) => void) => () => void;
  /** SteamOS Game Mode: the Deck's own controls are always there. */
  deck?: boolean;
}

/** Sliders a controller adjusts only after A. */
const SLIDER = '[role="slider"], input[type="range"]';

/** On the slider a controller is adjusting. */
export const PAD_GRAB = 'data-pad-grab';

function sliderOf(el: Element | null): HTMLElement | null {
  return el instanceof HTMLElement ? el.closest<HTMLElement>(SLIDER) : null;
}

/** A checkbox, which Enter doesn't toggle on its own. */
function isCheckbox(el: EventTarget | null): el is HTMLInputElement {
  return el instanceof HTMLInputElement && el.type === 'checkbox' && !el.disabled;
}

/** Hold A (or a Steam layout's Enter) this long on a card or tile for its menu. */
export const HOLD_MS = 500;

/** Cards and tiles that open a menu when A is held. */
const MENU_HOST = '[data-item-menu], [data-tile]';

/** A held A on `el` may mean its menu, so the press waits for the release (or the hold). */
function holdsMenu(el: Element | null): el is HTMLElement {
  return (
    el instanceof HTMLElement && el !== document.body && !isTextEntry(el) && el.closest(MENU_HOST) != null
  );
}

const ARROW: Record<'up' | 'down' | 'left' | 'right', string> = {
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
};

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Native pads get ids past the webview's (0–3), so the two never mix in a snapshot list. */
const NATIVE_INDEX = 1000;

/** The family of the pad that is doing something (else the first one connected). */
function activeFamily(pads: PadSnapshot[]): PadFamily {
  const busy = pads.find((p) => p.buttons.some((b) => b.pressed) || p.axes.some((a) => Math.abs(a) > 0.5));
  return padFamily((busy ?? pads[0])?.id ?? '');
}

export interface ControllerState {
  input: InputState;
  /** A controller is adjusting a slider (A started it; A or B ends it). */
  adjusting: boolean;
}

export function useControllerInput(o: ControllerOptions): ControllerState {
  const [input, setInput] = useState<InputState>(INITIAL_INPUT);
  const [adjusting, setAdjusting] = useState(false);
  const inputRef = useRef(input);
  const actionRef = useRef(o.onAction);
  actionRef.current = o.onAction;
  const typingRef = useRef(o.onTyping);
  typingRef.current = o.onTyping;
  const echo = useRef(new EchoFilter());
  const nativeRef = useRef(o.nativePads);
  nativeRef.current = o.nativePads;
  const deckRef = useRef(!!o.deck);
  /** Pads either side sees right now (set by the effect's `step`). */
  const seenRef = useRef(0);

  const update = (ev: InputEvent) => {
    const next = nextInput(inputRef.current, ev);
    if (next === inputRef.current) return;
    inputRef.current = next;
    setInput(next);
  };
  const updateRef = useRef(update);
  updateRef.current = update;

  // Game Mode arrives with the display info, after the first render.
  useEffect(() => {
    deckRef.current = !!o.deck;
    updateRef.current({ kind: 'connected', connected: deckRef.current || seenRef.current > 0 });
  }, [o.deck]);

  useEffect(() => {
    const update = (ev: InputEvent) => updateRef.current(ev);
    const nav = () => ({ pad: inputRef.current.active === 'pad' });
    /** A Steam layout's Enter held on a card: the press waits like a held A. */
    let keyHold: { el: HTMLElement; timer: ReturnType<typeof setTimeout> } | null = null;
    const endKeyHold = () => {
      if (keyHold) clearTimeout(keyHold.timer);
      keyHold = null;
    };
    /** The slider a controller is adjusting. It ends when focus leaves it or it goes away. */
    let grab: HTMLElement | null = null;
    const setGrab = (el: HTMLElement | null) => {
      if (grab === el) return;
      grab?.removeAttribute(PAD_GRAB);
      grab = el;
      el?.setAttribute(PAD_GRAB, '');
      setAdjusting(el != null);
    };
    const grabbed = (): HTMLElement | null => {
      if (grab && (!grab.isConnected || !grab.contains(document.activeElement))) setGrab(null);
      return grab;
    };
    /** A, or a Steam layout's Enter, on a slider: start or end adjusting it. */
    const toggleGrab = (slider: HTMLElement) => setGrab(grabbed() === slider ? null : slider);
    const padInput = () => inputRef.current.active === 'pad';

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
        const el = document.activeElement;
        const plain = !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
        const slider = sliderOf(el);
        if (e.key === 'Enter' && plain && slider && (padInput() || grabbed())) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (!e.repeat) toggleGrab(slider);
          return;
        }
        if (e.key === 'Enter' && plain && padInput() && holdsMenu(el)) {
          // Mine until the key comes up (a tap) or the hold opens the menu.
          e.preventDefault();
          e.stopImmediatePropagation();
          if (e.repeat || keyHold) return;
          keyHold = {
            el,
            timer: setTimeout(() => {
              const at = keyHold?.el;
              keyHold = null;
              if (at?.isConnected) sendKey('ContextMenu', at);
            }, HOLD_MS),
          };
          return;
        }
      }
      if (e.key === 'Escape' && grabbed()) {
        // B (or Esc) ends adjusting the slider; it doesn't go back a page.
        e.preventDefault();
        e.stopImmediatePropagation();
        setGrab(null);
        return;
      }
      const dir = DIRECTION_KEYS[e.key];
      if (!dir || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const el = document.activeElement;
      const slider = sliderOf(el);
      if (slider && padInput() && grabbed() !== slider) {
        // Not adjusting it: the D-pad moves on, and the slider never sees the arrow.
        e.preventDefault();
        e.stopImmediatePropagation();
        moveFocus(dir, el, nav());
        return;
      }
      const axis = compositeAxis(el);
      if ((axis === 'x' || axis === 'y') && axis !== axisOf(dir) && moveFocus(dir, el, nav())) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !keyHold) return;
      const { el } = keyHold;
      endKeyHold();
      if (el.isConnected) activate(el);
    };
    // Bubble, on the document (before the app's window-level shortcuts): what no widget used.
    const onKeyNav = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key === 'Enter' && !isPadEvent(e) && isCheckbox(e.target)) {
        // A's own Enter is followed by a click (`activate`); a key's Enter isn't.
        e.preventDefault();
        if (!e.repeat) e.target.click();
        return;
      }
      const dir = DIRECTION_KEYS[e.key];
      if (!dir) return;
      const el = document.activeElement;
      if (ownsArrow(el, dir)) return;
      if (moveFocus(dir, el, nav())) e.preventDefault();
    };
    // Bubble, on the window: the one back handler. A keyboard Esc in a text field stays the
    // field's (as before); B from a controller goes back from anywhere.
    const onBack = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (!isPadEvent(e) && isTextEntry(e.target as Element | null)) return;
      if (goBack()) e.preventDefault();
    };
    const onPointer = () => {
      update({ kind: 'pointer' });
      setGrab(null);
    };
    // Focus moved off the slider being adjusted (up / down, a click, the dock hiding).
    const onFocusIn = () => void grabbed();

    window.addEventListener('keydown', onKeyCapture, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', endKeyHold);
    document.addEventListener('keydown', onKeyNav);
    window.addEventListener('keydown', onBack);
    window.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('focusin', onFocusIn);

    // ---- controllers: the Gamepad API and the shell's native pads ----
    const reader = new PadReader();
    let raf = 0;
    let running = false;
    let native: PadSnapshot[] = [];
    /** A held on a card or tile: the press waits for the release, or opens the menu. */
    let held: { el: HTMLElement; since: number } | null = null;
    /** Buttons that pressed a `data-pad-trigger` control: no repeats until they are let go. */
    const triggered = new Set<PadAction>();
    const settleTriggers = () => {
      for (const a of triggered) if (!reader.isHeld(a)) triggered.delete(a);
    };
    const settleHold = () => {
      if (!held) return;
      const { el, since } = held;
      if (!reader.isHeld('activate')) {
        held = null;
        if (el.isConnected) activate(el);
      } else if (now() - since >= HOLD_MS) {
        held = null;
        if (el.isConnected) sendKey('ContextMenu', el);
      }
    };
    const runPad = (a: PadAction, family: PadFamily) => {
      // The pad is the input even when its press echoes a key a Steam layout already sent.
      update({ kind: 'pad', family });
      if (!echo.current.accept('pad', a, now())) return;
      switch (a) {
        case 'up':
        case 'down':
        case 'left':
        case 'right':
          sendKey(ARROW[a]);
          return;
        case 'activate': {
          const el = document.activeElement;
          const slider = sliderOf(el);
          if (slider) {
            toggleGrab(slider);
            return;
          }
          if (holdsMenu(el)) {
            held = { el, since: now() };
            return;
          }
          if (activate(el) === 'typing' && el instanceof HTMLElement) typingRef.current?.(el);
          return;
        }
        case 'back':
          sendKey('Escape');
          return;
        default: {
          if (triggered.has(a)) return;
          const target = triggerFor(a);
          if (target) {
            triggered.add(a);
            if (!(target instanceof HTMLButtonElement && target.disabled)) target.click();
            return;
          }
          actionRef.current(a);
        }
      }
    };
    const webPads = (): PadSnapshot[] => {
      try {
        return Array.from(navigator.getGamepads?.() ?? [])
          .filter((g): g is Gamepad => g != null && g.connected !== false)
          .map(snapshotOf);
      } catch {
        return [];
      }
    };
    /** Read every pad once and run what was pressed. False when no pad is connected. */
    const step = (web: PadSnapshot[] = webPads()): boolean => {
      const pads = [...web, ...native];
      seenRef.current = pads.length;
      update({ kind: 'connected', connected: deckRef.current || pads.length > 0 });
      if (!pads.length) {
        reader.reset();
        held = null;
        triggered.clear();
        return false;
      }
      // Another window or Steam's overlay has the focus: presses there aren't ours.
      if (typeof document.hasFocus === 'function' && !document.hasFocus()) {
        reader.reset();
        held = null;
        triggered.clear();
      } else {
        const family = activeFamily(pads);
        for (const a of reader.step(pads, now())) runPad(a, family);
        settleHold();
        settleTriggers();
      }
      return true;
    };
    const frame = () => {
      raf = 0;
      const web = webPads();
      // Native pads report changes themselves: frames are only needed for the webview's pads
      // and for a held button's repeat.
      if (!step(web) || (!web.length && !reader.holding())) {
        running = false;
        return;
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
      if (webPads().length) start();
    }
    // Each native snapshot runs at once (a quick tap can fall between two frames), then the
    // frames take over while something is held.
    const unsubNative = nativeRef.current?.((pads) => {
      native = pads
        .filter((p) => p.connected !== false)
        .map((p) => ({ ...p, index: p.index + NATIVE_INDEX }));
      step();
      if (reader.holding()) start();
    });

    return () => {
      window.removeEventListener('keydown', onKeyCapture, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', endKeyHold);
      endKeyHold();
      document.removeEventListener('keydown', onKeyNav);
      window.removeEventListener('keydown', onBack);
      window.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('focusin', onFocusIn);
      setGrab(null);
      if (hasPadApi) window.removeEventListener('gamepadconnected', start);
      unsubNative?.();
      if (raf) window.cancelAnimationFrame(raf);
      running = false;
    };
  }, []);

  return { input, adjusting };
}
