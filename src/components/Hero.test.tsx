import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { game } from '../test/fixtures';
import { Hero } from './Hero';

const LOGO = `ezlogo://localhost/${'5eed'.repeat(8)}`;

function hero(awayLogo?: string) {
  const g = game('g1', {
    status: 'in_progress',
    away: { id: 'c', abbr: 'CWT', name: 'Coldwater Tech', color: '#2a6f9e', rank: null, logo: awayLogo },
    home: { id: 'i', abbr: 'IWS', name: 'Ironwood State', color: '#9e2a2a', rank: null },
  });
  return render(
    <Hero
      pick={{ game: g, tile: null, program: false }}
      pending={false}
      onPlay={vi.fn()}
      onWatch={vi.fn()}
    />,
  );
}

describe('Hero logos', () => {
  it('puts a dash between the two scores', () => {
    const { container } = hero();
    const row = container.querySelector('.bb-score');
    expect(row?.querySelector('.bb-dash')?.textContent).toBe('–');
    expect(row?.textContent?.replace(/\s+/g, '')).toBe('17–20');
  });

  it('shows the team logo on the billboard art and a monogram when there is none', () => {
    const { container } = hero(LOGO);
    const art = screen.getByRole('article');
    expect(art.querySelector('[data-team="CWT"] img')).toHaveAttribute('src', LOGO);
    expect(art.querySelector('[data-team="CWT"]')).toHaveAttribute('data-mark', 'logo');
    expect(art.querySelector('[data-team="IWS"]')).toHaveAttribute('data-mark', 'monogram');
    expect(container.querySelector('.ghost')).toBeNull();
    expect(screen.queryByText('From your sources')).toBeNull();
  });

  it('shows the stadium and city on the banner', () => {
    const g = game('g1', { status: 'in_progress' });
    render(
      <Hero
        pick={{ game: g, tile: null, program: false }}
        pending={false}
        onPlay={vi.fn()}
        onWatch={vi.fn()}
        venue="Toyota Center · Houston, TX"
      />,
    );
    expect(screen.getByText('Toyota Center · Houston, TX')).toBeInTheDocument();
  });

  it('themes the hero by sport', () => {
    const g = game('hk', { sport: 'hockey' });
    const { container } = render(
      <Hero
        pick={{ game: g, tile: null, program: false }}
        pending={false}
        onPlay={vi.fn()}
        onWatch={vi.fn()}
      />,
    );
    expect(screen.getByRole('article')).toHaveClass('sp-hockey', 'billboard');
    expect(container.querySelector('svg.tsvg')).toBeTruthy();
    expect(container.querySelector('svg.mot')).toBeNull();
  });

  it('drops the logo when it fails to load (the mark falls back to the monogram)', () => {
    const { container } = hero(LOGO);
    fireEvent.error(container.querySelector('[data-team="CWT"] img')!);
    expect(container.querySelector('[data-team="CWT"]')).toHaveAttribute('data-mark', 'monogram');
  });

  it('themes college basketball as a court and soccer as a pitch', () => {
    for (const [sport, cls] of [
      ['college_basketball', 'sp-hoops'],
      ['soccer', 'sp-soccer'],
    ] as const) {
      const g = game(`h-${sport}`, { sport });
      const { unmount } = render(
        <Hero
          pick={{ game: g, tile: null, program: false }}
          pending={false}
          onPlay={vi.fn()}
          onWatch={vi.fn()}
        />,
      );
      expect(screen.getByRole('article')).toHaveClass(cls);
      unmount();
    }
  });
});
