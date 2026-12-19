import { act, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { publishNewsArt } from '../../lib/newsArtStore';
import { game } from '../../test/fixtures';
import type { NewsCard } from '../../types';
import { HeadlineRows } from './HeadlineRows';

function card(over: Partial<NewsCard> = {}): NewsCard {
  return {
    id: 'n1',
    source: 'ESPN',
    builtin: true,
    headline: 'Ember Ridge’s walk-on throws two and runs one',
    at: 0,
    image: null,
    sport: 'college_football',
    teams: [],
    gameId: null,
    yourTeam: false,
    onTile: null,
    alsoIn: 0,
    ...over,
  };
}

const thumbs = () => [...document.querySelectorAll<HTMLElement>('.nthumb')];
/** A cached logo address as the shell hands it over (32 hex key). */
const LOGO = `ezlogo://localhost/${'ab12'.repeat(8)}`;

describe('HeadlineRows', () => {
  it('draws the generated B2 thumbnail on every row, never the feed picture', () => {
    render(
      <HeadlineRows
        cards={[
          card(),
          card({
            id: 'n2',
            image: 'ezimg://localhost/abc',
            sport: 'hockey',
            headline: 'Rangers top Devils 4-2',
          }),
        ]}
        count={2}
        variant="lane"
        now={0}
        onOpen={vi.fn()}
        onAll={vi.fn()}
      />,
    );
    expect(document.querySelector('img[src^="ezimg"]')).toBeNull();
    const [first, second] = thumbs();
    expect(first?.dataset.w).toBe('128');
    expect(first?.querySelector('.nsport')).toHaveTextContent('NCAAF');
    expect(first?.querySelector('.nword')).toHaveTextContent('NEWS');
    expect(second?.querySelector('.nsport')).toHaveTextContent('NHL');
    expect(second?.querySelector('.nword')).toHaveTextContent('RECAP');
    expect(second?.dataset.cat).toBe('recap');
    // No board, no league mark: the generic tier and its drawn mark.
    expect(first?.dataset.tier).toBe('generic');
    expect(first?.querySelector('[data-mark="generic"]')).not.toBeNull();
    // The art is decorative; the row's name carries the story.
    expect(first).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getAllByRole('button', { name: /Opens summary/ })).toHaveLength(2);
  });

  it('shows a logo only for a confident team on the board', () => {
    act(() =>
      publishNewsArt({
        games: [
          game('g1', {
            sport: 'college_football',
            home: {
              id: 'iws',
              abbr: 'IWS',
              name: 'Ironwood State',
              color: '#c9473f',
              rank: null,
              logo: LOGO,
            },
          }),
        ],
      }),
    );
    render(
      <HeadlineRows
        cards={[
          card({ id: 'sure', teams: ['iws'], teamsConfident: ['iws'] }),
          card({ id: 'unsure', teams: ['iws'], teamsConfident: [] }),
        ]}
        count={2}
        variant="lane"
        now={0}
        onOpen={vi.fn()}
        onAll={vi.fn()}
      />,
    );
    const [sure, unsure] = thumbs();
    expect(sure?.dataset.tier).toBe('team');
    expect(sure?.querySelector('img')).toHaveAttribute('src', LOGO);
    expect(unsure?.dataset.tier).toBe('generic');
    expect(unsure?.querySelector('img')).toBeNull();
  });

  it('falls back to the team monogram when a logo fails to load', () => {
    act(() =>
      publishNewsArt({
        games: [
          game('g1', {
            home: {
              id: 'iws',
              abbr: 'IWS',
              name: 'Ironwood State',
              color: '#c9473f',
              rank: null,
              logo: LOGO,
            },
          }),
        ],
      }),
    );
    render(
      <HeadlineRows
        cards={[card({ teams: ['iws'], teamsConfident: ['iws'] })]}
        count={1}
        variant="lane"
        now={0}
        onOpen={vi.fn()}
        onAll={vi.fn()}
      />,
    );
    const img = document.querySelector('.nthumb img');
    expect(img).not.toBeNull();
    act(() => {
      img?.dispatchEvent(new Event('error'));
    });
    expect(document.querySelector('.nthumb img')).toBeNull();
    expect(document.querySelector('.nthumb [data-mark="monogram"]')).toHaveTextContent('IWS');
  });

  it('sizes the thumbnail by surface and keeps grid neighbours on different looks', () => {
    const cards = Array.from({ length: 6 }, (_, i) => card({ id: `s${i}`, headline: `Story ${i}` }));
    const { unmount } = render(
      <HeadlineRows
        cards={cards}
        count={6}
        variant="lane"
        layout="grid"
        now={0}
        onOpen={vi.fn()}
        onAll={vi.fn()}
      />,
    );
    const looks = thumbs().map((t) => Number(t.dataset.look));
    expect(thumbs().every((t) => t.dataset.w === '150')).toBe(true);
    for (let i = 0; i < looks.length; i++) {
      if (i % 3 > 0) expect(looks[i]).not.toBe(looks[i - 1]);
      if (i >= 3) expect(looks[i]).not.toBe(looks[i - 3]);
    }
    unmount();
    render(<HeadlineRows cards={cards} count={3} variant="rail" now={0} onOpen={vi.fn()} onAll={vi.fn()} />);
    expect(thumbs().map((t) => t.dataset.w)).toEqual(['104', '104', '104']);
    const rail = thumbs().map((t) => Number(t.dataset.look));
    expect(rail[1]).not.toBe(rail[0]);
    expect(rail[2]).not.toBe(rail[1]);
  });
});
