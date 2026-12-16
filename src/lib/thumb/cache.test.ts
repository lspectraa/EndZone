import { beforeEach, describe, expect, it } from 'vitest';
import { clearThumbMemo, memoThumb, thumbCacheKey } from './cache';
import { paintThumb } from './paint';

const base = {
  kind: 'game' as const,
  sport: 'football',
  id: 'g1',
  awayId: 'a',
  homeId: 'h',
  state: 'live',
  look: 2,
  width: 258,
  height: 145,
  colorLogo: 'aa',
};

describe('thumbnail cache', () => {
  beforeEach(() => clearThumbMemo());

  it('builds the versioned key, with news items namespaced', () => {
    expect(thumbCacheKey(base)).toBe('thumb:v1:football:g1:a:h:live:2:258x145:aa');
    expect(thumbCacheKey({ ...base, kind: 'news', id: 'n1' })).toBe(
      'thumb:v1:football:news:n1:a:h:live:2:258x145:aa',
    );
    expect(thumbCacheKey({ ...base, colorLogo: 'bb' })).not.toBe(thumbCacheKey(base));
    expect(thumbCacheKey({ ...base, look: 3 })).not.toBe(thumbCacheKey(base));
    expect(thumbCacheKey({ ...base, width: 240, height: 135 })).not.toBe(thumbCacheKey(base));
  });

  it('returns the same value until the memo is cleared', () => {
    const first = memoThumb('k', () => ({ n: 1 }));
    const again = memoThumb('k', () => ({ n: 2 }));
    expect(again).toBe(first);
    clearThumbMemo();
    const fresh = memoThumb('k', () => ({ n: 3 }));
    expect(fresh).not.toBe(first);
    expect(fresh.n).toBe(3);
  });

  it('misses the memo when a colour or a logo changes', () => {
    const req = {
      sport: 'football' as const,
      id: 'g1',
      state: 'live' as const,
      width: 320,
      height: 180,
      look: 1,
      away: { id: 'a', abbr: 'A', color: '#003366', logo: 'ezlogo://localhost/' + 'ab'.repeat(16) },
      home: { id: 'h', abbr: 'H', color: '#8c1515' },
    };
    const one = paintThumb(req);
    const two = paintThumb(req);
    expect(two).toBe(one);
    const recolored = paintThumb({ ...req, away: { ...req.away, color: '#112244' } });
    expect(recolored).not.toBe(one);
    expect(recolored.key).not.toBe(one.key);
  });
});
