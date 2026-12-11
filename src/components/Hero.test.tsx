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
  it('shows the team logo in its slot and a faded ghost copy behind its half', () => {
    const { container } = hero(LOGO);
    const art = screen.getByRole('article');
    expect(art.querySelector('.team.a .lg img')).toHaveAttribute('src', LOGO);
    expect(container.querySelector('.ghost.a img')).toHaveAttribute('src', LOGO);
    expect(container.querySelector('.ghost.a')).toHaveAttribute('aria-hidden', 'true');
    // The home team has no logo: monogram, and no ghost.
    expect(art.querySelector('.team.h .lg')).toHaveAttribute('data-mark', 'monogram');
    expect(container.querySelector('.ghost.h')).toBeNull();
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
    expect(screen.getByRole('article')).toHaveClass('sp-hockey');
    expect(container.querySelector('svg.mot')).toBeTruthy();
  });

  it('drops the ghost when the logo fails to load (the slot falls back to the monogram)', () => {
    const { container } = hero(LOGO);
    fireEvent.error(container.querySelector('.ghost.a img')!);
    fireEvent.error(container.querySelector('.team.a .lg img')!);
    expect(container.querySelector('.ghost.a')).toBeNull();
    expect(container.querySelector('.team.a .lg')).toHaveAttribute('data-mark', 'monogram');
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
