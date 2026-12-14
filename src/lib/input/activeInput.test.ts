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

  it('falls back to generic', () => {
    expect(padFamily('0079-0006-Generic   USB  Joystick')).toBe('generic');
    expect(padFamily('')).toBe('generic');
  });
});

describe('nextInput', () => {
  const pad: InputState = { active: 'pad', family: 'playstation' };

  it('switches to the pad and remembers its family', () => {
    expect(nextInput(INITIAL_INPUT, { kind: 'pad', family: 'playstation' }, false)).toEqual(pad);
  });

  it('keeps the same object when nothing changes (no re-render)', () => {
    expect(nextInput(pad, { kind: 'pad', family: 'playstation' }, false)).toBe(pad);
    expect(nextInput(INITIAL_INPUT, { kind: 'pointer' }, false)).toBe(INITIAL_INPUT);
  });

  it('switches to the keyboard on any key off TV mode, keeping the pad family for later', () => {
    expect(nextInput(pad, { kind: 'key', key: 'ArrowDown' }, false)).toEqual({
      active: 'keyboard',
      family: 'playstation',
    });
    expect(nextInput(pad, { kind: 'key', key: 'f' }, false).active).toBe('keyboard');
  });

  it('treats the keys a Deck sends from its controls as the pad in TV mode', () => {
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape']) {
      expect(nextInput(INITIAL_INPUT, { kind: 'key', key }, true).active).toBe('pad');
    }
    expect(nextInput(pad, { kind: 'key', key: 'a' }, true).active).toBe('keyboard');
  });

  it('ignores modifier keys on their own', () => {
    expect(nextInput(pad, { kind: 'key', key: 'Shift' }, false)).toBe(pad);
    expect(nextInput(pad, { kind: 'key', key: 'Control' }, false)).toBe(pad);
  });

  it('switches to the pointer on a click or tap', () => {
    expect(nextInput(pad, { kind: 'pointer' }, true)).toEqual({ active: 'pointer', family: 'playstation' });
  });
});

describe('glyphFor', () => {
  it('shows controller glyphs while a pad is active', () => {
    const xbox: InputState = { active: 'pad', family: 'xbox' };
    expect(glyphFor(xbox, 'activate')).toEqual({ text: 'A', name: 'A' });
    expect(glyphFor(xbox, 'back')?.text).toBe('B');
    expect(glyphFor(xbox, 'prevTab')?.text).toBe('LB');
    expect(glyphFor(xbox, 'menu')).toEqual({ text: 'Menu', name: 'Menu button' });
  });

  it('gives PlayStation symbols spoken names', () => {
    const ps: InputState = { active: 'pad', family: 'playstation' };
    expect(glyphFor(ps, 'activate')).toEqual({ text: '✕', name: 'Cross' });
    expect(glyphFor(ps, 'back')).toEqual({ text: '○', name: 'Circle' });
    expect(glyphFor(ps, 'audio')).toEqual({ text: '□', name: 'Square' });
    expect(glyphFor(ps, 'fullscreen')).toEqual({ text: '△', name: 'Triangle' });
    expect(glyphFor(ps, 'nextTab')?.text).toBe('R1');
  });

  it('numbers the buttons of a generic pad', () => {
    expect(glyphFor({ active: 'pad', family: 'generic' }, 'activate')).toEqual({
      text: '1',
      name: 'Button 1',
    });
  });

  it('shows keyboard keys otherwise, and nothing for actions without a key', () => {
    for (const active of ['keyboard', 'pointer'] as const) {
      const s: InputState = { active, family: 'xbox' };
      expect(glyphFor(s, 'activate')?.text).toBe('Enter');
      expect(glyphFor(s, 'back')).toEqual({ text: 'Esc', name: 'Escape' });
      expect(glyphFor(s, 'fullscreen')?.text).toBe('F');
      expect(glyphFor(s, 'audio')?.text).toBe('V');
      expect(glyphFor(s, 'prevTab')).toBeNull();
    }
  });

  it('has a glyph for every action in every family', () => {
    for (const table of Object.values(PAD_GLYPHS)) {
      for (const action of Object.keys(KEY_GLYPHS)) expect(table[action as keyof typeof table]).toBeTruthy();
    }
  });
});
