import { describe, expect, it } from 'vitest';
import { ECHO_WINDOW_MS, EchoFilter, keyAction } from './dedupe';

describe('keyAction', () => {
  it('maps the keys a controller shares', () => {
    expect(keyAction('ArrowUp')).toBe('up');
    expect(keyAction('ArrowDown')).toBe('down');
    expect(keyAction('ArrowLeft')).toBe('left');
    expect(keyAction('ArrowRight')).toBe('right');
    expect(keyAction('Enter')).toBe('activate');
    expect(keyAction('Escape')).toBe('back');
    expect(keyAction('f')).toBeNull();
    expect(keyAction('Tab')).toBeNull();
  });
});

describe('EchoFilter', () => {
  it('drops the same action from the other source inside the window (lizard mode + Gamepad API)', () => {
    const f = new EchoFilter();
    expect(f.accept('key', 'down', 1000)).toBe(true);
    expect(f.accept('pad', 'down', 1000 + 16)).toBe(false);
  });

  it('works whichever source arrives first', () => {
    const f = new EchoFilter();
    expect(f.accept('pad', 'back', 0)).toBe(true);
    expect(f.accept('key', 'back', 30)).toBe(false);
  });

  it('lets repeats from one source through (a held key or direction)', () => {
    const f = new EchoFilter();
    expect(f.accept('key', 'down', 0)).toBe(true);
    expect(f.accept('key', 'down', 30)).toBe(true);
    expect(f.accept('pad', 'up', 0)).toBe(true);
    expect(f.accept('pad', 'up', 10)).toBe(true);
  });

  it('accepts the other source again after the window', () => {
    const f = new EchoFilter();
    f.accept('key', 'activate', 0);
    expect(f.accept('pad', 'activate', ECHO_WINDOW_MS)).toBe(true);
  });

  it('keeps actions apart', () => {
    const f = new EchoFilter();
    f.accept('key', 'down', 0);
    expect(f.accept('pad', 'up', 5)).toBe(true);
  });

  it('does not drop a press when the clock went backwards', () => {
    const f = new EchoFilter();
    f.accept('key', 'down', 500);
    expect(f.accept('pad', 'down', 400)).toBe(true);
  });
});
