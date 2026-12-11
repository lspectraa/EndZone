import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { NewsCard } from '../types';
import { MobileHeadlineFiller } from './MobileHeadlineFiller';

function card(id: string, headline: string): NewsCard {
  return {
    id,
    source: 'ESPN',
    builtin: true,
    headline,
    at: 0,
    image: null,
    sport: 'college_football',
    teams: [],
    gameId: null,
    yourTeam: false,
    onTile: null,
    alsoIn: 0,
  };
}

const cards = [card('a', 'First story'), card('b', 'Second story'), card('c', 'Third story'), card('d', 'Fourth story')];

describe('MobileHeadlineFiller', () => {
  it('narrow cell drops source and time', () => {
    render(<MobileHeadlineFiller cards={cards} now={3_600_000} onOpen={() => undefined} width={120} height={220} />);
    expect(screen.getByText('First story')).toBeInTheDocument();
    expect(screen.getByText('Second story')).toBeInTheDocument();
    expect(screen.queryByText('Third story')).not.toBeInTheDocument();
    expect(screen.queryByText(/ESPN/)).not.toBeInTheDocument();
    expect(screen.queryByText(/ago/)).not.toBeInTheDocument();
  });

  it('controls shown leaves one whole row', () => {
    render(
      <MobileHeadlineFiller cards={cards} now={0} onOpen={() => undefined} width={200} height={400} controls />,
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByText('Headlines')).not.toBeInTheDocument();
  });
});
