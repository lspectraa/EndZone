import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NewsCard } from '../types';
import { MobileHeadlineFiller, ROTATE_MS } from './MobileHeadlineFiller';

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

const cards = [
  card('a', 'First story'),
  card('b', 'Second story'),
  card('c', 'Third story'),
  card('d', 'Fourth story'),
];

describe('MobileHeadlineFiller', () => {
  it('narrow cell drops source and time', () => {
    render(
      <MobileHeadlineFiller
        cards={cards}
        now={3_600_000}
        onOpen={() => undefined}
        width={120}
        height={220}
      />,
    );
    expect(screen.getByText('First story')).toBeInTheDocument();
    expect(screen.getByText('Second story')).toBeInTheDocument();
    expect(screen.queryByText('Third story')).not.toBeInTheDocument();
    expect(screen.queryByText(/ESPN/)).not.toBeInTheDocument();
    expect(screen.queryByText(/ago/)).not.toBeInTheDocument();
  });

  it('controls shown leaves one whole row', () => {
    render(
      <MobileHeadlineFiller
        cards={cards}
        now={0}
        onOpen={() => undefined}
        width={200}
        height={400}
        controls
      />,
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByText('Headlines')).not.toBeInTheDocument();
  });

  describe('rotation (as the desktop filler)', () => {
    afterEach(() => vi.useRealTimers());

    it('shows a new set every 20 s, held while pressed', () => {
      vi.useFakeTimers();
      render(
        <MobileHeadlineFiller
          cards={cards}
          now={0}
          onOpen={() => undefined}
          width={120}
          height={124}
          reducedMotion={false}
        />,
      );
      expect(screen.getByText('First story')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Next set ›' })).toBeNull();
      act(() => vi.advanceTimersByTime(ROTATE_MS));
      expect(screen.queryByText('First story')).toBeNull();
      expect(screen.getByText('Third story')).toBeInTheDocument();
      fireEvent.pointerDown(screen.getByRole('region'));
      act(() => vi.advanceTimersByTime(ROTATE_MS * 2));
      expect(screen.getByText('Third story')).toBeInTheDocument();
      fireEvent.pointerUp(screen.getByRole('region'));
      act(() => vi.advanceTimersByTime(ROTATE_MS));
      expect(screen.getByText('First story')).toBeInTheDocument();
    });

    it('with reduced motion it stays put and Next set moves on', () => {
      vi.useFakeTimers();
      render(
        <MobileHeadlineFiller
          cards={cards}
          now={0}
          onOpen={() => undefined}
          width={120}
          height={124}
          reducedMotion
        />,
      );
      expect(screen.getByText('First story')).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(ROTATE_MS * 3));
      expect(screen.getByText('First story')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Next set ›' }));
      expect(screen.queryByText('First story')).toBeNull();
      expect(screen.getByRole('region', { name: /Headlines, 2 to 2 of 4/ })).toBeInTheDocument();
    });
  });
});
