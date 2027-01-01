import { act, fireEvent, render, screen } from '@testing-library/react';
import { type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { layoutGeometry } from '../lib/slots';
import { baseballGame, game, liveBrk, tile } from '../test/fixtures';
import { resizePicture, showPicture } from '../test/picture';
import { Stage } from './Stage';

// The scorebug above or below the picture (ez-083), on the stage of the design: 1440 × 900 with the panel
// open. jsdom lays nothing out, so the stage, the strip and a bar's own width are said here.

const STAGE = { w: 1140, h: 818 };
/** How wide a bar's line is, by what was left out of it. */
let line: (trim: string) => number = () => 0;

beforeEach(() => {
  localStorage.clear();
  line = () => 0;
  const size = (name: 'clientWidth' | 'clientHeight' | 'scrollWidth', of: (el: Element) => number) =>
    vi.spyOn(Element.prototype, name, 'get').mockImplementation(function (this: Element) {
      return of(this);
    });
  size('clientWidth', (el) => (el.matches('.stage-area') ? STAGE.w : el.matches('.cbar') ? 500 : 0));
  size('clientHeight', (el) => (el.matches('.stage-area') ? STAGE.h : 0));
  size('scrollWidth', (el) => (el.matches('.cbar') ? line((el as HTMLElement).dataset.trim ?? '') : 0));
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.matches('.strip') ? 34 : 0;
  });
});
afterEach(() => vi.restoreAllMocks());

const noop = () => undefined;
const team = (abbr: string, color: string, rank: number | null = null) => ({
  id: abbr,
  abbr,
  name: `Team ${abbr}`,
  color,
  rank,
});
type Props = ComponentProps<typeof Stage>;
function stage(n: number, over: Partial<Props> = {}): Props {
  return {
    tiles: Array.from({ length: n }, (_, i) => tile(i, `g${i}`, { featured: i === 0, audible: i === 0 })),
    games: Array.from({ length: n }, (_, i) =>
      game(`g${i}`, {
        away: team(`A${i}`, '#224466', 5),
        home: team(`H${i}`, '#662244'),
        awayScore: 10 + i,
        homeScore: 3,
        clockLabel: 'Q3 8:15',
        situationLabel: '2nd & 6 · H 38',
        possession: 'away',
        redZone: false,
      }),
    ),
    featured: 0,
    caption: null,
    dwell: null,
    reducedMotion: true,
    useMpvForTuners: false,
    controls: <div className="strip" />,
    onPin: noop,
    onFeature: noop,
    onBack: noop,
    onNotBreak: noop,
    onOpenProvider: noop,
    onFocusTile: noop,
    onToggleMute: noop,
    onRemove: noop,
    onKeep: noop,
    ...over,
  };
}
const tileEl = (i: number) => document.querySelector<HTMLElement>(`[data-tile="${i}"]`)!;
const barEl = (i: number) => document.querySelector<HTMLElement>(`.cbar[data-tile-bar="${i}"]`);
const corner = (i: number) => tileEl(i).querySelector(':scope > .bug');
/** Where each game's scorebug is. There is always exactly one. */
const places = (n: number) =>
  Array.from({ length: n }, (_, i) => {
    const bar = barEl(i);
    const out = bar && bar.dataset.fit !== 'no' ? bar.dataset.side : null;
    expect(Boolean(out) !== Boolean(corner(i))).toBe(true);
    return out ?? 'corner';
  });
const play = (n: number, w = 1920, h = 1080) => {
  for (let i = 0; i < n; i++) showPicture(tileEl(i), w, h);
};

describe('the scorebug outside the picture (ez-083)', () => {
  it('is in the corner until the stream says how large it is, then above or below', () => {
    render(<Stage {...stage(4, { layout: 'quad' })} />);
    expect(places(4)).toEqual(['corner', 'corner', 'corner', 'corner']);
    play(3);
    expect(places(4)).toEqual(['top', 'top', 'bottom', 'corner']);
    play(4);
    expect(places(4)).toEqual(['top', 'top', 'bottom', 'bottom']);
  });

  it('says what the corner said, without a button or a word for a screen reader', () => {
    render(<Stage {...stage(2, { layout: 'two' })} />);
    play(2);
    const bar = barEl(0)!;
    expect(bar).toHaveAttribute('aria-hidden', 'true');
    expect(bar.querySelector('button, a, [tabindex]')).toBeNull();
    expect([...bar.children].map((el) => el.className)).toEqual(['tm away', 'mid', 'tm home']);
    expect(bar.querySelector('.away')).toHaveTextContent(/5A010$/);
    expect(bar.querySelector('.away .pos')).not.toBeNull();
    expect(bar.querySelector('.home')).toHaveTextContent(/H03$/);
    expect(bar.querySelector('.home .pos')).toBeNull();
    expect(bar.querySelector('.clk')).toHaveTextContent('Q3 8:15');
    expect(bar.querySelector('.dd')).toHaveTextContent('2nd & 6 · H 38');
  });

  it('is drawn over the tiles in a box that has the place of its tile', () => {
    render(<Stage {...stage(2, { layout: 'two' })} />);
    play(2);
    layoutGeometry('two', STAGE.w, STAGE.h).rects.forEach((r, i) => {
      const slot = barEl(i)!.parentElement!;
      expect(slot.parentElement).toHaveClass('stage-bars');
      expect(slot).toHaveStyle({
        left: `${r.x}px`,
        top: `${r.y}px`,
        width: `${r.w}px`,
        height: `${r.h}px`,
      });
      expect(slot.style.cssText).toBe(tileEl(i).style.cssText.split(' --')[0]);
      expect(barEl(i)!.style.bottom).toMatch(/^calc\(100% [+-] 0px\)$/);
    });
  });

  it('goes to the corner from below while the controls are open, and back when they close', () => {
    const p = stage(4, { layout: 'quad' });
    const { rerender } = render(<Stage {...p} />);
    play(4);
    rerender(<Stage {...p} controlsUp />);
    expect(places(4)).toEqual(['top', 'top', 'corner', 'corner']);
    rerender(<Stage {...p} controlsUp={false} />);
    expect(places(4)).toEqual(['top', 'top', 'bottom', 'bottom']);
  });

  it('follows the layout, and no game off screen has one', () => {
    const p = stage(4, { layout: 'main3' });
    const { rerender } = render(<Stage {...p} />);
    play(4);
    expect(places(4)).toEqual(['top', 'top', 'corner', 'bottom']);
    rerender(<Stage {...p} layout="two" />);
    expect(document.querySelectorAll('.cbar')).toHaveLength(2);
    expect(places(2)).toEqual(['top', 'top']);
    // One game fills the stage: its picture has nothing above or below it.
    rerender(<Stage {...p} layout="focus" />);
    expect(document.querySelectorAll('.cbar')).toHaveLength(0);
    expect(corner(0)).not.toBeNull();
  });

  it('sits on the edge of the picture when the black is inside the tile, and the buttons go with it', async () => {
    render(<Stage {...stage(1, { layout: 'focus' })} />);
    play(1);
    fireEvent.click(screen.getByRole('button', { name: 'Picture: Fill' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Fit/ }));
    expect(places(1)).toEqual(['top']);
    // (818 − 1140 × 9 / 16) / 2
    expect(barEl(0)!.style.bottom).toBe('calc(100% - 88.375px)');
    expect(tileEl(0).style.getPropertyValue('--pic-top')).toBe('88.375px');
    // A stream as tall as the stage leaves nothing.
    resizePicture(tileEl(0).querySelector('video')!, 1140, 818);
    expect(places(1)).toEqual(['corner']);
    expect(tileEl(0).style.getPropertyValue('--pic-top')).toBe('');
  });

  it('leaves the buttons and the pinned mark where they are when the control bar opens or closes', () => {
    localStorage.setItem('endzone.picture', JSON.stringify({ mode: 'fit', bySource: {} }));
    const p = stage(4, { layout: 'quad' });
    p.tiles[2] = { ...p.tiles[2]!, pinned: true };
    const { rerender } = render(<Stage {...p} controlsUp />);
    const picTop = () => tileEl(2).style.getPropertyValue('--pic-top');
    // 2 : 1 leaves a little black in the tile, too little for the bar above the second row.
    play(4, 2000, 1000);
    const { w, h } = layoutGeometry('quad', STAGE.w, STAGE.h).rects[2]!;
    const inset = (h - w / 2) / 2;
    expect(inset).toBeGreaterThan(5);
    expect(places(4)).toEqual(['top', 'top', 'corner', 'corner']);
    expect(parseFloat(picTop())).toBeCloseTo(inset, 3);
    // The press that is on one of the buttons closes the control bar, and the score goes below.
    const before = picTop();
    rerender(<Stage {...p} controlsUp={false} />);
    expect(places(4)).toEqual(['top', 'top', 'bottom', 'bottom']);
    expect(picTop()).toBe(before);
    expect(tileEl(2).querySelector('.tact .pinmk')).not.toBeNull();
    expect(tileEl(2).querySelectorAll('.pinmk')).toHaveLength(1);
  });

  it('starts the buttons at the top of a final card, which has no black of its own', () => {
    localStorage.setItem('endzone.picture', JSON.stringify({ mode: 'fit', bySource: {} }));
    const p = stage(2, { layout: 'two' });
    p.tiles[0] = tile(0, 'g0', { brk: { ...liveBrk, state: 'final' } });
    render(<Stage {...p} />);
    play(2, 2000, 1000);
    expect(places(2)).toEqual(['top', 'top']);
    expect(tileEl(0).style.getPropertyValue('--pic-top')).toBe('');
    expect(parseFloat(tileEl(1).style.getPropertyValue('--pic-top'))).toBeGreaterThan(5);
  });

  it('is back in the corner when the source of the tile changes', async () => {
    const p = stage(2, { layout: 'two' });
    render(<Stage {...p} />);
    play(2);
    await act(async () => tileEl(0).querySelector('video')!.remove());
    expect(places(2)).toEqual(['corner', 'top']);
  });

  it('leaves out the rank, then the situation, then the clock, and then is in the corner', () => {
    const p = stage(2, { layout: 'two' });
    line = (trim) => 520 - 30 * trim.split(' ').filter(Boolean).length;
    const { rerender } = render(<Stage {...p} />);
    play(2);
    expect(barEl(0)!.dataset.trim).toBe('rank');
    expect(places(2)).toEqual(['top', 'top']);
    line = (trim) => 580 - 30 * trim.split(' ').filter(Boolean).length;
    rerender(<Stage {...p} now={1} games={p.games.map((g) => ({ ...g, clockLabel: 'Q3 8:14' }))} />);
    expect(barEl(0)!.dataset.trim).toBe('rank situation clock');
    line = () => 501;
    rerender(<Stage {...p} now={2} games={p.games.map((g) => ({ ...g, clockLabel: 'Q3 8:13' }))} />);
    expect(places(2)).toEqual(['corner', 'corner']);
    // A shorter line is outside again, with all there is.
    line = () => 500;
    rerender(<Stage {...p} now={3} games={p.games.map((g) => ({ ...g, clockLabel: 'Q3 8:12' }))} />);
    expect(places(2)).toEqual(['top', 'top']);
    expect(barEl(0)!.dataset.trim).toBe('');
  });

  it('has FINAL above the final card, and is in the corner when only the tile has black', () => {
    const final = (i: number) => tile(i, `g${i}`, { brk: { ...liveBrk, state: 'final' } });
    const two = stage(2, { layout: 'two', tiles: [final(0), tile(1, 'g1')] });
    const { unmount } = render(<Stage {...two} />);
    play(2);
    expect(places(2)).toEqual(['top', 'top']);
    expect(barEl(0)!.querySelector('.clk')).toHaveTextContent('FINAL');
    unmount();
    localStorage.setItem('endzone.picture', JSON.stringify({ mode: 'fit', bySource: {} }));
    render(<Stage {...stage(1, { layout: 'focus', tiles: [final(0)] })} />);
    play(1);
    expect(places(1)).toEqual(['corner']);
  });

  it('keeps what each game has: outs, count and bases, a pending score, the red zone', () => {
    const p = stage(4, { layout: 'quad' });
    p.games[0] = baseballGame(
      'g0',
      {},
      { half: 'top', outs: 2, balls: 3, strikes: 1, onFirst: true, onSecond: false, onThird: false },
    );
    p.games[1] = { ...p.games[1]!, scorePending: true };
    p.tiles[3] = { ...p.tiles[3]!, redZone: true };
    render(<Stage {...p} />);
    play(4);
    expect(barEl(0)!.querySelector('.outs')).toHaveAttribute('data-outs', '2');
    expect(barEl(0)!.querySelector('.cnt')).toHaveTextContent('3-1');
    expect(barEl(0)!.querySelector('.dia .on')).toHaveAttribute('data-base', 'first');
    expect([...barEl(1)!.querySelectorAll('.sc')].map((s) => s.textContent)).toEqual(['–', '–']);
    expect(barEl(3)!.querySelector('.dd.rz')).toHaveTextContent('▲ 2nd & 6');
  });
});

describe('the picture side by side (ez-083)', () => {
  const shown = () => tileEl(0).dataset.crop;
  const save = (mode: string | null, own: Record<string, string> = {}) =>
    localStorage.setItem('endzone.picture', JSON.stringify({ mode, bySource: own }));
  const sourced = (layout: 'two' | 'quad') => {
    const p = stage(2, { layout });
    return { ...p, tiles: p.tiles.map((t) => ({ ...t, source: { ...t.source!, id: `s${t.index}` } })) };
  };

  it('is whole until the user picks one, in this layout only and without saving it', () => {
    const { rerender } = render(<Stage {...sourced('two')} />);
    expect(shown()).toBe('fit');
    fireEvent.click(screen.getAllByRole('button', { name: 'Picture: Fit' })[0]!);
    expect(screen.getByRole('menuitemradio', { name: /^Use default/ })).toHaveTextContent('Fit');
    expect(localStorage.getItem('endzone.picture')).toBeNull();
    rerender(<Stage {...sourced('quad')} />);
    expect(shown()).toBe('fill');
  });

  it('gives way to a saved default, and both to the stream’s own', () => {
    save('zoom');
    const { unmount } = render(<Stage {...sourced('two')} />);
    expect(shown()).toBe('zoom');
    unmount();
    save('zoom', { s0: 'stretch' });
    render(<Stage {...sourced('two')} />);
    expect(shown()).toBe('stretch');
    expect(tileEl(1).dataset.crop).toBe('zoom');
  });
});
