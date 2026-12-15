import { describe, expect, it } from 'vitest';
import {
  INITIAL_INPUT,
  KEY_GLYPHS,
  PAD_GLYPHS,
  glyphFor,
  nextInput,
  padFamily,
  type InputState,
} from './activeInput';

describe('padFamily', () => {
  it('recognises PlayStation pads by vendor id or name', () => {
    expect(padFamily('054c-0ce6-Wireless Controller')).toBe('playstation');
    expect(padFamily('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)')).toBe(
      'playstation',
    );
    expect(padFamily('Sony PLAYSTATION(R)3 Controller')).toBe('playstation');
  });

  it('gives Xbox pads, Steam virtual pads and the Deck the Xbox letters', () => {
    expect(padFamily('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)')).toBe('xbox');
    expect(padFamily('28de-11ff-Steam Virtual Gamepad')).toBe('xbox');
    expect(padFamily('Steam Deck')).toBe('xbox');
    expect(padFamily('Microsoft X-Box 360 pad')).toBe('xbox');
  });

  it('recognises Nintendo pads by vendor id or name', () => {
    expect(padFamily('057e-2009-Pro Controller')).toBe('nintendo');
    expect(padFamily('Nintendo Switch Pro Controller (057e:2009)')).toBe('nintendo');
    expect(padFamily('Joy-Con (L/R)')).toBe('nintendo');
  });

  it('falls back to generic', () => {
    expect(padFamily('0079-0006-Generic   USB  Joystick')).toBe('generic');
    expect(padFamily('')).toBe('generic');
  });
});

describe('nextInput', () => {
  const pad: InputState = { active: 'pad', family: 'playstation', padConnected: true };

  it('switches to the pad and remembers its family', () => {
    expect(
      nextInput({ ...INITIAL_INPUT, padConnected: true }, { kind: 'pad', family: 'playstation' }),
    ).toEqual(pad);
  });

  it('keeps the same object when nothing changes (no re-render)', () => {
    expect(nextInput(pad, { kind: 'pad', family: 'playstation' })).toBe(pad);
    expect(nextInput(INITIAL_INPUT, { kind: 'pointer' })).toBe(INITIAL_INPUT);
  });

  it('switches to the keyboard on a key, keeping the pad family for later', () => {
    expect(nextInput(INITIAL_INPUT, { kind: 'key', key: 'ArrowDown' })).toEqual({
      active: 'keyboard',
      family: 'xbox',
      padConnected: false,
    });
    expect(nextInput(pad, { kind: 'key', key: 'f' })).toEqual({
      active: 'keyboard',
      family: 'playstation',
      padConnected: true,
    });
  });

  it('keeps the controller for the keys a Steam layout sends for its D-pad, A and B', () => {
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape']) {
      expect(nextInput(pad, { kind: 'key', key })).toBe(pad);
    }
    expect(nextInput(pad, { kind: 'key', key: 'a' }).active).toBe('keyboard');
  });

  it('makes those keys the controller while one is connected, so its hints show', () => {
    // Steam's desktop layout: the app sees only Enter / Esc / arrows, but a pad is connected.
    const keys: InputState = { active: 'keyboard', family: 'xbox', padConnected: true };
    for (const key of ['ArrowDown', 'Enter', 'Escape']) {
      expect(nextInput(keys, { kind: 'key', key }).active).toBe('pad');
    }
    expect(nextInput(keys, { kind: 'key', key: 'q' }).active).toBe('keyboard');
    // No controller (or it went away): the arrows are a keyboard.
    expect(nextInput({ ...keys, padConnected: false }, { kind: 'key', key: 'ArrowDown' }).active).toBe(
      'keyboard',
    );
    expect(
      nextInput({ ...keys, active: 'pad', padConnected: false }, { kind: 'key', key: 'Enter' }).active,
    ).toBe('keyboard');
  });

  it('notes a controller connecting and going away without switching input', () => {
    const on = nextInput(INITIAL_INPUT, { kind: 'connected', connected: true });
    expect(on).toEqual({ ...INITIAL_INPUT, padConnected: true });
    expect(nextInput(on, { kind: 'connected', connected: true })).toBe(on);
    expect(nextInput(on, { kind: 'connected', connected: false })).toEqual(INITIAL_INPUT);
  });

  it('ignores modifier keys on their own', () => {
    expect(nextInput(pad, { kind: 'key', key: 'Shift' })).toBe(pad);
    expect(nextInput(pad, { kind: 'key', key: 'Control' })).toBe(pad);
  });

  it('switches to the pointer on a click or tap', () => {
    expect(nextInput(pad, { kind: 'pointer' })).toEqual({ ...pad, active: 'pointer' });
  });
});

describe('glyphFor', () => {
  it('shows controller glyphs while a pad is active', () => {
    const xbox: InputState = { active: 'pad', family: 'xbox', padConnected: false };
    expect(glyphFor(xbox, 'activate')).toEqual({ text: 'A', name: 'A' });
    expect(glyphFor(xbox, 'back')?.text).toBe('B');
    expect(glyphFor(xbox, 'prevTab')?.text).toBe('LB');
    expect(glyphFor(xbox, 'menu')).toEqual({ text: 'Menu', name: 'Menu button' });
  });

  it('gives PlayStation symbols spoken names', () => {
    const ps: InputState = { active: 'pad', family: 'playstation', padConnected: false };
    expect(glyphFor(ps, 'activate')).toEqual({ text: '✕', name: 'Cross' });
    expect(glyphFor(ps, 'back')).toEqual({ text: '○', name: 'Circle' });
    expect(glyphFor(ps, 'mute')).toEqual({ text: '□', name: 'Square' });
    expect(glyphFor(ps, 'fullscreen')).toEqual({ text: '△', name: 'Triangle' });
    expect(glyphFor(ps, 'nextTab')?.text).toBe('R1');
  });

  it('names each place by the letter printed there: X is the left button, Y the top one', () => {
    const at = (family: InputState['family']) => {
      const s: InputState = { active: 'pad', family, padConnected: true };
      return ['activate', 'back', 'mute', 'fullscreen'].map((a) => glyphFor(s, a as 'mute')?.text);
    };
    // Bottom, right, left, top.
    expect(at('xbox')).toEqual(['A', 'B', 'X', 'Y']);
    expect(at('playstation')).toEqual(['✕', '○', '□', '△']);
    expect(at('nintendo')).toEqual(['B', 'A', 'Y', 'X']);
    expect(glyphFor({ active: 'pad', family: 'nintendo', padConnected: true }, 'menu')).toEqual({
      text: '+',
      name: 'Plus button',
    });
  });

  it('numbers the buttons of a generic pad', () => {
    expect(glyphFor({ active: 'pad', family: 'generic', padConnected: false }, 'activate')).toEqual({
      text: '1',
      name: 'Button 1',
    });
  });

  it('shows keyboard keys otherwise, and nothing for actions without a key', () => {
    for (const active of ['keyboard', 'pointer'] as const) {
      const s: InputState = { active, family: 'xbox', padConnected: false };
      expect(glyphFor(s, 'activate')?.text).toBe('Enter');
      expect(glyphFor(s, 'back')).toEqual({ text: 'Esc', name: 'Escape' });
      expect(glyphFor(s, 'fullscreen')?.text).toBe('F');
      expect(glyphFor(s, 'mute')?.text).toBe('M');
      expect(glyphFor(s, 'prevTab')).toBeNull();
      expect(glyphFor(s, 'volumeUp')?.text).toBe('+');
    }
  });

  it('has a glyph for every action in every family', () => {
    for (const table of Object.values(PAD_GLYPHS)) {
      for (const action of Object.keys(KEY_GLYPHS)) expect(table[action as keyof typeof table]).toBeTruthy();
    }
  });
});
