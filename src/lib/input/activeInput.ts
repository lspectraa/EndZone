/**
 * Which input the user is on (keyboard, pointer or a controller) and the button glyphs to
 * show for it (ez-002). Valve's rule: when a controller is the active input, hints show its
 * buttons, never keyboard keys. Pure; `useControllerInput.ts` feeds it events.
 */
import type { PadAction } from './gamepad';

export type PadFamily = 'xbox' | 'playstation' | 'nintendo' | 'generic';
export type ActiveInput = 'keyboard' | 'pointer' | 'pad';

export interface InputState {
  active: ActiveInput;
  /** The last controller seen (glyphs). A Steam Deck uses the Xbox letters A/B/X/Y. */
  family: PadFamily;
  /**
   * A controller is connected (the webview or the shell sees one), or this is a Steam Deck in
   * Game Mode, whose controls are always there.
   */
  padConnected: boolean;
}

export const INITIAL_INPUT: InputState = { active: 'pointer', family: 'xbox', padConnected: false };

/**
 * Family from `Gamepad.id`. Browsers (and the shell) put the USB vendor id in it (`054c` Sony,
 * `057e` Nintendo, `045e` Microsoft, `28de` Valve) and usually the product name.
 */
export function padFamily(id: string): PadFamily {
  const s = id.toLowerCase();
  if (/054c|playstation|dualshock|dualsense|sony|\bps[345]\b/.test(s)) return 'playstation';
  if (/057e|nintendo|switch|joy-?con/.test(s)) return 'nintendo';
  if (/045e|28de|xbox|xinput|microsoft|valve|steam|deck/.test(s)) return 'xbox';
  return 'generic';
}

/** Keys a Steam layout sends for the D-pad, A and B (keyboard-style layouts, Desktop controls). */
const PAD_LIKE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape']);

export type InputEvent =
  | { kind: 'pad'; family: PadFamily }
  | { kind: 'pointer' }
  | { kind: 'key'; key: string }
  | { kind: 'connected'; connected: boolean };

/**
 * The next state. The arrows, Enter and Esc are what a Steam layout sends for its D-pad, A and
 * B: while a controller is connected (or on a Deck) they make it the input, so its hints show
 * even when only the keys reach the app. Any other key, or those keys with no controller left,
 * means a real keyboard.
 */
export function nextInput(state: InputState, ev: InputEvent): InputState {
  switch (ev.kind) {
    case 'pad':
      return state.active === 'pad' && state.family === ev.family
        ? state
        : { ...state, active: 'pad', family: ev.family };
    case 'pointer':
      return state.active === 'pointer' ? state : { ...state, active: 'pointer' };
    case 'connected':
      return state.padConnected === ev.connected ? state : { ...state, padConnected: ev.connected };
    case 'key': {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(ev.key)) return state;
      if (PAD_LIKE_KEYS.has(ev.key) && state.padConnected)
        return state.active === 'pad' ? state : { ...state, active: 'pad' };
      return state.active === 'keyboard' ? state : { ...state, active: 'keyboard' };
    }
  }
}

/** Actions a hint can name. `move` is the D-pad / left stick. */
export type HintAction = PadAction | 'move';

type GlyphTable = Record<HintAction, string>;

const MOVE = 'D-pad';

/**
 * Short labels on the glyph chips, per controller family. Buttons go by position (`gamepad.ts`),
 * so each family names the button in that place: the left face button is X on Xbox, □ on
 * PlayStation and Y on Nintendo.
 */
export const PAD_GLYPHS: Record<PadFamily, GlyphTable> = {
  xbox: {
    activate: 'A',
    back: 'B',
    mute: 'X',
    pin: 'R3',
    fullscreen: 'Y',
    prevTab: 'LB',
    nextTab: 'RB',
    volumeDown: 'LT',
    volumeUp: 'RT',
    menu: 'Menu',
    view: 'View',
    move: MOVE,
    up: MOVE,
    down: MOVE,
    left: MOVE,
    right: MOVE,
  },
  playstation: {
    activate: '✕',
    back: '○',
    mute: '□',
    pin: 'R3',
    fullscreen: '△',
    prevTab: 'L1',
    nextTab: 'R1',
    volumeDown: 'L2',
    volumeUp: 'R2',
    menu: 'Options',
    view: 'Create',
    move: MOVE,
    up: MOVE,
    down: MOVE,
    left: MOVE,
    right: MOVE,
  },
  nintendo: {
    activate: 'B',
    back: 'A',
    mute: 'Y',
    pin: 'RS',
    fullscreen: 'X',
    prevTab: 'L',
    nextTab: 'R',
    volumeDown: 'ZL',
    volumeUp: 'ZR',
    menu: '+',
    view: '−',
    move: MOVE,
    up: MOVE,
    down: MOVE,
    left: MOVE,
    right: MOVE,
  },
  generic: {
    activate: '1',
    back: '2',
    mute: '3',
    pin: 'R3',
    fullscreen: '4',
    prevTab: 'L1',
    nextTab: 'R1',
    volumeDown: 'L2',
    volumeUp: 'R2',
    menu: 'Start',
    view: 'Select',
    move: MOVE,
    up: MOVE,
    down: MOVE,
    left: MOVE,
    right: MOVE,
  },
};

/** Spoken names, for the chips' accessible text (a screen reader shouldn't read "○"). */
export const PAD_GLYPH_NAMES: Record<PadFamily, Partial<GlyphTable>> = {
  xbox: { pin: 'Right stick click', menu: 'Menu button', view: 'View button' },
  playstation: {
    activate: 'Cross',
    back: 'Circle',
    mute: 'Square',
    fullscreen: 'Triangle',
    pin: 'Right stick click',
    menu: 'Options button',
    view: 'Create button',
  },
  nintendo: {
    activate: 'B button',
    back: 'A button',
    mute: 'Y button',
    fullscreen: 'X button',
    pin: 'Right stick click',
    menu: 'Plus button',
    view: 'Minus button',
  },
  generic: {
    activate: 'Button 1',
    back: 'Button 2',
    mute: 'Button 3',
    fullscreen: 'Button 4',
    pin: 'Right stick click',
    menu: 'Start button',
    view: 'Select button',
  },
};

/**
 * The keyboard equivalents (`src/lib/keyShortcuts.ts` and App's key map). `null`: no key, the
 * hint is left out on a keyboard.
 */
export const KEY_GLYPHS: Record<HintAction, string | null> = {
  activate: 'Enter',
  back: 'Esc',
  mute: 'M',
  // Enter pins a focused multiview tile; elsewhere it selects, so the legend leaves it out.
  pin: null,
  fullscreen: 'F',
  prevTab: null,
  nextTab: null,
  volumeDown: '−',
  volumeUp: '+',
  menu: null,
  view: null,
  move: 'Arrows',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
};

/** The glyph for an action on the active input, or null when that input has no binding. */
export function glyphFor(state: InputState, action: HintAction): { text: string; name: string } | null {
  if (state.active === 'pad') {
    const text = PAD_GLYPHS[state.family][action];
    return { text, name: PAD_GLYPH_NAMES[state.family][action] ?? text };
  }
  const key = KEY_GLYPHS[action];
  return key == null ? null : { text: key, name: key === 'Esc' ? 'Escape' : key };
}
