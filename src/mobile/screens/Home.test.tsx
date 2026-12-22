import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../bridge';
import { game, snapshot, tile } from '../../test/fixtures';
import type { GameView, UiSnapshot } from '../../types';
import { Home } from './Home';

const noop = () => undefined;

// Fictional placeholder teams only.
const at = (id: string, abbr: string, over: Partial<GameView>): GameView =>
  game(id, {
    away: { id: abbr, abbr, name: `${abbr} away`, color: '#123456', rank: null },
    home: { id: `${abbr}-h`, abbr: 'HOM', name: `${abbr} home`, color: '#654321', rank: null },
    redZone: false,
    ...over,
  });

function show(snap: UiSnapshot) {
  render(
    <Home
      snap={snap}
      settings={DEFAULT_SETTINGS}
      shown={[]}
      sourceCount={0}
      pendingId={null}
      onWatch={noop}
      onMultiview={noop}
      onSources={noop}
      onSettings={noop}
      onRetry={noop}
      onTile={noop}
      onAdd={noop}
      onFind={noop}
    />,
  );
  return screen.getByRole('article', { name: /^Featured: / });
}

// `topRank` is the core's top-game order (ez-019). `snapshot()` has the director's caption
// "Two-minute drill" for its featured tile.
describe('phone Home: the featured game', () => {
  beforeEach(() => localStorage.clear());

  const games = [
    at('g1', 'AAA', { topRank: 3 }),
    at('g2', 'BBB', { topRank: 1 }),
    at('g3', 'CCC', { topRank: 2 }),
  ];

  it('is the featured tile while that tile plays a stream', () => {
    const hero = show(snapshot({ games, tiles: [tile(0, 'g1', { featured: true })] }));
    expect(hero).toHaveAccessibleName(/AAA/);
    expect(within(hero).getByText('Two-minute drill')).toBeInTheDocument();
  });

  it('is the top game when the tiles only show scores, without the caption of another game', () => {
    const tiles = [tile(0, 'g1', { featured: true, source: null }), tile(1, 'g2', { source: null })];
    const hero = show(snapshot({ games, tiles }));
    expect(hero).toHaveAccessibleName(/BBB/);
    expect(within(hero).queryByText('Two-minute drill')).toBeNull();
    const worth = screen.getByRole('region', { name: /Worth a look/ });
    expect(
      within(worth)
        .getAllByText(/^Details for /)
        .map((el) => el.textContent),
    ).toEqual(['Details for CCC away at CCC home', 'Details for AAA away at AAA home']);
  });

  it('is a game that is on, ahead of an upcoming game with a better place', () => {
    const soon = at('soon', 'DDD', { status: 'scheduled', startsAt: 1_600_000, topRank: 1 });
    const live = at('live', 'EEE', { topRank: 2 });
    expect(show(snapshot({ games: [soon, live], tiles: [] }))).toHaveAccessibleName(/EEE/);
  });

  it('is the best of today when nothing is on', () => {
    const over = at('over', 'AAA', { status: 'final', topRank: 2 });
    const soon = at('soon', 'BBB', { status: 'scheduled', startsAt: 1_600_000, topRank: 1 });
    expect(show(snapshot({ games: [over, soon], tiles: [] }))).toHaveAccessibleName(/BBB/);
  });
});
