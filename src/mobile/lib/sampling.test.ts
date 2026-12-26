import { describe, expect, it } from 'vitest';
import type { TileRole } from '../MobileTile';
import { HIDDEN_SAMPLE_MS, sampleEveryMs } from './sampling';

describe('sampleEveryMs', () => {
  it('reads every tile on the screen as often as a PC does', () => {
    for (const role of ['main', 'bench', 'grid', 'pip'] satisfies TileRole[]) {
      expect(sampleEveryMs(role, 1000, 1000, false)).toBe(1000);
      // The engine slows its lower-scoring half.
      expect(sampleEveryMs(role, 2000, 1000, false)).toBe(2000);
      expect(sampleEveryMs(role, undefined, 1500, false)).toBe(1500);
    }
  });
  it('reads a tile with no picture on the screen less often, and none in the background', () => {
    expect(sampleEveryMs('hidden', 1000, 1000, false)).toBe(HIDDEN_SAMPLE_MS);
    expect(sampleEveryMs('hidden', 8000, 4000, false)).toBe(8000);
    expect(sampleEveryMs('main', 1000, 1000, true)).toBeNull();
  });
});
