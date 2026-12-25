import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { game, slotsView, snapshot, tile } from '../test/fixtures';
import type { TileView, UiSnapshot } from '../types';
import { Bench, OnScreenRows, type RowActions } from './Bench';
import { benchRows } from './lib/bench';

const teams = (n: number) => ({
  away: { id: `a${n}`, abbr: `AW${n}`, name: `Away ${n}`, color: '#336699', rank: null },
  home: { id: `h${n}`, abbr: `HM${n}`, name: `Home ${n}`, color: '#996633', rank: null },
});
/** Tile 1 is on screen, tiles 2 and 3 wait. Tile 3 is back from its break. */
const board = (over: Partial<UiSnapshot> = {}): UiSnapshot => {
  const slots = slotsView([90, 60, 50], [0]);
  return snapshot({
    games: [0, 1, 2].map((n) => game(`g${n}`, { ...teams(n), clockLabel: 'Q3 11:02' })),
    tiles: [0, 1, 2].map((n) => tile(n, `g${n}`, { featured: n === 0, audible: n === 0 })),
    slots: {
      ...slots,
      candidates: slots.candidates.map((c) => (c.tile === 2 ? { ...c, phase: 'returning' as const } : c)),
    },
    ...over,
  });
};

describe('Bench (ez-033)', () => {
  const setup = (s = board()) => {
    const onSwapIn = vi.fn();
    const onEdit = vi.fn();
    render(<Bench rows={benchRows(s)} now={s.now} onSwapIn={onSwapIn} onEdit={onEdit} />);
    return { onSwapIn, onEdit, user: userEvent.setup() };
  };

  it('counts its games, and each has its artwork, one status and one button', async () => {
    const { onSwapIn, user } = setup();
    const bench = within(screen.getByRole('region', { name: 'Bench · 2 tiles' }));
    const [first, second] = bench.getAllByRole('listitem');
    expect(first!.querySelector('.thumb-art')).not.toBeNull();
    expect(within(first!).getAllByText('Live')).toHaveLength(1);
    expect(within(first!).getAllByRole('button')).toHaveLength(1);
    await user.click(within(first!).getByRole('button', { name: 'Swap in AW1–HM1, tile 2' }));
    expect(onSwapIn).toHaveBeenLastCalledWith(1);
    expect(within(second!).getByText('It’s back')).toBeInTheDocument();
    const back = within(second!).getByRole('button', { name: 'Put back AW2–HM2, tile 3' });
    expect(back).toHaveClass('pri');
    await user.click(back);
    expect(onSwapIn).toHaveBeenLastCalledWith(2);
  });

  it('breaks its line between the parts, never inside a score', () => {
    setup();
    const line = screen.getAllByRole('listitem')[0]!.querySelector('small')!;
    expect([...line.querySelectorAll('span')].map((x) => x.textContent)).toEqual(['Q3 11:02 ·', 'AW1 17–20']);
    expect(line.textContent!.trim()).toBe('Q3 11:02 · AW1 17–20');
  });

  it('with every stream on screen it says so, and a game can still be added', async () => {
    const { onEdit, user } = setup(board({ slots: slotsView([90, 60, 50], [0, 1, 2]) }));
    expect(screen.getByText('Every stream is on screen.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit the bench: add a game' }));
    expect(onEdit).toHaveBeenCalledOnce();
  });
});

describe('the games on screen, one row each (ez-033)', () => {
  const setup = (s: UiSnapshot, main: number | null = 0) => {
    const a: RowActions = { onMenu: vi.fn(), onKeep: vi.fn(), onSwapLive: vi.fn(), onListen: vi.fn() };
    render(<OnScreenRows order={[0, 1]} main={main} snap={s} slots={s.slots ?? null} listening={0} a={a} />);
    return { a, user: userEvent.setup(), rows: within(screen.getByRole('list')).getAllByRole('listitem') };
  };
  const final = (...at: number[]) => {
    const s = board();
    const tiles: TileView[] = s.tiles.map((t) =>
      at.includes(t.index) ? { ...t, brk: { ...t.brk, state: 'final' } } : t,
    );
    return { ...s, tiles };
  };

  it('have the sound and the tile menu, without a long press', async () => {
    const { a, user, rows } = setup(board());
    expect(within(rows[0]!).getByRole('button', { name: 'Hearing tile 1' })).toBePressed();
    await user.click(within(rows[1]!).getByRole('button', { name: 'Listen to tile 2' }));
    expect(a.onListen).toHaveBeenCalledWith(1);
    await user.click(within(rows[1]!).getByRole('button', { name: 'More for tile 2, AW1–HM1' }));
    expect(a.onMenu).toHaveBeenCalledWith(1);
  });

  it('say why the director leaves a game on', () => {
    const s = board();
    const { rows } = setup({ ...s, slots: { ...s.slots!, guards: { 1: 'pinned' } } });
    expect(within(rows[1]!).getByText('Pinned')).toBeInTheDocument();
  });

  it('a small final has its choices here; the big one has them on its picture', async () => {
    const { a, user, rows } = setup(final(0, 1));
    expect(within(rows[0]!).queryByRole('button', { name: 'Keep watching' })).toBeNull();
    await user.click(within(rows[1]!).getByRole('button', { name: 'Keep watching' }));
    expect(a.onKeep).toHaveBeenCalledWith(1);
    await user.click(within(rows[1]!).getByRole('button', { name: 'Swap in live' }));
    expect(a.onSwapLive).toHaveBeenCalledWith(1);
  });

  it('in 2×2 every final has them here', () => {
    const { rows } = setup(final(0), null);
    expect(within(rows[0]!).getByRole('button', { name: 'Keep watching' })).toBeInTheDocument();
  });
});
