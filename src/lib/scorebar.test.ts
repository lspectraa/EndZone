import { describe, expect, it } from 'vitest';
import { BAR_BAND, NO_ROOM, pictureInset, pictureShape, placeBar, roomAround } from './scorebar';
import { layoutGeometry, type NamedLayout } from './slots';
import type { PictureMode } from './picture';

// The design's table (ez-083, "C3 Color Split"): a 1140 × 818 stage with the 34 px control strip along its
// foot, and 16:9 streams.
const STAGE = { w: 1140, h: 818 };
const STRIP = 34;
const HD = { w: 1920, h: 1080 };
const T = 'top';
const B = 'bottom';
const O = null;

function desktop(
  layout: NamedLayout,
  { mode = 'fill' as PictureMode, dockOpen = false, stage = STAGE } = {},
): (string | null)[] {
  const { rects } = layoutGeometry(layout, stage.w, stage.h);
  const zone = { x: 0, y: 0, w: stage.w, h: stage.h - STRIP };
  return rects.map(
    (at) =>
      placeBar({
        inset: pictureInset(at, HD, mode),
        room: roomAround(at, rects, zone, 8),
        band: BAR_BAND.desktop,
        dockOpen,
      })?.side ?? null,
  );
}

describe('where the scorebug goes', () => {
  it('follows the design in every desktop layout', () => {
    expect(desktop('focus')).toEqual([O]);
    expect(desktop('focus', { mode: 'fit' })).toEqual([T]);
    expect(desktop('two', { mode: 'fit' })).toEqual([T, T]);
    expect(desktop('main3')).toEqual([T, T, O, B]);
    expect(desktop('quad')).toEqual([T, T, B, B]);
    expect(desktop('main5')).toEqual([T, T, O, B, B, B]);
    expect(desktop('grid6')).toEqual([T, T, T, B, B, B]);
    expect(desktop('main7')).toEqual([T, T, O, O, B, B, B, B]);
    expect(desktop('grid8')).toEqual([T, T, T, O, O, O, B, B]);
  });

  it('moves the ones below their picture to its corner while the controls are open, and only those', () => {
    expect(desktop('quad', { dockOpen: true })).toEqual([T, T, O, O]);
    expect(desktop('main3', { dockOpen: true })).toEqual([T, T, O, O]);
    expect(desktop('grid8', { dockOpen: true })).toEqual([T, T, T, O, O, O, O, O]);
    expect(desktop('two', { mode: 'fit', dockOpen: true })).toEqual([T, T]);
  });

  it('measures the room from the edge of the tile to the next tile, the strip or the edge of the stage', () => {
    const { rects } = layoutGeometry('quad', STAGE.w, STAGE.h);
    const zone = { x: 0, y: 0, w: STAGE.w, h: STAGE.h - STRIP };
    const room = rects.map((at) => roomAround(at, rects, zone, 8));
    expect(room[0]!.above).toBeCloseTo(86.6, 1);
    expect(room[0]!.below).toBeCloseTo(0, 6);
    expect(room[2]!.above).toBeCloseTo(0, 6);
    expect(room[2]!.below).toBeCloseTo(52.6, 1);
    // A game that fills the stage has the strip over its own foot.
    const all = layoutGeometry('focus', STAGE.w, STAGE.h).rects;
    expect(roomAround(all[0]!, all, zone, 8)).toEqual({ above: 0, below: -STRIP });
    // A tile beside it takes nothing from it. One that is only partly above it does.
    const at = { x: 100, y: 200, w: 100, h: 50 };
    const big = { x: 0, y: 0, w: 400, h: 400 };
    expect(roomAround(at, [{ x: 200, y: 0, w: 100, h: 100 }], big, 8).above).toBe(200);
    expect(roomAround(at, [{ x: 150, y: 0, w: 100, h: 100 }], big, 8).above).toBe(92);
  });

  it('counts a band of exactly the least height, on both sides and for both screens', () => {
    for (const band of [BAR_BAND.desktop, BAR_BAND.phone]) {
      const at = (above: number, below: number, inset = 0) =>
        placeBar({ inset, room: { above, below }, band, dockOpen: false });
      expect(at(band, 0)).toEqual({ side: 'top', inset: 0 });
      expect(at(band - 0.5, 0)).toBeNull();
      expect(at(0, band)).toEqual({ side: 'bottom', inset: 0 });
      expect(at(0, band - 0.5)).toBeNull();
      // Top first, and the black inside the tile adds to the room outside it.
      expect(at(band, 500)?.side).toBe('top');
      expect(at(band - 20, 0, 20)).toEqual({ side: 'top', inset: 20 });
      expect(at(-10, 0, band + 9)).toEqual({ side: 'bottom', inset: band + 9 });
    }
    expect([BAR_BAND.desktop, BAR_BAND.phone]).toEqual([48, 32]);
  });

  it('never covers what is drawn over the black of the tile', () => {
    const inset = 60;
    const at = (covered: 'all' | 'bottom' | null, above = 0, below = 0) =>
      placeBar({ inset, room: { above, below }, band: 48, dockOpen: false, covered });
    expect(at('bottom')).toEqual({ side: 'top', inset });
    expect(at('bottom', -60, 50)).toEqual({ side: 'bottom', inset: 0 });
    expect(at('bottom', -60, 10)).toBeNull();
    expect(at('all')).toBeNull();
    expect(at('all', 48)).toEqual({ side: 'top', inset: 0 });
    expect(at('all', 0, 48)).toEqual({ side: 'bottom', inset: 0 });
  });

  it('stays on the picture while nobody knows where the picture is', () => {
    expect(placeBar({ inset: null, room: { above: 500, below: 500 }, band: 48, dockOpen: false })).toBeNull();
    expect(placeBar({ inset: 0, room: NO_ROOM, band: 48, dockOpen: false })).toBeNull();
  });
});

describe('the black inside a tile', () => {
  const tile = { w: 456, h: 412 };
  it('is above and below a picture that is shown whole', () => {
    expect(pictureInset(tile, HD, 'fit')).toBeCloseTo((412 - 256.5) / 2, 6);
    expect(pictureInset(tile, HD, null)).toBeCloseTo((412 - 256.5) / 2, 6);
    // A wider stream has more of it. One that is taller than the tile has it at its sides, which is no use.
    expect(pictureInset(tile, { w: 2370, h: 1000 }, 'fit')).toBeCloseTo(109.8, 1);
    expect(pictureInset(tile, { w: 720, h: 1280 }, 'fit')).toBe(0);
  });

  it('follows the frame of 4:3 and 16:9, whatever the stream is', () => {
    for (const stream of [HD, { w: 640, h: 480 }]) {
      expect(pictureInset(tile, stream, '43')).toBeCloseTo((412 - 342) / 2, 6);
      expect(pictureInset(tile, stream, '169')).toBeCloseTo((412 - 256.5) / 2, 6);
    }
  });

  it('is nothing where the picture fills the tile', () => {
    for (const mode of ['fill', 'stretch', 'zoom'] as const) expect(pictureInset(tile, HD, mode)).toBe(0);
  });

  it('is not known before the stream has a size', () => {
    expect(pictureInset(tile, null, 'fit')).toBeNull();
    expect(pictureInset(tile, null, 'fill')).toBeNull();
    expect(pictureInset(tile, { w: 0, h: 0 }, 'fit')).toBeNull();
    expect(pictureInset({ w: 0, h: 0 }, HD, 'fit')).toBeNull();
  });
});

describe('the shape of the picture, for the phone’s outline (ez-083)', () => {
  it('is the stream’s, or the frame of a fixed Picture, and none where the picture fills its tile', () => {
    const SD = { w: 640, h: 480 };
    expect(pictureShape(HD, 'fit')).toBeCloseTo(16 / 9, 9);
    expect(pictureShape(SD, null)).toBeCloseTo(4 / 3, 9);
    expect(pictureShape(HD, '43')).toBeCloseTo(4 / 3, 9);
    expect(pictureShape(SD, '169')).toBeCloseTo(16 / 9, 9);
    for (const mode of ['fill', 'stretch', 'zoom'] as const) expect(pictureShape(SD, mode)).toBeNull();
  });

  it('is 16:9 until the stream has told, when the scorebug still waits', () => {
    const tile = { w: 456.5, h: 412 };
    for (const stream of [null, { w: 0, h: 0 }]) {
      expect(pictureShape(stream, 'fit')).toBeCloseTo(16 / 9, 9);
      expect(pictureInset(tile, stream, 'fit')).toBeNull();
    }
  });
});
