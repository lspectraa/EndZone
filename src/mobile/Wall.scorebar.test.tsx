import { act, render } from '@testing-library/react';
import { type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PictureMode } from '../lib/picture';
import { game, liveBrk, tile } from '../test/fixtures';
import { resizePicture, showPicture } from '../test/picture';
import { layOut } from '../test/rotary';
import type { BreakState, GameView } from '../types';
import type { TileRole } from './MobileTile';
import { Wall, type WallTile } from './stage';

// The scorebug above or below the picture on the phone (ez-083). jsdom lays nothing out, so the tests say
// where the tiles are, and what part of the stage is free of the phone's own bars.

type Box = { left: number; top: number; width: number; height: number };
const at = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height });
/** Upright, 412 × 915: under the status bar, to above the tabs. */
const UPRIGHT = at(0, 24, 412, 817);
/** Sideways, 915 × 412, without any bar. */
const SIDEWAYS = at(0, 0, 915, 412);
let free: Box;
let boxes: Box[];
let scrolls: boolean;
/** As wide as a bar's line is, by what was left out of it. The bar itself is 200. */
let line: (trim: string) => number;

beforeEach(() => {
  scrolls = false;
  line = () => 0;
  layOut(() => ({
    '.m-bars': free,
    ...Object.fromEntries(boxes.map((b, i) => [`.m-tile[data-tile="${i}"]`, b])),
  }));
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => (scrolls ? 950 : 800));
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => 800);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => 200);
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(function (this: Element) {
    return line((this as HTMLElement).dataset.trim ?? '');
  });
});
afterEach(() => vi.restoreAllMocks());

type Common = ComponentProps<typeof Wall>['common'];
interface Case {
  n: number;
  view?: string;
  roles?: TileRole[];
  crop?: PictureMode | null;
  sport?: GameView['sport'];
  states?: BreakState[];
  common?: Partial<Common>;
}
function wall({ n, view = 'stack', roles, crop = null, sport, states = [], common = {} }: Case) {
  const items: WallTile[] = Array.from({ length: n }, (_, i) => ({
    tile: tile(i, `g${i}`, { brk: { ...liveBrk, state: states[i] ?? 'live' } }),
    game: game(`g${i}`, { clockLabel: 'Q3 8:15', situationLabel: 'POWER PLAY', ...(sport ? { sport } : {}) }),
    role: roles?.[i] ?? (i === 0 ? 'main' : 'grid'),
    position: i,
    pinned: i === 1,
    promoted: false,
    crop,
  }));
  return (
    <main>
      <Wall
        items={items}
        view={view}
        common={{
          listening: 0,
          now: 0,
          masterVolume: 100,
          masterMuted: false,
          sampleMs: () => null,
          maxHeight: null,
          directorOn: true,
          captions: false,
          onTap: vi.fn(),
          onLongPress: vi.fn(),
          onItsBack: vi.fn(),
          onKeep: vi.fn(),
          onRemove: vi.fn(),
          onNotBreak: vi.fn(),
          onAudio: vi.fn(),
          onListen: vi.fn(),
          onSources: vi.fn(),
          onFrame: vi.fn(),
          onPlaybackFailed: vi.fn(),
          onStreamError: vi.fn(),
          ...common,
        }}
      />
    </main>
  );
}
const tileEl = (i: number) => document.querySelector<HTMLElement>(`.m-tile[data-tile="${i}"]`)!;
const barEl = (i: number) => document.querySelector<HTMLElement>(`.cbar[data-tile-bar="${i}"]`);
const places = (n: number) =>
  Array.from({ length: n }, (_, i) => {
    const bar = barEl(i);
    const out = bar && bar.dataset.fit !== 'no' ? bar.dataset.side : null;
    expect(Boolean(out) !== Boolean(tileEl(i).querySelector('.m-bug'))).toBe(true);
    return out ?? 'corner';
  });
const play = (n: number, w = 1920, h = 1080) => {
  for (let i = 0; i < n; i++) showPicture(tileEl(i).querySelector('.m-surface')!, w, h);
};
/** Draws the wall with every picture playing. */
function show(c: Case) {
  const view = render(wall(c));
  play(c.n);
  return { ...view, again: (next: Case) => view.rerender(wall(next)) };
}
/** 1×N upright: as wide as the phone, in the middle of the free part. */
const stack = (n: number) => {
  const h = 231.75;
  const all = n * h + (n - 1) * 2;
  const top = Math.max(0, (UPRIGHT.height - all) / 2);
  return Array.from({ length: n }, (_, i) => at(0, UPRIGHT.top + top + i * (h + 2), 412, h));
};

describe('the phone’s scorebug outside the picture, upright (ez-083)', () => {
  beforeEach(() => {
    free = UPRIGHT;
  });

  it('is above the first game and below the last, and in the corner between them', () => {
    boxes = stack(2);
    const { unmount } = show({ n: 2 });
    expect(places(2)).toEqual(['top', 'bottom']);
    // Where its tile is, from the corner of the layer.
    const slot = barEl(1)!.parentElement!;
    expect(slot.parentElement).toHaveClass('m-bars');
    expect(parseFloat(slot.style.top)).toBeCloseTo(boxes[1]!.top - UPRIGHT.top, 3);
    expect(slot).toHaveStyle({ left: '0px', width: '412px' });
    unmount();
    boxes = stack(3);
    show({ n: 3 });
    expect(places(3)).toEqual(['top', 'corner', 'bottom']);
  });

  it('takes nothing around a stack that scrolls', () => {
    boxes = stack(4);
    scrolls = true;
    show({ n: 4 });
    expect(places(4)).toEqual(['corner', 'corner', 'corner', 'corner']);
  });

  it('is above and below a 2×2, with the smallest sizes', () => {
    boxes = [at(0, 316, 205, 115), at(207, 316, 205, 115), at(0, 433, 205, 115), at(207, 433, 205, 115)];
    show({ n: 4, view: 'grid' });
    expect(places(4)).toEqual(['top', 'top', 'bottom', 'bottom']);
    expect(barEl(0)).toHaveClass('dense');
  });

  it('goes to the corner from below while the controls are open', () => {
    boxes = stack(2);
    const { again } = show({ n: 2 });
    again({ n: 2, common: { controlsUp: true } });
    expect(places(2)).toEqual(['top', 'corner']);
    again({ n: 2, common: { controlsUp: false } });
    expect(places(2)).toEqual(['top', 'bottom']);
  });

  it('lifts with its tile while the tile’s menu is open, and the others stay', () => {
    boxes = stack(2);
    const { again } = show({ n: 2 });
    boxes = [boxes[0]!, at(0, 200, 412, 232)];
    again({ n: 2, common: { risen: { tile: 1, up: 250, clear: true, wide: true } as Common['risen'] } });
    expect(places(2)).toEqual(['top', 'corner']);
    boxes = stack(2);
    again({ n: 2 });
    expect(places(2)).toEqual(['top', 'bottom']);
  });

  it('shows no bar with the scorebug off, and football keeps its clock on the picture', () => {
    boxes = stack(2);
    show({ n: 2, common: { scorebug: false } });
    expect(document.querySelector('.cbar')).toBeNull();
    expect(tileEl(0).querySelector('.m-bug')).toHaveTextContent(/^Q3 8:15$/);
  });

  it('has the clock of every sport, and gives up the logos before football’s clock', () => {
    boxes = stack(2);
    line = (trim) => (trim.includes('logo') ? 190 : 210);
    const { unmount } = show({ n: 2 });
    expect(barEl(1)!.dataset.trim).toBe('logo');
    expect(barEl(1)!.querySelector('.clk')).toHaveTextContent('Q3 8:15');
    unmount();
    line = () => 0;
    show({ n: 2, sport: 'hockey' });
    expect(barEl(1)!.querySelector('.clk')).toHaveTextContent('Q3 8:15');
    // What is going on is for the large tile, as in the corner.
    expect(barEl(0)!.querySelector('.dd')).toHaveTextContent('POWER PLAY');
    expect(barEl(1)!.querySelector('.dd')).toBeNull();
  });

  it('has nothing for a game that is not drawn, or in picture-in-picture', () => {
    boxes = [stack(1)[0]!, at(0, 0, 4, 4)];
    const { again } = show({ n: 2, view: 'single', roles: ['main', 'hidden'] });
    expect(barEl(0)?.dataset.side).toBe('top');
    expect(barEl(1)).toBeNull();
    again({ n: 2, view: 'pip', roles: ['pip', 'hidden'] });
    expect(document.querySelector('.cbar')).toBeNull();
  });
});

describe('the phone’s scorebug outside the picture, sideways (ez-083)', () => {
  const PAIR = [at(0, 0, 456.5, 412), at(458.5, 0, 456.5, 412)];
  beforeEach(() => {
    free = SIDEWAYS;
    boxes = PAIR;
  });
  const side = { n: 2, view: 'side' };

  it('is on the picture’s upper edge in a 2×1, with the pin in the picture’s corner', () => {
    show(side);
    expect(places(2)).toEqual(['top', 'top']);
    const inset = (412 - (456.5 * 9) / 16) / 2;
    const bottom = /calc\(100% - ([\d.]+)px\)/.exec(barEl(1)!.style.bottom)![1];
    expect(Number(bottom)).toBeCloseTo(inset, 3);
    expect(tileEl(1)).toHaveAttribute('data-bug', 'out');
    expect(tileEl(1).querySelector('.m-pinb')).not.toBeNull();
  });

  it('is in the corner when the picture fills the tile, and before its size is known', () => {
    const { unmount } = show({ ...side, crop: 'fill' });
    expect(places(2)).toEqual(['corner', 'corner']);
    unmount();
    render(wall(side));
    expect(places(2)).toEqual(['corner', 'corner']);
  });

  it('keeps clear of the camera and the status bar', () => {
    free = at(40, 0, 875, 412);
    const { unmount } = show(side);
    expect(barEl(0)!.parentElement).toHaveStyle({ left: '0px', width: '416.5px' });
    expect(barEl(1)!.parentElement).toHaveStyle({ left: '418.5px', width: '456.5px' });
    unmount();
    // 46 px above the picture, of which a 24 px status bar leaves 22: below it, then.
    free = at(0, 24, 915, 388);
    boxes = [at(0, 0, 568.5, 412), at(570.5, 0, 344.5, 412)];
    show({ n: 2, view: 'p13', roles: ['main', 'bench'] });
    expect(places(2)).toEqual(['bottom', 'top']);
  });

  it('leaves the lower edge to a break, and a final card the whole tile', () => {
    show({ ...side, states: ['break', 'final'] });
    expect(places(2)).toEqual(['top', 'corner']);
  });

  it('is in the corner again when its stream goes', async () => {
    show(side);
    await act(async () => tileEl(0).querySelector('video')!.remove());
    expect(places(2)).toEqual(['corner', 'top']);
  });
});

// Where the lines are is worked out in mobile.css (`--pic-x`, `--pic-y`; styles/mobile.test.ts). A tile says
// what shape its picture has, or that it fills the tile.
describe('the outline of the featured game, on the phone (ez-083)', () => {
  const PAIR = { n: 2, view: 'side' };
  const picture = (i: number) => {
    const { style } = tileEl(i);
    const shape = style.getPropertyValue('--pic-ratio');
    if (shape) return Number(shape);
    expect([style.getPropertyValue('--pic-x'), style.getPropertyValue('--pic-y')]).toEqual(['0px', '0px']);
    return 'tile';
  };
  beforeEach(() => {
    free = SIDEWAYS;
    boxes = [at(0, 0, 456.5, 412), at(458.5, 0, 456.5, 412)];
  });

  it('follows each game’s own stream, and a change of it', async () => {
    render(wall(PAIR));
    expect(picture(0)).toBeCloseTo(16 / 9, 6);
    const surface = tileEl(0).querySelector('.m-surface')!;
    const video = showPicture(surface, 640, 480);
    showPicture(tileEl(1).querySelector('.m-surface')!, 2370, 1000);
    expect(picture(0)).toBeCloseTo(4 / 3, 6);
    expect(picture(1)).toBeCloseTo(2.37, 6);
    resizePicture(video, 1280, 720);
    expect(picture(0)).toBeCloseTo(16 / 9, 6);
    await act(async () => video.remove());
    showPicture(surface, 1000, 1000);
    expect(picture(0)).toBe(1);
  });

  it('follows the Picture setting', () => {
    const { again } = show({ ...PAIR, crop: '43' });
    expect(picture(0)).toBeCloseTo(4 / 3, 6);
    again({ ...PAIR, crop: '169' });
    expect(picture(0)).toBeCloseTo(16 / 9, 6);
    for (const crop of ['fill', 'stretch', 'zoom'] as const) {
      again({ ...PAIR, crop });
      expect(picture(0), crop).toBe('tile');
    }
  });

  it('does not need the scorebug', () => {
    show({ ...PAIR, common: { scorebug: false } });
    expect(picture(0)).toBeCloseTo(16 / 9, 6);
  });

  it('is around the whole tile while the final card fills it', () => {
    show({ ...PAIR, states: ['final', 'live'] });
    expect(picture(0)).toBe('tile');
    expect(picture(1)).toBeCloseTo(16 / 9, 6);
  });
});
