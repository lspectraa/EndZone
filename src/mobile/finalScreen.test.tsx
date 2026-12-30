import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { Tile } from '../components/Tile';
import { KEPT_CARD_MS } from '../lib/useKeptCard';
import { game, liveBrk, tile } from '../test/fixtures';
import type { GameView, TileView } from '../types';
import { MobileTile, type TileRole } from './MobileTile';

// The final-score screen is one component on both platforms (ez-073). Each case draws the same game on
// the desktop's tile and on the phone's, with no source, so there is no player.

const brk = { ...liveBrk, state: 'final' as const, muted: true };
const over = (more: Partial<GameView> = {}) =>
  game('g1', { status: 'final', clockLabel: 'FINAL', awayScore: 24, homeScore: 20, ...more });
const finalTile = (more: Partial<TileView> = {}) =>
  tile(1, 'g1', { source: null, brk, closesAt: 90_000, closeTotalMs: 60_000, ...more });
const noop = () => undefined;

interface Case {
  t?: TileView;
  g?: GameView;
  onKeep?: (tile: number) => void;
  onRemove?: (tile: number) => void;
  /** The tile holds the sound. */
  audio?: boolean;
  size?: [number, number];
}

const desktop = (c: Case) => {
  const [w, h] = c.size ?? [1200, 675];
  const p: ComponentProps<typeof Tile> = {
    tile: c.t ?? finalTile(),
    game: c.g ?? over(),
    now: 48_000,
    size: { w, h },
    audioTile: c.audio ? 1 : null,
    useMpvForTuners: false,
    onPin: noop,
    onFeature: noop,
    onBack: noop,
    onNotBreak: noop,
    onOpenProvider: noop,
    onFocusTile: noop,
    onToggleMute: noop,
    onRemove: c.onRemove ?? noop,
    onKeep: c.onKeep ?? noop,
  };
  return <Tile {...p} />;
};

const phoneProps = (c: Case, role: TileRole = 'main'): ComponentProps<typeof MobileTile> => ({
  tile: c.t ?? finalTile(),
  game: c.g ?? over(),
  role,
  position: 0,
  listening: c.audio ?? false,
  now: 48_000,
  masterVolume: 100,
  masterMuted: false,
  sampleMs: null,
  maxHeight: null,
  pinned: false,
  promoted: false,
  bare: false,
  directorOn: true,
  crop: null,
  captions: false,
  onTap: noop,
  onLongPress: noop,
  onItsBack: noop,
  onKeep: c.onKeep ?? noop,
  onRemove: c.onRemove ?? noop,
  onNotBreak: noop,
  onAudio: noop,
  onListen: noop,
  onSources: noop,
  onFrame: async () => undefined,
  onPlaybackFailed: async () => undefined,
  onStreamError: noop,
});
const phone = (c: Case) => <MobileTile {...phoneProps(c)} />;

const card = () => document.querySelector<HTMLElement>('.ov.fin');

/** ResizeObserver that reports one size to the phone's tile (jsdom has no layout). */
function sized(w: number, h: number) {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe(el: Element) {
        if (el.classList.contains('m-tile'))
          this.cb([{ contentRect: { width: w, height: h } } as ResizeObserverEntry], this as never);
      }
      unobserve() {}
      disconnect() {}
    },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the final-score screen is the same on the desktop and the phone (ez-073)', () => {
  const same: [string, Case][] = [
    ['a win', {}],
    ['a tie', { g: over({ awayScore: 20 }) }],
    ['a hidden result', { g: over({ scorePending: true }) }],
    ['a postponed game', { g: over({ status: 'postponed' }) }],
    ['a tile that had the sound', { t: finalTile({ hadAudio: true }) }],
    ['the tile that holds the sound', { audio: true }],
    ['no countdown', { t: finalTile({ closesAt: null, closeTotalMs: null }) }],
  ];
  it.each(same)('%s', (_, c) => {
    const pc = render(desktop(c));
    const want = card()!;
    pc.unmount();
    render(phone(c));
    const got = card()!;
    expect(want.textContent).toMatch(/Final|Postponed/);
    expect(got.getAttribute('aria-label')).toBe(want.getAttribute('aria-label'));
    // The keyboard shortcut is the one thing a phone does not have.
    expect(got.outerHTML).toBe(want.outerHTML.replace(/ aria-keyshortcuts="[^"]*"/g, ''));
  });

  it.each([
    ['desktop', desktop],
    ['phone', phone],
  ])('%s: the score, who won, the countdown and both actions', (_, show) => {
    const onKeep = vi.fn();
    const onRemove = vi.fn();
    render(show({ onKeep, onRemove }));
    expect(card()).toHaveAccessibleName('Tile 2 final: Coldwater Tech 24, Ironwood State 20');
    expect([...card()!.querySelectorAll('.sc')].map((el) => el.textContent)).toEqual(['24', '20']);
    expect(card()!.querySelector('.fside.win')).toHaveClass('a');
    expect(card()).toHaveTextContent('CWT by 4');
    expect(screen.getByRole('timer')).toHaveTextContent('Closes in 0:42');
    fireEvent.click(screen.getByRole('button', { name: 'Keep watching' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close tile 2 now' }));
    expect(onKeep.mock.calls).toEqual([[1]]);
    expect(onRemove.mock.calls).toEqual([[1]]);
  });

  it.each([
    ['desktop', desktop],
    ['phone', phone],
  ])('%s: a hidden result is on neither side, nor in the label', (_, show) => {
    render(show({ g: over({ scorePending: true }) }));
    expect(card()).toHaveAccessibleName('Tile 2 final: result hidden');
    expect(card()).not.toHaveTextContent(/24|20|by 4/);
  });

  it.each([
    ['desktop', desktop],
    ['phone', phone],
  ])('%s: a kept final can be closed, then shrinks to its tag', (_, show) => {
    vi.useFakeTimers();
    const onRemove = vi.fn();
    render(show({ t: finalTile({ kept: true, closesAt: null }), onRemove }));
    expect(card()).toBeNull();
    expect(screen.getByText('Keeping it open · no timer')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onRemove.mock.calls).toEqual([[1]]);
    act(() => vi.advanceTimersByTime(KEPT_CARD_MS));
    expect(screen.queryByText('Keeping it open · no timer')).toBeNull();
    expect(document.querySelector('.keptf')).toHaveTextContent('FinalStill streaming · postgame');
  });
});

describe('fitted to the phone (ez-073)', () => {
  it.each(['main', 'bench', 'grid'] as const)('is on a %s tile', (role) => {
    render(<MobileTile {...phoneProps({}, role)} />);
    expect(card()).toBeInTheDocument();
  });

  it.each(['pip', 'hidden'] as const)('is not on a %s tile', (role) => {
    render(<MobileTile {...phoneProps({}, role)} />);
    expect(card()).toBeNull();
  });

  it.each([
    [360, 203, false],
    [205, 115, true],
    [345, 136, true],
  ])('%i×%i keeps both actions, unlike a desktop tile that small', (w, h, tight) => {
    sized(w, h);
    const onRemove = vi.fn();
    render(phone({ onRemove }));
    expect(card()).toHaveClass('cmp', 'short');
    expect(document.querySelector('.m-tile')!.hasAttribute('data-tight')).toBe(tight);
    expect(screen.getByRole('button', { name: 'Keep' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close tile 2 now' }));
    expect(onRemove).toHaveBeenCalledWith(1);
  });

  it('a desktop tile that small still has Keep alone', () => {
    render(desktop({ size: [360, 203] }));
    expect(card()!.querySelectorAll('button')).toHaveLength(1);
  });

  it('names no keyboard shortcut', () => {
    render(phone({}));
    expect(document.querySelector('.ov.fin [aria-keyshortcuts]')).toBeNull();
  });

  it('a postponed game says so on the score bug too', () => {
    render(phone({ g: over({ status: 'postponed' }) }));
    expect(document.querySelector('.m-bug .clk')).toHaveTextContent('PPD');
  });
});
