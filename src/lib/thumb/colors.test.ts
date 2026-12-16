import { describe, expect, it } from 'vitest';
import {
  SLATE,
  colorDistance,
  contrast,
  mix,
  resolvePair,
} from './colors';

const away = (over: Record<string, unknown> = {}) => ({ abbr: 'AWY', color: '#003366', ...over });
const home = (over: Record<string, unknown> = {}) => ({ abbr: 'HME', color: '#8c1515', ...over });

describe('thumbnail colours', () => {
  it('hatches a clash when neither side has a usable alternate', () => {
    const pair = resolvePair(away(), home({ color: '#003366' }));
    expect(pair.away.hatch).toBe(true);
    expect(pair.away.field).not.toBe('#003366');
    expect(pair.away.swapped).toBe(false);
  });

  it('uses the away alternate when it separates the clash, and the old primary becomes the edge', () => {
    const pair = resolvePair(away({ alternateColor: '#c60c30' }), home({ color: '#003366' }));
    expect(pair.away.swapped).toBe(true);
    expect(pair.away.field).toBe('#c60c30');
    expect(pair.away.edge).toBe('#003366');
    expect(pair.away.hatch).toBe(false);
  });

  it('does not use a near-white alternate', () => {
    const pair = resolvePair(away({ alternateColor: '#ffffff' }), home({ color: '#003366' }));
    expect(pair.away.swapped).toBe(false);
    expect(pair.away.hatch).toBe(true);
  });

  it('lifts a near-black field and rims it', () => {
    const pair = resolvePair(away({ color: '#000000' }), home());
    expect(pair.away.rim).toBe(true);
    expect(pair.away.field).toBe(mix('#000000', '#ffffff', 0.12));
  });

  it('tones a near-white field toward black', () => {
    const pair = resolvePair(away({ color: '#ffffff' }), home());
    expect(pair.away.field).toBe(mix('#ffffff', '#000000', 0.14));
    expect(pair.away.ink).toBe('#0b0b0c');
  });

  it('ignores a placeholder colour when the feed marked it missing', () => {
    const pair = resolvePair(away({ color: '#ff00ff', colorMissing: true }), home());
    expect(pair.away.field).toBe(SLATE);
    expect(pair.away.slate).toBe(true);
    expect(pair.away.field).not.toBe('#ff00ff');
  });

  it('shade-shifts the edge 45% when there is no alternate', () => {
    const pair = resolvePair(away(), home());
    expect(pair.away.edge).toBe(mix('#003366', '#ffffff', 0.45));
  });

  it('draws a TBD side as slate with no logo', () => {
    const pair = resolvePair({ abbr: 'TBD', tbd: true }, home());
    expect(pair.away.tbd).toBe(true);
    expect(pair.away.slate).toBe(true);
    expect(pair.away.field).toBe(SLATE);
    expect(pair.away.logo).toBeNull();
    expect(pair.away.edge).toBe('#5b606b');
  });

  it('shifts an edge that sits too close to its field', () => {
    const field = '#556677';
    const alt = '#5a6b7c';
    expect(colorDistance(field, alt)).toBeLessThan(60);
    const pair = resolvePair(away({ color: field, alternateColor: alt }), home());
    expect(pair.away.edge).not.toBe(alt);
    expect(pair.away.edge).toBe(mix(pair.away.field, '#ffffff', 0.55));
  });

  it('picks monogram ink from a 4.5 contrast against the field', () => {
    const dark = resolvePair(away({ color: '#112233' }), home());
    expect(contrast(dark.away.field, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(dark.away.ink).toBe('#ffffff');
    const pale = resolvePair(away({ color: '#ffffff' }), home());
    expect(contrast(pale.away.field, '#ffffff')).toBeLessThan(4.5);
    expect(pale.away.ink).toBe('#0b0b0c');
  });
});
