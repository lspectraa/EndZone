import { describe, expect, it, vi } from 'vitest';
import cases from '../../crates/endzone-core/fixtures/patch.json';
import type { UiSnapshot } from '../types';
import { applyPatch, SnapshotFeed, type Patch, type Update, type Whole } from './patch';

describe('applyPatch', () => {
  // The core writes these patches (`patch.rs`, the_pages_fixture_is_what_this_writes).
  it.each(cases as { name: string; old: unknown; new: unknown; patch: Patch }[])(
    '$name',
    ({ old, new: want, patch }) => {
      const before = structuredClone(old);
      expect(applyPatch(old, patch)).toEqual(want);
      expect(old).toEqual(before);
    },
  );

  it('keeps every object the patch does not reach', () => {
    const old = { games: [{ id: 'a' }, { id: 'b', score: 0 }], news: [{ id: 'n' }], now: 1 };
    const next = applyPatch(old, { set: { now: 2 }, in: { games: { in: { 1: { set: { score: 7 } } } } } });
    expect(next.news).toBe(old.news);
    expect(next.games[0]).toBe(old.games[0]);
    expect(next.games[1]).not.toBe(old.games[1]);
    expect(Array.isArray(next.games)).toBe(true);
    expect(next.games).toHaveLength(2);
  });

  // `patch.rs`, a_new_moment_is_sent_without_the_ones_before_it.
  it('adds a new moment after the ones it has', () => {
    const old = { moments: [{ id: 1 }, { id: 2, label: 'Touchdown' }] };
    const next = applyPatch(old, {
      in: { moments: { set: { 2: { id: 3 } }, in: { 1: { set: { label: 'Go-ahead touchdown' } } } } },
    });
    expect(next.moments).toEqual([{ id: 1 }, { id: 2, label: 'Go-ahead touchdown' }, { id: 3 }]);
    expect(next.moments[0]).toBe(old.moments[0]);
    expect(old.moments).toHaveLength(2);
  });
});

/** A shell that has sent `seq` updates. Each one sets `now` to its number. */
const at = (now: number) => ({ now }) as UiSnapshot;
const whole = (seq: number): Whole => ({ seq, snapshot: at(seq) });
const change = (seq: number): Update => ({ seq, base: seq - 1, patch: { set: { now: seq } } });

function feed() {
  const reads: { answer: (w: Whole) => void; fail: () => void }[] = [];
  const shown: number[] = [];
  const read = vi.fn(
    () => new Promise<Whole>((answer, no) => reads.push({ answer, fail: () => no(new Error('no')) })),
  );
  const f = new SnapshotFeed(read, (s) => shown.push(s.now));
  void f.start();
  const settled = () => new Promise((ok) => setTimeout(ok));
  return { f, reads, shown, settled };
}

describe('SnapshotFeed', () => {
  it('starts from the whole snapshot and follows the changes', async () => {
    const { f, reads, shown, settled } = feed();
    reads[0]?.answer(whole(4));
    await settled();
    f.take(change(5));
    f.take(change(6));
    expect(shown).toEqual([4, 5, 6]);
    expect(reads).toHaveLength(1);
  });

  it('puts changes that came during the read on top of the answer, once', async () => {
    const { f, reads, shown, settled } = feed();
    f.take(change(4));
    f.take(change(5));
    f.take(change(6));
    reads[0]?.answer(whole(5));
    await settled();
    expect(shown).toEqual([6]);
    f.take(change(7));
    expect(shown).toEqual([6, 7]);
    expect(reads).toHaveLength(1);
  });

  it('reads again after a missed change, and drops the late one', async () => {
    const { f, reads, shown, settled } = feed();
    reads[0]?.answer(whole(1));
    await settled();
    f.take(change(3));
    f.take(change(2));
    reads[1]?.answer(whole(3));
    await settled();
    f.take(change(2));
    f.take(change(4));
    expect(shown).toEqual([1, 3, 4]);
    expect(reads).toHaveLength(2);
  });

  it('takes a whole snapshot sent as an event, and tries a failed read again', async () => {
    const { f, reads, shown, settled } = feed();
    reads[0]?.fail();
    await settled();
    expect(shown).toEqual([]);
    f.take(change(2));
    expect(reads).toHaveLength(2);
    f.take(whole(3));
    reads[1]?.fail();
    await settled();
    f.take(change(4));
    expect(shown).toEqual([3, 4]);
    expect(reads).toHaveLength(2);
  });
});
