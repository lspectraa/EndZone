import { describe, expect, it } from 'vitest';
import { levelCapIndex } from './hlsPlayer';

describe('levelCapIndex', () => {
  it('caps at the lowest rendition when none fit under the chosen height', () => {
    expect(levelCapIndex([{ height: 720 }, { height: 1080 }], 480)).toBe(0);
  });

  it('leaves the cap off when the limit is automatic', () => {
    expect(levelCapIndex([{ height: 720 }, { height: 1080 }], null)).toBe(-1);
  });

  it('keeps the tallest level that still fits', () => {
    expect(levelCapIndex([{ height: 480 }, { height: 720 }, { height: 1080 }], 720)).toBe(1);
  });
});
