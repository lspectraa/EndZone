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
        height={240}
      />,
    );
    expect(screen.getByText('First story')).toBeInTheDocument();
    expect(screen.getByText('Second story')).toBeInTheDocument();
    expect(screen.queryByText('Third story')).not.toBeInTheDocument();
    expect(screen.queryByText(/ESPN/)).not.toBeInTheDocument();
    expect(screen.queryByText(/ago/)).not.toBeInTheDocument();
    // A narrow cell stacks a smaller B2 thumbnail (the cell less its padding) over the headline.
    const thumbs = [...document.querySelectorAll<HTMLElement>('.nthumb')];
    expect(thumbs.map((t) => t.dataset.w)).toEqual(['98', '98']);
    expect(screen.getByRole('region')).toHaveClass('stacked', 'narrow');
  });

  it('a 2x2 or 1+3 cell stacks the 128 px thumbnail over the source and headline', () => {
    render(
      <MobileHeadlineFiller
        cards={cards}
        now={3_600_000}
        onOpen={() => undefined}
        width={186}
        height={400}
      />,
    );
    const region = screen.getByRole('region');
    expect(region).toHaveClass('stacked');
    expect(region).not.toHaveClass('narrow');
    const thumbs = [...document.querySelectorAll<HTMLElement>('.nthumb')];
    expect(thumbs.length).toBeGreaterThan(0);
    expect(thumbs.every((t) => t.dataset.w === '128')).toBe(true);
    // The feed's name stays on every row.
    expect(screen.getAllByText(/ESPN · /).length).toBe(thumbs.length);
  });

  it('a full-width cell keeps the thumbnail beside the headline', () => {
    render(<MobileHeadlineFiller cards={cards} now={0} onOpen={() => undefined} width={360} height={400} />);
    expect(screen.getByRole('region')).not.toHaveClass('stacked');
  });

  it('draws the 128 px B2 thumbnail on each row, never the feed picture', () => {
    render(
      <MobileHeadlineFiller
        cards={cards.map((c) => ({ ...c, image: 'ezimg://localhost/pic' }))}
        now={0}
        onOpen={() => undefined}
        width={360}
        height={400}
      />,
    );
    const thumbs = [...document.querySelectorAll<HTMLElement>('.nthumb')];
    expect(thumbs).toHaveLength(3);
    expect(thumbs.every((t) => t.dataset.w === '128')).toBe(true);
    expect(document.querySelector('img[src^="ezimg"]')).toBeNull();
    expect(thumbs[0]?.querySelector('.nsport')).toHaveTextContent('NCAAF');
    expect(thumbs[1]?.dataset.look).not.toBe(thumbs[0]?.dataset.look);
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
          height={240}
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
          height={240}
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
