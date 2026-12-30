import { afterEach, describe, expect, it, vi } from 'vitest';
import { tick } from './haptics';

const platform = (vibrate: unknown) =>
  Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate });

afterEach(() => {
  Reflect.deleteProperty(navigator, 'vibrate');
});

describe('tick', () => {
  it('is one short tick for each detent', () => {
    const vibrate = vi.fn();
    platform(vibrate);
    tick();
    tick(3);
    expect(vibrate.mock.calls).toEqual([[[8]], [[8, 60, 8, 60, 8]]]);
  });

  it('is nothing when no detent was passed', () => {
    const vibrate = vi.fn();
    platform(vibrate);
    tick(0);
    expect(vibrate).not.toHaveBeenCalled();
  });

  it('does nothing where the platform has no vibration, or refuses it', () => {
    expect(() => tick()).not.toThrow();
    platform(() => {
      throw new Error('not allowed');
    });
    expect(() => tick()).not.toThrow();
  });
});
