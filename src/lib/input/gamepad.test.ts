import { describe, expect, it } from 'vitest';
import {
  BTN,
  DEFAULT_BUTTON_MAP,
  DEFAULT_PAD_CONFIG,
  PadReader,
  heldActions,
  stickDirection,
  type PadSnapshot,
} from './gamepad';

/** A standard-mapping pad with the given buttons held (and optional stick / trigger values). */
function pad(
  held: number[] = [],
  o: { axes?: number[]; values?: Record<number, number>; mapping?: string; index?: number; id?: string } = {},
): PadSnapshot {
  const buttons = Array.from({ length: 17 }, (_, i) => {
    const value = o.values?.[i] ?? (held.includes(i) ? 1 : 0);
    return { pressed: held.includes(i), value };
  });
  return {
    index: o.index ?? 0,
    id: o.id ?? 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
    mapping: o.mapping ?? 'standard',
    connected: true,
    buttons,
    axes: o.axes ?? [0, 0, 0, 0],
  };
}

describe('default button map', () => {
  it('matches docs/CONTROLLER.md', () => {
    expect(DEFAULT_BUTTON_MAP[BTN.A]).toBe('activate');
    expect(DEFAULT_BUTTON_MAP[BTN.B]).toBe('back');
    expect(DEFAULT_BUTTON_MAP[BTN.X]).toBe('mute');
    expect(DEFAULT_BUTTON_MAP[BTN.Y]).toBe('fullscreen');
    expect(DEFAULT_BUTTON_MAP[BTN.LB]).toBe('prevTab');
    expect(DEFAULT_BUTTON_MAP[BTN.RB]).toBe('nextTab');
    expect(DEFAULT_BUTTON_MAP[BTN.LT]).toBe('volumeDown');
    expect(DEFAULT_BUTTON_MAP[BTN.RT]).toBe('volumeUp');
    expect(DEFAULT_BUTTON_MAP[BTN.VIEW]).toBe('view');
    expect(DEFAULT_BUTTON_MAP[BTN.MENU]).toBe('menu');
    expect([12, 13, 14, 15].map((i) => DEFAULT_BUTTON_MAP[i])).toEqual(['up', 'down', 'left', 'right']);
    // R3, the right-stick click (standard button 11), pins or unpins the focused tile.
    expect(DEFAULT_BUTTON_MAP[BTN.R3]).toBe('pin');
    expect(BTN.R3).toBe(11);
    expect([...heldActions([pad([BTN.R3])])]).toEqual(['pin']);
  });

  it('never binds the guide / Steam button (Steam keeps it, and the QAM button, for itself)', () => {
    expect(DEFAULT_BUTTON_MAP[BTN.HOME]).toBeUndefined();
    expect(heldActions([pad([BTN.HOME])]).size).toBe(0);
    // L3 stays unbound; only R3 of the stick clicks has a job.
    expect(DEFAULT_BUTTON_MAP[BTN.L3]).toBeUndefined();
    expect(heldActions([pad([BTN.L3])]).size).toBe(0);
    // Back grips and anything past the standard 17 buttons do nothing either.
    const extra = pad();
    extra.buttons = [...extra.buttons, { pressed: true, value: 1 }, { pressed: true, value: 1 }];
    expect(heldActions([extra]).size).toBe(0);
  });
});

describe('stickDirection', () => {
  it('ignores travel inside the deadzone', () => {
    expect(stickDirection(0.49, 0, 0.5)).toBeNull();
    expect(stickDirection(-0.3, 0.4, 0.5)).toBeNull();
    expect(stickDirection(0, 0, 0.5)).toBeNull();
  });

  it('takes the stronger axis past the deadzone', () => {
    expect(stickDirection(0.9, 0.2, 0.5)).toBe('right');
    expect(stickDirection(-0.6, 0.1, 0.5)).toBe('left');
    expect(stickDirection(0.3, -0.8, 0.5)).toBe('up');
    expect(stickDirection(-0.2, 0.7, 0.5)).toBe('down');
    expect(stickDirection(0.5, 0, 0.5)).toBe('right');
  });

  it('treats a missing or broken axis as centred', () => {
    expect(stickDirection(Number.NaN, 0.9, 0.5)).toBe('down');
    expect(stickDirection(Number.NaN, Number.NaN, 0.5)).toBeNull();
  });
});

describe('heldActions', () => {
  it('maps buttons and the left stick to actions', () => {
    expect([...heldActions([pad([BTN.A, BTN.RB])])].sort()).toEqual(['activate', 'nextTab']);
    expect([...heldActions([pad([], { axes: [0, -1, 0, 0] })])]).toEqual(['up']);
  });

  it('ignores the right stick', () => {
    expect(heldActions([pad([], { axes: [0, 0, 1, 1] })]).size).toBe(0);
  });

  it('reads the analog triggers against the trigger threshold', () => {
    expect(heldActions([pad([], { values: { [BTN.LT]: 0.3 } })]).has('volumeDown')).toBe(false);
    expect(heldActions([pad([], { values: { [BTN.LT]: 0.6 } })]).has('volumeDown')).toBe(true);
    expect(heldActions([pad([BTN.RT])]).has('volumeUp')).toBe(true);
  });

  it('merges every connected pad, so a pad seen twice acts once', () => {
    const real = pad([BTN.B], { index: 0 });
    const steamVirtual = pad([BTN.B], { index: 1, id: '28de-11ff-Steam Virtual Gamepad' });
    expect([...heldActions([real, steamVirtual])]).toEqual(['back']);
    expect([...heldActions([null, real, null])]).toEqual(['back']);
  });

  it('skips disconnected pads', () => {
    expect(heldActions([{ ...pad([BTN.A]), connected: false }]).size).toBe(0);
  });

  it('uses only the face buttons and the left stick on a non-standard pad', () => {
    const odd = pad([0, 1, 2, 3, 4, 5, 8, 9, 12], { mapping: '' });
    expect([...heldActions([odd])].sort()).toEqual(['activate', 'back', 'fullscreen', 'mute']);
    expect([...heldActions([pad([], { mapping: '', axes: [1, 0] })])]).toEqual(['right']);
  });
});

describe('PadReader', () => {
  const { repeatDelayMs: delay, repeatIntervalMs: every } = DEFAULT_PAD_CONFIG;

  it('fires once on the press edge, not while a button is held', () => {
    const r = new PadReader();
    expect(r.step([pad([BTN.A])], 0)).toEqual(['activate']);
    expect(r.step([pad([BTN.A])], 16)).toEqual([]);
    expect(r.step([pad([BTN.A])], 5000)).toEqual([]);
  });

  it('fires again after a release and a new press', () => {
    const r = new PadReader();
    r.step([pad([BTN.Y])], 0);
    expect(r.step([pad()], 16)).toEqual([]);
    expect(r.step([pad([BTN.Y])], 32)).toEqual(['fullscreen']);
  });

  it('repeats a held direction after the delay, then on the interval', () => {
    const r = new PadReader();
    const down = [pad([BTN.DOWN])];
    expect(r.step(down, 0)).toEqual(['down']);
    expect(r.step(down, delay - 1)).toEqual([]);
    expect(r.step(down, delay)).toEqual(['down']);
    expect(r.step(down, delay + every - 1)).toEqual([]);
    expect(r.step(down, delay + every)).toEqual(['down']);
    expect(r.step(down, delay + 2 * every)).toEqual(['down']);
  });

  it('repeats a held stick and the volume triggers, but not A, B or the bumpers', () => {
    const r = new PadReader();
    const held = [pad([BTN.A, BTN.B, BTN.RB, BTN.RT], { axes: [-1, 0, 0, 0] })];
    expect(r.step(held, 0).sort()).toEqual(['activate', 'back', 'left', 'nextTab', 'volumeUp']);
    expect(r.step(held, delay).sort()).toEqual(['left', 'volumeUp']);
  });

  it('does not count the stick wobbling around the deadzone as a hold', () => {
    const r = new PadReader();
    expect(r.step([pad([], { axes: [0.8, 0] })], 0)).toEqual(['right']);
    expect(r.step([pad([], { axes: [0.3, 0] })], 50)).toEqual([]);
    expect(r.step([pad([], { axes: [0.8, 0] })], 100)).toEqual(['right']);
  });

  it('starts over after reset (focus came back to the window)', () => {
    const r = new PadReader();
    r.step([pad([BTN.A])], 0);
    r.reset();
    expect(r.step([pad([BTN.A])], 10)).toEqual(['activate']);
  });

  it('honours a custom config', () => {
    const r = new PadReader({
      deadzone: 0.2,
      triggerThreshold: 0.9,
      repeatDelayMs: 100,
      repeatIntervalMs: 50,
    });
    expect(r.step([pad([], { axes: [0.3, 0] })], 0)).toEqual(['right']);
    expect(r.step([pad([], { axes: [0.3, 0] })], 100)).toEqual(['right']);
    expect(r.step([pad([], { values: { [BTN.LT]: 0.8 } })], 200)).toEqual([]);
  });
});
