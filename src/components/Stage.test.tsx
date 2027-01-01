import { act, fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { layoutGeometry, nextSlotOrder } from '../lib/slots';
import { game, snapshot, tile } from '../test/fixtures';
import { Stage } from './Stage';

const noop = () => undefined;
const actions = {
  onPin: noop,
  onFeature: noop,
  onBack: noop,
  onNotBreak: noop,
  onOpenProvider: noop,
  onFocusTile: noop,
  onToggleMute: noop,
  onRemove: noop,
  onKeep: noop,
};

describe('nextSlotOrder', () => {
  it('fills slots in tile order around the featured tile', () => {
    expect(nextSlotOrder([], null, [0, 1, 2, 3], 0)).toEqual([1, 2, 3]);
  });

  it('swaps the old featured tile into the vacated slot so nothing else moves', () => {
    const before = nextSlotOrder([], null, [0, 1, 2, 3, 4], 0); // [1,2,3,4]
    expect(nextSlotOrder(before, 0, [0, 1, 2, 3, 4], 3)).toEqual([1, 2, 0, 4]);
  });

  it('is idempotent across re-renders (StrictMode)', () => {
    const a = nextSlotOrder([1, 2, 3, 4], 0, [0, 1, 2, 3, 4], 3);
    expect(nextSlotOrder(a, 0, [0, 1, 2, 3, 4], 3)).toEqual(a);
  });

  it('drops removed tiles and appends new ones', () => {
    expect(nextSlotOrder([1, 2, 3], 0, [0, 1, 3, 5], 0)).toEqual([1, 3, 5]);
  });
});

const base = {
  caption: null,
  dwell: null,
  reducedMotion: true,
  useMpvForTuners: false,
  ...actions,
};

const box = (el: HTMLElement) => ({
  x: parseFloat(el.style.left),
  y: parseFloat(el.style.top),
  w: parseFloat(el.style.width),
  h: parseFloat(el.style.height),
});

const expectRect = (el: HTMLElement, r: { x: number; y: number; w: number; h: number }) => {
  const b = box(el);
  expect(b.x).toBeCloseTo(r.x, 1);
  expect(b.y).toBeCloseTo(r.y, 1);
  expect(b.w).toBeCloseTo(r.w, 1);
  expect(b.h).toBeCloseTo(r.h, 1);
};

const tileEl = (n: number) => document.querySelector<HTMLElement>(`[data-tile="${n - 1}"]`) as HTMLElement;

const eight = () => {
  const s = snapshot();
  const games = Array.from({ length: 8 }, (_, i) => game(`g${i + 1}`, { redZone: false }));
  const tiles = Array.from({ length: 8 }, (_, i) =>
    tile(i, `g${i + 1}`, { featured: i === 0, audible: i === 0 }),
  );
  return { ...s, games, tiles };
};

describe('Stage', () => {
  it('picks the main-plus layout for the tile count and puts the featured tile in slot 0', () => {
    const s = snapshot();
    render(<Stage {...base} tiles={s.tiles} games={s.games} featured={0} caption={s.caption} />);
    const stage = screen.getByRole('main', { name: 'Multiview grid' });
    expect(stage).toHaveAttribute('data-layout', 'main3');
    expect(stage).toHaveClass('n4');
    const { rects } = layoutGeometry('main3', 1416, 700, 8);
    const featured = screen.getByRole('button', { name: /^Tile 1:/ });
    expect(featured).toHaveClass('featured');
    expectRect(featured, rects[0]!);
    expectRect(screen.getByRole('button', { name: /^Tile 2:/ }), rects[1]!);
    expect(screen.queryByText('Empty slot · press S to add a source')).not.toBeInTheDocument();
  });

  it('moves a newly featured tile into slot 0 and the old main into its slot', () => {
    const s = snapshot();
    const { rerender } = render(<Stage {...base} tiles={s.tiles} games={s.games} featured={0} />);
    const { rects } = layoutGeometry('main3', 1416, 700, 8);
    const tiles = s.tiles.map((t) => ({ ...t, featured: t.index === 1 }));
    rerender(<Stage {...base} tiles={tiles} games={s.games} featured={1} />);
    expectRect(tileEl(2), rects[0]!);
    expectRect(tileEl(1), rects[1]!);
    expectRect(tileEl(3), rects[2]!);
  });

  it('keeps every tile 16:9 in all eight layouts', () => {
    const s = eight();
    for (const layout of ['focus', 'two', 'main3', 'quad', 'main5', 'grid6', 'main7', 'grid8'] as const) {
      const { unmount } = render(
        <Stage {...base} tiles={s.tiles} games={s.games} featured={0} layout={layout} />,
      );
      const on = [...document.querySelectorAll<HTMLElement>('.tile[data-tile]:not(.offscreen)')];
      expect(on.length).toBe(layoutGeometry(layout, 1416, 700).rects.length);
      for (const el of on) {
        const b = box(el);
        if (layout !== 'focus') expect(b.w / b.h).toBeCloseTo(16 / 9, 2);
      }
      unmount();
    }
  });

  it('fills the stage with a single tile and shows one empty prompt when there are none', () => {
    const s = snapshot();
    const { rerender } = render(<Stage {...base} tiles={[s.tiles[0]!]} games={s.games} featured={0} />);
    expect(screen.getByRole('main', { name: 'Multiview grid' })).toHaveAttribute('data-layout', 'focus');
    expectRect(
      screen.getByRole('button', { name: /^Tile 1:/ }),
      layoutGeometry('focus', 1416, 700).rects[0]!,
    );
    expect(screen.queryByText('Empty slot · press S to add a source')).not.toBeInTheDocument();
    rerender(<Stage {...base} tiles={[]} games={s.games} featured={null} />);
    expect(screen.getAllByText('Empty slot · press S to add a source')).toHaveLength(1);
  });

  it('spare rect after hidden tiles shows a filler', () => {
    const s = snapshot();
    const cards = Array.from({ length: 6 }, (_, i) => ({
      id: `n${i}`,
      source: 'ESPN',
      builtin: true,
      headline: `Story ${i}`,
      at: 0,
      image: null,
      sport: 'college_football' as const,
      teams: [],
      gameId: null,
      yourTeam: false,
      onTile: null,
      alsoIn: 0,
    }));
    const { liveBrk } = { liveBrk: s.tiles[0]!.brk };
    const away = [3, 4, 5].map((index) =>
      tile(index, `g${index}`, { brk: { ...liveBrk, state: 'halftime' } }),
    );
    render(
      <Stage
        {...base}
        tiles={[...s.tiles.slice(0, 2), tile(2, 'g3'), ...away]}
        games={s.games}
        featured={0}
        news={cards}
        newsFill
      />,
    );
    expect(document.querySelector('[data-filler]')).not.toBeNull();
    expect(screen.getByText('Story 0')).toBeInTheDocument();
    expect(document.querySelector('[data-tile="0"]')).not.toHaveAttribute('data-filler');
  });

  it('puts a commercial in a spare slot before a headline filler', () => {
    const live = tile(0, 'g0');
    const cards = Array.from({ length: 6 }, (_, i) => ({
      id: `n${i}`,
      source: 'ESPN',
      builtin: true,
      headline: `Story ${i}`,
      at: 0,
      image: null,
      sport: 'college_football' as const,
      teams: [],
      gameId: null,
      yourTeam: false,
      onTile: null,
      alsoIn: 0,
    }));
    render(
      <Stage
        {...base}
        tiles={[live, tile(1, 'g1'), tile(2, 'g2', { brk: { ...live.brk, state: 'break', muted: true } })]}
        games={[]}
        featured={0}
        layoutAuto
        autoStyle="grid"
        autoOn={[0, 1, 2]}
        news={cards}
        newsFill
      />,
    );
    const stage = screen.getByRole('main', { name: 'Multiview grid' });
    expect(stage).toHaveAttribute('data-layout', 'quad');
    const commercial = document.querySelector('[data-tile="2"]');
    const filler = document.querySelector('[data-filler]');
    expect(commercial).not.toBeNull();
    expect(commercial).not.toHaveClass('offscreen');
    expect(filler).not.toBeNull();
    expect(commercial!.compareDocumentPosition(filler!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('no games on shows message and Go to Home, no fillers', () => {
    const onHome = vi.fn();
    const cards = [
      {
        id: 'n',
        source: 'ESPN',
        builtin: true,
        headline: 'Story',
        at: 0,
        image: null,
        sport: 'college_football' as const,
        teams: [],
        gameId: null,
        yourTeam: false,
        onTile: null,
        alsoIn: 0,
      },
    ];
    render(
      <Stage
        {...base}
        tiles={[]}
        games={[]}
        featured={null}
        news={cards}
        newsFill
        board={{ kind: 'noGames', parked: 2, firstRun: false }}
        onHome={onHome}
      />,
    );
    expect(screen.getByRole('heading', { name: /No games on right now/ })).toBeInTheDocument();
    expect(screen.getByText(/2 games are at halftime/)).toBeInTheDocument();
    expect(document.querySelector('[data-filler]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Go to Home' }));
    expect(onHome).toHaveBeenCalled();
  });

  it('fits the grid to the page when the first game opens on the No games on page', () => {
    const size = (name: 'clientWidth' | 'clientHeight', px: number) =>
      vi.spyOn(HTMLElement.prototype, name, 'get').mockReturnValue(px);
    const spies = [size('clientWidth', 640), size('clientHeight', 360)];
    try {
      const s = snapshot();
      const props = { ...base, layout: 'focus' as const, games: s.games, onHome: () => undefined };
      const { rerender } = render(
        <Stage
          {...props}
          tiles={[]}
          featured={null}
          board={{ kind: 'noGames', parked: 0, firstRun: false }}
        />,
      );
      rerender(
        <Stage
          {...props}
          tiles={[s.tiles[0]!]}
          featured={0}
          board={{ kind: 'games', parked: 0, firstRun: false }}
        />,
      );
      const shown = document.querySelector<HTMLElement>('[data-tile="0"]')!;
      expect(shown.style.width).toBe('640px');
      expect(shown.style.height).toBe('360px');
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });

  it('last final closing leads to no games on', () => {
    vi.useFakeTimers();
    try {
      const s = snapshot();
      const counting = [{ ...s.tiles[0]!, closesAt: 300_000, closeTotalMs: 300_000 }];
      const props = { ...base, games: s.games, featured: null, onHome: () => undefined };
      const { rerender } = render(
        <Stage {...props} tiles={counting} board={{ kind: 'games', parked: 0, firstRun: true }} />,
      );
      rerender(<Stage {...props} tiles={[]} board={{ kind: 'noGames', parked: 0, firstRun: true }} />);
      expect(screen.getByRole('button', { name: 'Go to Home' })).toHaveFocus();
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.getByText('Final closed. No games on right now.')).toBeInTheDocument();
      expect(screen.getByText(/No sources yet/)).toBeInTheDocument();
      expect(document.querySelector('[data-filler]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('an empty multiview opened from the nav announces nothing and leaves focus alone', () => {
    vi.useFakeTimers();
    try {
      const field = document.createElement('input');
      document.body.append(field);
      field.focus();
      const { rerender } = render(
        <Stage
          {...base}
          tiles={[]}
          games={[]}
          featured={null}
          board={{ kind: 'noGames', parked: 0, firstRun: false }}
          onHome={() => undefined}
        />,
      );
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.queryByText(/Final closed/)).toBeNull();
      expect(field).toHaveFocus();
      // A game that drops out while a text field has focus: one line is read, focus stays put.
      const s = snapshot();
      const props = { ...base, games: s.games, featured: null, onHome: () => undefined };
      rerender(
        <Stage
          {...props}
          tiles={s.tiles.slice(0, 1)}
          board={{ kind: 'games', parked: 0, firstRun: false }}
        />,
      );
      rerender(<Stage {...props} tiles={[]} board={{ kind: 'noGames', parked: 0, firstRun: false }} />);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.getByText('No games on right now.')).toBeInTheDocument();
      expect(field).toHaveFocus();
      field.remove();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows empty slots when a layout has more slots than tiles', () => {
    const s = snapshot();
    render(<Stage {...base} tiles={s.tiles.slice(0, 3)} games={s.games} featured={0} layout="quad" />);
    expect(screen.getAllByText('Empty slot · press S to add a source')).toHaveLength(1);
  });

  it('uses the Eight layout with eight equal tiles', () => {
    const s = eight();
    render(<Stage {...base} tiles={s.tiles} games={s.games} featured={0} layout="grid8" />);
    expect(screen.getByRole('main', { name: 'Multiview grid' })).toHaveClass('n8', 'l-grid8');
    const widths = new Set(s.tiles.map((t) => box(tileEl(t.index + 1)).w.toFixed(2)));
    expect(widths.size).toBe(1);
  });

  it('keeps tiles that do not fit the layout mounted off-screen, muted and inert', () => {
    const s = eight();
    const onVisible = vi.fn();
    render(
      <Stage
        {...base}
        tiles={s.tiles.slice(0, 7)}
        games={s.games}
        featured={0}
        layout="quad"
        onVisible={onVisible}
      />,
    );
    const off = document.querySelectorAll<HTMLElement>('.tile.offscreen');
    expect(off).toHaveLength(3);
    off.forEach((el) => {
      expect(el).toHaveAttribute('inert');
      expect(el).toHaveAttribute('aria-hidden', 'true');
      expect(el.tabIndex).toBe(-1);
    });
    expect(onVisible).toHaveBeenLastCalledWith([0, 1, 2, 3]);
  });

  it('does not reorder an equal layout when another on-screen tile becomes main', () => {
    const s = eight();
    const tiles = s.tiles.slice(0, 4);
    const { rerender } = render(<Stage {...base} tiles={tiles} games={s.games} featured={0} layout="quad" />);
    const before = tiles.map((t) => box(tileEl(t.index + 1)));
    const next = tiles.map((t) => ({ ...t, featured: t.index === 3 }));
    rerender(<Stage {...base} tiles={next} games={s.games} featured={3} layout="quad" />);
    tiles.forEach((t, k) => expectRect(tileEl(t.index + 1), before[k]!));
  });

  it('has no "Also live" bench in any layout', () => {
    const s = eight();
    for (const layout of ['focus', 'two', 'main3', 'quad', 'main5', 'grid6', 'main7', 'grid8'] as const) {
      const { unmount } = render(
        <Stage {...base} tiles={s.tiles.slice(0, 4)} games={s.games} featured={0} layout={layout} />,
      );
      expect(screen.queryByRole('heading', { name: 'Also live' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Swap in/ })).not.toBeInTheDocument();
      expect(document.querySelector('.bench')).toBeNull();
      unmount();
    }
  });

  it('trades slots from the swap picker', async () => {
    const s = eight();
    const tiles = s.tiles.slice(0, 4);
    const onClose = vi.fn();
    const { rects } = layoutGeometry('quad', 1416, 700, 8);
    const { rerender } = render(
      <Stage
        {...base}
        tiles={tiles}
        games={s.games}
        featured={0}
        layout="quad"
        swap={{ tile: 1, liveOnly: false, anchor: null }}
        onSwapClose={onClose}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: 'Swap tile 2' });
    expect(dialog).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getAllByRole('menuitem').find((b) => b.textContent?.includes('tile 4'))!);
    });
    expect(onClose).toHaveBeenCalled();
    rerender(<Stage {...base} tiles={tiles} games={s.games} featured={0} layout="quad" swap={null} />);
    expectRect(tileEl(4), rects[1]!);
    expectRect(tileEl(2), rects[3]!);
  });

  it("opens a game that is on no tile in the picked tile's place", async () => {
    const s = eight();
    const tiles = s.tiles.slice(0, 4);
    const onOpenGame = vi.fn(async () => 4);
    render(
      <Stage
        {...base}
        tiles={tiles}
        games={s.games}
        featured={0}
        layout="quad"
        swap={{ tile: 2, liveOnly: false, anchor: null }}
        onOpenGame={onOpenGame}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getAllByRole('menuitem').find((b) => b.textContent?.includes('not on a tile'))!);
    });
    expect(onOpenGame).toHaveBeenCalledWith('g5', 2, false);
  });

  it('auto focuses the only game on and grows when a commercial ends', () => {
    const s = snapshot();
    const tiles = s.tiles.map((t) =>
      t.index === 0 ? t : { ...t, brk: { ...t.brk, state: 'break' as const, halftime: false, muted: true } },
    );
    const { rerender } = render(<Stage {...base} tiles={tiles} games={s.games} featured={0} />);
    const stage = screen.getByRole('main', { name: 'Multiview grid' });
    expect(stage).toHaveAttribute('data-layout', 'focus');
    expect(document.querySelectorAll('.tile[data-tile]:not(.offscreen)')).toHaveLength(1);
    const back = tiles.map((t) =>
      t.index === 1 ? { ...t, brk: { ...t.brk, state: 'live' as const, muted: false } } : t,
    );
    rerender(<Stage {...base} tiles={back} games={s.games} featured={0} />);
    // Two games on: 1 + 3, the commercials fill the two spare slots.
    expect(stage).toHaveAttribute('data-layout', 'main3');
    expect(document.querySelectorAll('.tile[data-tile]:not(.offscreen)')).toHaveLength(4);
  });

  it('lays Auto out as equal tiles when the core says no game stands out', () => {
    const s = eight();
    const four = s.tiles.slice(0, 4);
    const { rerender } = render(
      <Stage {...base} tiles={four} games={s.games} featured={2} autoStyle="grid" />,
    );
    const stage = screen.getByRole('main', { name: 'Multiview grid' });
    expect(stage).toHaveAttribute('data-layout', 'quad');
    expect(new Set(four.map((t) => box(tileEl(t.index + 1)).w.toFixed(2))).size).toBe(1);
    // One game stands out: a main tile plus the rest, with the featured game in slot 0.
    rerender(<Stage {...base} tiles={four} games={s.games} featured={2} autoStyle="main_plus" />);
    expect(stage).toHaveAttribute('data-layout', 'main3');
    expectRect(tileEl(3), layoutGeometry('main3', 1416, 700, 8).rects[0]!);
    rerender(<Stage {...base} tiles={s.tiles.slice(0, 6)} games={s.games} featured={2} autoStyle="grid" />);
    expect(stage).toHaveAttribute('data-layout', 'grid6');
    rerender(<Stage {...base} tiles={s.tiles} games={s.games} featured={2} autoStyle="grid" />);
    expect(stage).toHaveAttribute('data-layout', 'grid8');
    // A layout the user picked wins over the shape.
    rerender(
      <Stage
        {...base}
        tiles={s.tiles}
        games={s.games}
        featured={2}
        autoStyle="grid"
        layout="main5"
        layoutAuto={false}
      />,
    );
    expect(stage).toHaveAttribute('data-layout', 'main5');
  });

  it('gives the stage to the featured game while Auto is on focus, and back (ez-080)', () => {
    const s = eight();
    const six = s.tiles.slice(0, 6);
    const shown = () => document.querySelectorAll('.tile[data-tile]:not(.offscreen)');
    const at = (autoStyle: 'main_plus' | 'grid' | 'focus') => (
      <Stage {...base} tiles={six} games={s.games} featured={2} autoStyle={autoStyle} />
    );
    const { rerender } = render(at('grid'));
    const stage = screen.getByRole('main', { name: 'Multiview grid' });
    expect(stage).toHaveAttribute('data-layout', 'grid6');
    rerender(at('focus'));
    expect(stage).toHaveAttribute('data-layout', 'focus');
    expect(shown()).toHaveLength(1);
    expect(tileEl(3)).not.toHaveClass('offscreen');
    expectRect(tileEl(3), layoutGeometry('focus', 1416, 700, 8).rects[0]!);
    // The others stay mounted, so none has to start again.
    expect(document.querySelectorAll('.tile[data-tile]')).toHaveLength(6);
    rerender(at('grid'));
    expect(stage).toHaveAttribute('data-layout', 'grid6');
    expect(shown()).toHaveLength(6);
    // A layout the user picked is not Auto's to change.
    rerender(
      <Stage
        {...base}
        tiles={six}
        games={s.games}
        featured={2}
        autoStyle="focus"
        layout="quad"
        layoutAuto={false}
      />,
    );
    expect(stage).toHaveAttribute('data-layout', 'quad');
    expect(shown()).toHaveLength(4);
  });

  it('hides an intermission in Auto and keeps it on a chosen layout', () => {
    const s = snapshot();
    const tiles = s.tiles.map((t) =>
      t.index === 1 ? { ...t, brk: { ...t.brk, state: 'intermission' as const, muted: true } } : t,
    );
    const { rerender } = render(<Stage {...base} tiles={tiles} games={s.games} featured={0} />);
    expect(tileEl(2)).toHaveClass('offscreen');
    rerender(
      <Stage {...base} tiles={tiles} games={s.games} featured={0} layout="main3" layoutAuto={false} />,
    );
    expect(tileEl(2)).not.toHaveClass('offscreen');
  });

  it('points at the panel when every stream is between periods', () => {
    const s = snapshot();
    const tiles = s.tiles.map((t) => ({
      ...t,
      brk: { ...t.brk, state: 'intermission' as const, muted: true },
    }));
    render(<Stage {...base} tiles={tiles} games={s.games} featured={0} />);
    expect(screen.getByText(/still listed in the panel/)).toBeInTheDocument();
  });

  it('draws a break as a lower-third over the stream', () => {
    const s = snapshot();
    render(<Stage {...base} tiles={s.tiles} games={s.games} featured={0} />);
    const t = screen.getByRole('button', { name: /^Tile 3:/ });
    expect(t).toHaveClass('is-break');
    expect(t.querySelector('.ov.bk')).not.toBeNull();
    expect(t.querySelector('.brk, .dim')).toBeNull();
    expect(t.style.filter).toBe('');
    expect(t.style.opacity).toBe('');
    expect(screen.queryByLabelText('Games in break')).not.toBeInTheDocument();
  });

  it('shows provider windows as a remote-control note, never as video', () => {
    const s = snapshot();
    const onOpenProvider = vi.fn();
    const tiles = [
      {
        ...s.tiles[0]!,
        detection: 'data_only' as const,
        source: {
          label: 'Provider window',
          typeLabel: 'Provider window',
          detail: 'remote-control mode',
          kind: { kind: 'provider_window' as const, external_url: 'https://watch.example.com/x' },
        },
      },
    ];
    const { container } = render(
      <Stage {...base} tiles={tiles} games={s.games} featured={0} onOpenProvider={onOpenProvider} />,
    );
    expect(container.querySelector('video')).toBeNull();
    screen.getByRole('button', { name: 'Open window' }).click();
    expect(onOpenProvider).toHaveBeenCalledWith(0, 'https://watch.example.com/x');
  });

  it('shows no director score on the tiles', () => {
    const s = eight();
    render(<Stage {...base} tiles={s.tiles} games={s.games} featured={0} />);
    expect(screen.queryByText('Director score')).toBeNull();
    expect(document.querySelector('.dscore')).toBeNull();
  });

  it('trades slots when a tile is dragged onto another (ez-063)', () => {
    const s = eight();
    const tiles = s.tiles.slice(0, 4);
    const { rects } = layoutGeometry('quad', 1416, 700, 8);
    render(<Stage {...base} tiles={tiles} games={s.games} featured={0} layout="quad" />);
    const a = tileEl(2);
    const b = tileEl(4);
    const original = document.elementFromPoint;
    document.elementFromPoint = () => b;
    fireEvent.pointerDown(a, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(a, { clientX: 40, clientY: 12, pointerId: 1 });
    expect(b.classList.contains('is-drop')).toBe(true);
    fireEvent.pointerUp(a, { clientX: 40, clientY: 12, pointerId: 1 });
    document.elementFromPoint = original;
    expectRect(tileEl(4), rects[1]!);
    expectRect(tileEl(2), rects[3]!);
  });
});
