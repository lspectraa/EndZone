import { describe, expect, it } from 'vitest';
import { baseLook, fnv1a, rowLooks } from './looks';

function idFor(look: number): string {
  for (let n = 0; n < 20_000; n++) {
    const id = `g${n}`;
    if (baseLook(id) === look) return id;
  }
  throw new Error(`no id for look ${look}`);
}

describe('thumbnail looks', () => {
  it('hashes with FNV-1a', () => {
    expect(fnv1a('')).toBe(2166136261);
    expect(baseLook('anything')).toBe(fnv1a('anything') % 6);
  });

  it('keeps one row order on the same looks, and never repeats a neighbour', () => {
    const ids = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'];
    const once = rowLooks(ids);
    expect(rowLooks(ids)).toEqual(once);
    expect(rowLooks([...ids].reverse())).not.toEqual(once);
    for (let i = 1; i < once.length; i++) expect(once[i]).not.toBe(once[i - 1]);
  });

  it('bumps a colliding look, including the wrap from the last look to the first', () => {
    const same = Array.from({ length: 8 }, () => idFor(0));
    const bumped = rowLooks(same);
    expect(bumped[0]).toBe(0);
    for (let i = 1; i < bumped.length; i++) expect(bumped[i]).not.toBe(bumped[i - 1]);
    const five = idFor(5);
    expect(rowLooks([five, five])).toEqual([5, 0]);
  });

  it('leaves the billboard on the base look', () => {
    const id = idFor(4);
    expect(baseLook(id)).toBe(4);
    expect(rowLooks([idFor(4), id])[1]).toBe(5);
    expect(baseLook(id)).toBe(4);
  });
});
