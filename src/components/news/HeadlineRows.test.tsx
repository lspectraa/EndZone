import { act, fireEvent, render, screen } from '@testing-library/react';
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
  it('draws the generated B2 thumbnail on the side panel’s rows, never the feed picture', () => {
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
        variant="rail"
        now={0}
        onOpen={vi.fn()}
        onAll={vi.fn()}
      />,
    );
    expect(document.querySelector('img[src^="ezimg"]')).toBeNull();
    const [first, second] = thumbs();
    expect(first?.dataset.w).toBe('104');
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
        variant="rail"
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
        variant="rail"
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

  it('keeps the side panel’s neighbours on different looks', () => {
    const cards = Array.from({ length: 6 }, (_, i) => card({ id: `s${i}`, headline: `Story ${i}` }));
    render(<HeadlineRows cards={cards} count={3} variant="rail" now={0} onOpen={vi.fn()} onAll={vi.fn()} />);
    expect(thumbs().map((t) => t.dataset.w)).toEqual(['104', '104', '104']);
    const rail = thumbs().map((t) => Number(t.dataset.look));
    expect(rail[1]).not.toBe(rail[0]);
    expect(rail[2]).not.toBe(rail[1]);
  });

  it('gives the desktop Live’s cards the News page’s generated picture, the source and the age', () => {
    const home = { id: 'iws', abbr: 'IWS', name: 'Ironwood State', color: '#c9473f', rank: null, logo: LOGO };
    act(() => publishNewsArt({ games: [game('g1', { sport: 'college_football', home })] }));
    const onOpen = vi.fn();
    render(
      <HeadlineRows
        cards={[
          card({ id: 'sure', teams: ['iws'], teamsConfident: ['iws'] }),
          card({ id: 'unsure', teams: ['iws'], teamsConfident: [], image: 'ezimg://localhost/abc' }),
          card({ id: 'nhl', sport: 'hockey', headline: 'Rangers top Devils 4-2' }),
        ]}
        count={3}
        variant="lane"
        now={0}
        onOpen={onOpen}
        onAll={vi.fn()}
      />,
    );
    const [sure, unsure, nhl] = thumbs();
    expect(thumbs()).toHaveLength(3);
    expect(document.querySelector('.hl-mark, img[src^="ezimg"]')).toBeNull();
    expect(sure?.dataset.tier).toBe('team');
    expect(sure?.querySelector('img')).toHaveAttribute('src', LOGO);
    expect(unsure?.dataset.tier).toBe('generic');
    expect(nhl?.querySelector('.nsport')).toHaveTextContent('NHL');
    expect(nhl?.querySelector('.nword')).toHaveTextContent('RECAP');
    expect(unsure?.dataset.look).not.toBe(sure?.dataset.look);
    expect(document.querySelector('.hl-card .hl-meta > span')).toHaveTextContent('ESPN');
    const [first] = screen.getAllByRole('button', { name: /^ESPN, .*Opens summary$/ });
    fireEvent.click(first!);
    expect(onOpen).toHaveBeenCalledWith('sure');
  });

  it.each(['phone'] as const)(
    'the phone Live’s cards (%s) have a round mark and no picture (ez-067)',
    (variant) => {
      const home = {
        id: 'iws',
        abbr: 'IWS',
        name: 'Ironwood State',
        color: '#c9473f',
        rank: null,
        logo: LOGO,
      };
      act(() => publishNewsArt({ games: [game('g1', { sport: 'college_football', home })] }));
      const onOpen = vi.fn();
      render(
        <HeadlineRows
          cards={[
            card({ id: 'sure', teams: ['iws'], teamsConfident: ['iws'] }),
            card({ id: 'unsure', teams: ['iws'], teamsConfident: [], image: 'ezimg://localhost/abc' }),
            card({ id: 'nhl', sport: 'hockey', headline: 'Rangers top Devils 4-2' }),
          ]}
          count={3}
          variant={variant}
          now={0}
          onOpen={onOpen}
          onAll={vi.fn()}
        />,
      );
      expect(thumbs()).toHaveLength(0);
      expect(document.querySelector('img[src^="ezimg"]')).toBeNull();
      const [sure, unsure, nhl] = [...document.querySelectorAll('.hl-mark')];
      // The team's logo only for a story that is surely about it, else its league.
      expect(sure!.querySelector('img')).toHaveAttribute('src', LOGO);
      expect(unsure).toHaveTextContent('NCAAF');
      expect(nhl).toHaveTextContent('NHL');
      fireEvent.error(sure!.querySelector('img')!);
      expect(sure).toHaveTextContent('IWS');
      expect(document.querySelectorAll('.hl-meta')[2]).toHaveTextContent('NHL · RECAP');
      const [first] = screen.getAllByRole('button', { name: /^ESPN, .*Opens summary$/ });
      fireEvent.click(first!);
      expect(onOpen).toHaveBeenCalledWith('sure');
    },
  );
});
