/**
 * Which input the user is on (keyboard, pointer or a controller) and the button glyphs to
 * show for it (ez-002). Valve's rule: when a controller is the active input, hints show its
 * buttons, never keyboard keys. Pure; `useControllerInput.ts` feeds it events.
 */
import type { PadAction } from './gamepad';

export type PadFamily = 'xbox' | 'playstation' | 'generic';
export type ActiveInput = 'keyboard' | 'pointer' | 'pad';

export interface InputState {
  active: ActiveInput;
  /** The last controller seen (glyphs). A Steam Deck uses the Xbox letters A/B/X/Y. */
  family: PadFamily;
}

export const INITIAL_INPUT: InputState = { active: 'pointer', family: 'xbox' };

/**
 * Family from `Gamepad.id`. Browsers put the USB vendor id in it (`054c` Sony, `045e`
 * Microsoft, `28de` Valve) and usually the product name.
 */
export function padFamily(id: string): PadFamily {
  const s = id.toLowerCase();
  if (/054c|playstation|dualshock|dualsense|sony|\bps[345]\b/.test(s)) return 'playstation';
  if (/045e|28de|xbox|xinput|microsoft|valve|steam|deck/.test(s)) return 'xbox';
  return 'generic';
}

/** Keys a Steam Deck sends from its controls under Steam's keyboard-style layouts. */
const PAD_LIKE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape']);

export type InputEvent =
  { kind: 'pad'; family: PadFamily } | { kind: 'pointer' } | { kind: 'key'; key: string };

/**
 * The next state. In TV mode the arrows, Enter and Esc are what the Deck's D-pad, A and B send,
 * so they keep (or bring) controller glyphs; any other key means a real keyboard.
 */
export function nextInput(state: InputState, ev: InputEvent, tv: boolean): InputState {
  switch (ev.kind) {
    case 'pad':
      return state.active === 'pad' && state.family === ev.family
        ? state
        : { active: 'pad', family: ev.family };
    case 'pointer':
      return state.active === 'pointer' ? state : { ...state, active: 'pointer' };
    case 'key': {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(ev.key)) return state;
      const active: ActiveInput = tv && PAD_LIKE_KEYS.has(ev.key) ? 'pad' : 'keyboard';
      return state.active === active ? state : { ...state, active };
    }
  }
}

/** Actions a hint can name. `move` is the D-pad / left stick. */
export type HintAction = PadAction | 'move';

type GlyphTable = Record<HintAction, string>;

const MOVE = 'D-pad';

/** Short labels on the glyph chips, per controller family. */
export const PAD_GLYPHS: Record<PadFamily, GlyphTable> = {
  xbox: {
    activate: 'A',
    back: 'B',
    audio: 'X',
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
    audio: '□',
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
  generic: {
    activate: '1',
    back: '2',
    audio: '3',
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
  xbox: { menu: 'Menu button', view: 'View button' },
  playstation: {
    activate: 'Cross',
    back: 'Circle',
    audio: 'Square',
    fullscreen: 'Triangle',
    menu: 'Options button',
    view: 'Create button',
  },
  generic: {
    activate: 'Button 1',
    back: 'Button 2',
    audio: 'Button 3',
    fullscreen: 'Button 4',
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
  audio: 'V',
  fullscreen: 'F',
  prevTab: null,
  nextTab: null,
  // In TV mode the arrows move focus; the volume is on the control bar.
  volumeDown: null,
  volumeUp: null,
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
