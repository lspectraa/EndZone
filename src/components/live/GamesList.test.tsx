import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { rowLooks } from '../../lib/thumb/looks';
import { game } from '../../test/fixtures';
import { GamesList } from './GamesList';

const noop = () => undefined;

function list(games = [game('a'), game('b'), game('c')]) {
  return render(
    <GamesList
      games={games}
      view={{ group: 'league', density: 'cards', mineFirst: false }}
      favorites={[]}
      sport="all"
      now={Date.now()}
      tiles={[]}
      selected={new Set()}
      pendingId={null}
      expanded={new Set()}
      onView={noop}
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
});
