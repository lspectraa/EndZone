import { describe, expect, it } from 'vitest';
import { baseLook, fnv1a, listLooks, lookAt, LOOKS, motifIndex, rowLooks } from './looks';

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

  it('walks a list in reading order: no card shares a look with the card before it', () => {
    const ids = [idFor(2), idFor(2), idFor(2), idFor(3)];
    const looks = listLooks(ids);
    expect(looks).toEqual([2, 3, 2, 3]);
    for (let i = 1; i < looks.length; i++) expect(looks[i]).not.toBe(looks[i - 1]);
  });

  it('checks the card on the left and the card above in a grid', () => {
    // Row 1: L1 L2 L1; row 2 starts under L1, then sits under L2 next to the bumped card.
    const ids = [idFor(0), idFor(1), idFor(0), idFor(0), idFor(1), idFor(5)];
    const looks = listLooks(ids, 3);
    expect(looks.slice(0, 3)).toEqual([0, 1, 0]);
    expect(looks[3]).toBe(1);
    expect(looks[4]).toBe(2);
    expect(looks[5]).toBe(5);
    for (let i = 0; i < looks.length; i++) {
      if (i % 3 > 0) expect(looks[i]).not.toBe(looks[i - 1]);
      if (i >= 3) expect(looks[i]).not.toBe(looks[i - 3]);
    }
  });

  it('reaches all seven motifs, and two different looks never draw the same one (ez-053)', () => {
    const drawn = LOOKS.map((look) => {
      const ids = Array.from({ length: 60 }, (_, i) => `game-${i}`);
      return new Set(ids.map((id) => motifIndex(look, id, 7)));
    });
    expect(new Set(drawn.flatMap((d) => [...d])).size).toBe(7);
    for (const [i, one] of drawn.entries())
      for (const other of drawn.slice(i + 1)) for (const motif of one) expect(other.has(motif)).toBe(false);
    // The same game keeps its motif.
    expect(motifIndex(lookAt(0), 'alpha', 7)).toBe(motifIndex(lookAt(0), 'alpha', 7));
  });

  it('wraps a smaller kit (MMA has three, softball four) and never leaves the list', () => {
    for (const count of [3, 4]) {
      const used = LOOKS.map((look) => motifIndex(look, 'any', count));
      expect(new Set(used)).toEqual(new Set(Array.from({ length: count }, (_, i) => i)));
    }
  });

  it('wraps from the last look to the first and keeps one order on the same looks', () => {
    const ids = [idFor(5), idFor(5), 'kilo', 'lima', 'mike'];
    expect(listLooks(ids)[1]).toBe(0);
    expect(listLooks(ids, 2)).toEqual(listLooks(ids, 2));
    expect(listLooks([])).toEqual([]);
  });
});
