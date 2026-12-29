import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { rowLooks } from '../../lib/thumb/looks';
import { game } from '../../test/fixtures';
import { GamesList, type GamesView } from './GamesList';

const noop = () => undefined;

function list(
  games = [game('a'), game('b'), game('c')],
  over: {
    group?: GamesView['group'];
    manyDays?: boolean;
    now?: number;
    onView?: (v: GamesView) => void;
  } = {},
) {
  return render(
    <GamesList
      games={games}
      view={{ group: over.group ?? 'league', density: 'cards', mineFirst: false }}
      favorites={[]}
      sport="all"
      now={over.now ?? Date.now()}
      manyDays={over.manyDays}
      tiles={[]}
      selected={new Set()}
      pendingId={null}
      expanded={new Set()}
      onView={over.onView ?? noop}
      onToggleExpand={noop}
      onPlay={vi.fn()}
      onToggleSelect={vi.fn()}
      onGoWatch={noop}
      onToggleTeam={vi.fn()}
      onOpen={vi.fn()}
      onClear={noop}
      filtered={false}
      offSeason={['baseball']}
    />,
  );
}

describe('GamesList', () => {
  it('lays a league out as a horizontal row whose neighbours never share a look', () => {
    list();
    expect(document.querySelector('.home-grid')).toBeNull();
    const row = document.querySelector('.home-row');
    expect(row).toHaveAttribute('data-focus-row', 'cards');
    const cards = [...(row?.querySelectorAll<HTMLElement>('[data-focus-card]') ?? [])];
    expect(cards.map((c) => c.dataset.col)).toEqual(['0', '1', '2']);
    const looks = cards.map((c) => Number(c.dataset.look));
    expect(looks).toEqual(rowLooks(['a', 'b', 'c']));
    expect(looks[0]).not.toBe(looks[1]);
    expect(looks[1]).not.toBe(looks[2]);
  });

  it('keeps an off-season league as one focus stop and no cards', () => {
    list();
    const strip = screen.getByRole('region', { name: 'MLB: off-season' });
    expect(strip).toHaveAttribute('data-focus-row', 'strip');
    expect(strip).toHaveAttribute('tabindex', '0');
    expect(within(strip).queryAllByRole('listitem')).toHaveLength(0);
    expect(strip.querySelector('.thumb-art')).toBeNull();
  });

  it('offers Day with games on more than one day, and groups by it (ez-070)', () => {
    const now = new Date(2026, 11, 29, 13).getTime();
    const games = [
      game('tomorrow', { status: 'scheduled', startsAt: new Date(2026, 11, 30, 19).getTime() }),
      game('tonight', { status: 'scheduled', startsAt: new Date(2026, 11, 29, 20).getTime() }),
    ];
    const onView = vi.fn();
    const { unmount } = list(games, { manyDays: true, now, onView });
    const choices = () =>
      within(screen.getByRole('group', { name: 'Group by' }))
        .getAllByRole('button')
        .map((b) => b.textContent);
    expect(choices()).toEqual(['League', 'Status', 'Day', 'Start time']);
    fireEvent.click(screen.getByRole('button', { name: 'Day' }));
    expect(onView).toHaveBeenCalledWith({ group: 'day', density: 'cards', mineFirst: false });
    unmount();

    const byDay = list(games, { group: 'day', manyDays: true, now });
    expect(screen.getByRole('button', { name: 'Day' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Today 1',
      'Tomorrow 1',
    ]);
    byDay.unmount();

    // One day on the board: no Day choice, and a saved Day shows the start times.
    list([games[1]!], { group: 'day', now });
    expect(choices()).toEqual(['League', 'Status', 'Start time']);
    expect(screen.getByRole('button', { name: 'Start time' })).toHaveAttribute('aria-pressed', 'true');
  });
});
