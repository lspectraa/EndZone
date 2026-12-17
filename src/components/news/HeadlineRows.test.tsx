import { render, screen } from '@testing-library/react';
import { vi } from 'vitest';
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

describe('HeadlineRows', () => {
  it('text-only items show the sport strip', () => {
    render(
      <HeadlineRows
        cards={[
          card(),
          card({
            id: 'n2',
            image: 'https://cdn.example.org/pic.jpg',
            sport: 'hockey',
            headline: 'A picture',
          }),
        ]}
        count={2}
        variant="lane"
        now={0}
        onOpen={vi.fn()}
        onAll={vi.fn()}
      />,
    );
    expect(screen.getByText('NCAAF')).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('NHL')).toBeInTheDocument();
  });

  it('shows a cached picture and hides a remote one', () => {
    render(
      <HeadlineRows
        cards={[card({ image: 'ezimg://localhost/abc' })]}
        count={1}
        variant="lane"
        now={0}
        onOpen={vi.fn()}
        onAll={vi.fn()}
      />,
    );
    expect(document.querySelector('img')).toHaveAttribute('src', 'ezimg://localhost/abc');
    expect(screen.queryByText('NCAAF')).toBeNull();
  });
});
