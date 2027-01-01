import { describe, expect, it } from 'vitest';
import type { UiSnapshot } from '../types';
import { BrowserBridge } from './browser';
import { PREVIEW_PROMO_ID, SLOT_REFUSAL } from './browserSlots';

/** Frame 47 of the demo timeline: tile 5 (index 4) is the program with the audio, tile 2 (index 1)
 * is in a commercial; the recording (core slot layer, 4 screens) shows tiles 1, 3, 4, 0. */
async function open(query = '') {
  const b = new BrowserBridge(2000, `?frame=47&freeze=1&${query}`);
  let last: UiSnapshot | null = null;
  const stop = b.subscribe((s) => (last = s));
  await new Promise<void>((ok) => {
    const wait = () => (last ? ok() : setTimeout(wait, 5));
    wait();
  });
  const on = async (capacity = 4, unplayable: number[] = []) => {
    const r = await b.command({ type: 'set_slots', capacity, unplayable });
    expect(r.ok).toBe(true);
  };
  return { b, snap: () => last!, slots: () => last!.slots!, on, stop };
}

describe('browser preview: the phone screens (approximate mirror of director/slots.rs)', () => {
  it('stays off until the phone asks, so the desktop preview has no slot view', async () => {
    const { b, snap, stop } = await open();
    expect(snap().slots).toBeUndefined();
    expect(await b.command({ type: 'pin_slot', tile: 1 })).toEqual({ ok: false, message: SLOT_REFUSAL.off });
    stop();
  });

  it('shows the recorded core decision at 4 screens, the commercial tile kept in its grace', async () => {
    const { on, slots, stop } = await open();
    await on();
    expect(slots().order).toEqual([1, 3, 4, 0]);
    expect(slots().guards).toMatchObject({ 1: 'break', 4: 'listening' });
    expect(slots().candidates.find((c) => c.tile === 1)?.phase).toBe('break');
    stop();
  });

  it('fewer screens keep the program and the audio tile; unplayable tiles drop out', async () => {
    const { on, slots, stop } = await open();
    await on(2);
    expect(slots().capacity).toBe(2);
    expect(slots().order).toHaveLength(2);
    expect(slots().order).toContain(4);
    await on(4, [3]);
    expect(slots().order).not.toContain(3);
    expect(slots().candidates.map((c) => c.tile)).not.toContain(3);
    stop();
  });

  it('a stream that will not play stays off, even the program', async () => {
    const { on, slots, stop } = await open();
    await on();
    expect(slots().order).toContain(4);
    await on(4, [4]);
    expect(slots().order).not.toContain(4);
    expect(slots().order).toHaveLength(4);
    await on(4, []);
    expect(slots().order).not.toContain(4);
    stop();
  });

  it('asking for a game brings it back after the user swapped it out or removed it', async () => {
    const { b, on, slots, snap, stop } = await open();
    await on();
    const incoming = [2, 5, 6].find((t) => !slots().order.includes(t))!;
    expect((await b.command({ type: 'swap_slot', outgoing: 1, incoming })).ok).toBe(true);
    expect(slots().order).not.toContain(1);
    expect((await b.command({ type: 'feature', tile: 1 })).ok).toBe(true);
    expect(snap().featured).toBe(1);
    expect(slots().order).toContain(1);
    expect((await b.command({ type: 'remove_slot', tile: 3 })).ok).toBe(true);
    expect(slots().order).not.toContain(3);
    expect((await b.command({ type: 'feature', tile: 3 })).ok).toBe(true);
    expect(slots().order).toContain(3);
    stop();
  });

  it('pins leave room for the program and the director', async () => {
    const { b, on, slots, stop } = await open();
    await on();
    expect(await b.command({ type: 'pin_slot', tile: 2 })).toEqual({
      ok: false,
      message: SLOT_REFUSAL.notShown,
    });
    expect((await b.command({ type: 'pin_slot', tile: 1 })).ok).toBe(true);
    expect((await b.command({ type: 'pin_slot', tile: 3 })).ok).toBe(true);
    expect(slots().pins).toEqual([1, 3]);
    expect(slots().guards[3]).toBe('pinned');
    // Three pins fit beside the program (it holds the audio too); a fourth would leave no
    // unpinned screen.
    expect((await b.command({ type: 'pin_slot', tile: 0 })).ok).toBe(true);
    expect(await b.command({ type: 'pin_slot', tile: 4 })).toEqual({
      ok: false,
      message: SLOT_REFUSAL.pinLimit,
    });
    expect((await b.command({ type: 'pin_slot', tile: 3 })).ok).toBe(true);
    expect(slots().pins).toEqual([1, 0]);
    stop();
  });

  it('the program can go, with its pin and the audio, and the recording does not bring it back', async () => {
    for (const director of [true, false]) {
      const { b, on, slots, snap, stop } = await open();
      await on();
      expect((await b.command({ type: 'set_director', on: director })).ok).toBe(true);
      expect((await b.command({ type: 'toggle_pin', tile: 4 })).ok).toBe(true);
      expect([snap().featured, snap().audioTile, snap().pinned]).toEqual([4, 4, 4]);
      expect(await b.command({ type: 'remove_slot', tile: 4 })).toEqual({ ok: true, message: null });
      expect(slots().order).not.toContain(4);
      expect(slots().order).toHaveLength(4);
      expect(snap().pinned).toBeNull();
      expect(slots().order).toContain(snap().featured);
      expect(snap().audioTile).toBe(snap().featured);
      // All of them, one after the other. The last one leaves an empty wall.
      for (let left = slots().candidates.length - 1; left > 0; left -= 1) {
        const tile = snap().featured!;
        expect((await b.command({ type: 'remove_slot', tile })).ok).toBe(true);
        expect(slots().order).not.toContain(tile);
      }
      expect([slots().order, snap().featured, snap().audioTile]).toEqual([[], null, null]);
      stop();
    }
  });

  it('swapping the program hands it to the game that takes its screen', async () => {
    const { b, on, slots, snap, stop } = await open();
    await on();
    const at = slots().order.indexOf(4);
    const incoming = [2, 5, 6].find((t) => !slots().order.includes(t))!;
    expect((await b.command({ type: 'swap_slot', outgoing: 4, incoming })).ok).toBe(true);
    expect(slots().order.indexOf(incoming)).toBe(at);
    expect(slots().order).not.toContain(4);
    expect([snap().featured, snap().audioTile]).toEqual([incoming, incoming]);
    stop();
  });

  it('remove, swap and add follow the core refusals and keep a removed game off', async () => {
    const { b, on, slots, stop } = await open();
    await on();
    expect((await b.command({ type: 'remove_slot', tile: 3 })).ok).toBe(true);
    expect(slots().order).not.toContain(3);
    expect(slots().order).toHaveLength(4);
    expect(await b.command({ type: 'swap_slot', outgoing: 1, incoming: 0 })).toEqual({
      ok: false,
      message: SLOT_REFUSAL.alreadyShown,
    });
    const before = slots().order;
    const incoming = [2, 5, 6].find((t) => !before.includes(t))!;
    expect((await b.command({ type: 'swap_slot', outgoing: 1, incoming })).ok).toBe(true);
    expect(slots().order.indexOf(incoming)).toBe(before.indexOf(1));
    expect(await b.command({ type: 'add_slot', tile: incoming })).toEqual({
      ok: false,
      message: SLOT_REFUSAL.alreadyShown,
    });
    expect((await b.command({ type: 'add_slot', tile: 3 })).ok).toBe(true);
    expect(slots().order).toContain(3);
    expect(slots().order).toHaveLength(4);
    stop();
  });

  it('trade_slots swaps two shown screens, as the core does', async () => {
    const { b, on, slots, stop } = await open();
    await on();
    const before = slots().order;
    const [a, z] = [before[0]!, before[before.length - 1]!];
    expect((await b.command({ type: 'trade_slots', a, b: z })).ok).toBe(true);
    const want = before.slice();
    want[0] = z;
    want[want.length - 1] = a;
    expect(slots().order).toEqual(want);
    const off = [0, 1, 2, 3, 4, 5, 6].find((t) => !want.includes(t))!;
    expect(await b.command({ type: 'trade_slots', a, b: off })).toEqual({
      ok: false,
      message: SLOT_REFUSAL.notShown,
    });
    expect(await b.command({ type: 'trade_slots', a, b: a })).toEqual({
      ok: false,
      message: SLOT_REFUSAL.alreadyShown,
    });
    stop();
  });

  it('promo=1 shows one director promotion; Keep puts the old game back', async () => {
    const { b, on, slots, stop } = await open('promo=1');
    await on();
    const p = slots().last!;
    expect(p).toMatchObject({ id: PREVIEW_PROMO_ID, kind: 'margin' });
    expect(slots().order).toContain(p.incoming);
    expect(slots().order).not.toContain(p.outgoing);
    expect((await b.command({ type: 'keep_slot', id: p.id })).ok).toBe(true);
    expect(slots().last).toBeNull();
    expect(slots().order).toContain(p.outgoing);
    expect(slots().order).not.toContain(p.incoming);
    expect(await b.command({ type: 'keep_slot', id: p.id })).toEqual({
      ok: false,
      message: SLOT_REFUSAL.expired,
    });
    stop();
  });

  it('tiles=8: the preview eighth tile is a candidate too', async () => {
    const { on, slots, stop } = await open('tiles=8');
    await on();
    expect(slots().candidates.map((c) => c.tile)).toContain(7);
    stop();
  });
});
