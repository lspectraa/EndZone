import { measureTone, toneFromPixels } from './logoTone';

const px = (...quads: number[]) => new Uint8ClampedArray(quads);

describe('logo tone', () => {
  it('calls white and gold light, and navy and black dark', () => {
    expect(toneFromPixels(px(255, 255, 255, 255))).toBe('light');
    expect(toneFromPixels(px(255, 215, 0, 255))).toBe('light');
    expect(toneFromPixels(px(0, 0, 128, 255))).toBe('dark');
    expect(toneFromPixels(px(0, 0, 0, 255))).toBe('dark');
  });

  it('calls a mix of light and dark mid', () => {
    expect(toneFromPixels(px(255, 255, 255, 255, 0, 0, 0, 255))).toBe('mid');
  });

  it('ignores transparent pixels', () => {
    expect(toneFromPixels(px(255, 255, 255, 0, 0, 0, 0, 255))).toBe('dark');
    expect(toneFromPixels(px(255, 255, 255, 10))).toBe('mid');
  });

  it('returns mid when the canvas is missing', async () => {
    expect(await measureTone('data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7')).toBe(
      'mid',
    );
  });
});
