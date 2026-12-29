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
  it('puts each score under its logo and the clock between them', () => {
    const { container } = hero();
    const row = container.querySelector('.bb-score');
    expect(row?.querySelector('.score.a')).toHaveTextContent('17');
    expect(row?.querySelector('.score.h')).toHaveTextContent('20');
    expect(row?.querySelector('.bb-dash')).toBeNull();
    expect(row?.querySelector('.bb-clock')).toHaveTextContent('Q4 2:11');
    expect(container.querySelector('.bb-art .bb-score')).toBe(row);
    expect(container.querySelector('.bb-id .bb-score')).toBeNull();
  });

  it('puts the stadium under the game name', () => {
    const g = game('g1');
    const { container } = render(
      <Hero
        pick={{ game: g, tile: null, program: false }}
        pending={false}
        place="Ironwood Field · Ironwood, NA"
        onPlay={vi.fn()}
        onWatch={vi.fn()}
      />,
    );
    expect(container.querySelector('.bb-id .bb-venue')).toHaveTextContent('Ironwood Field · Ironwood, NA');
    expect(container.querySelector('.bb-situ')).toBeNull();
    expect(container.querySelector('.bb-clock')).toHaveTextContent('Q4 2:11');
  });

  it('shows school ranks on the matchup and keeps the sport and reason chips off the banner', () => {
    const g = game('g1');
    const { container } = render(
      <Hero
        pick={{ game: g, tile: null, program: false }}
        pending={false}
        onPlay={vi.fn()}
        onWatch={vi.fn()}
        onToggleSelect={vi.fn()}
      />,
    );
    expect(container.querySelector('.bb-match sup')).toHaveTextContent('9');
    expect(container.querySelector('.bb-match')).toHaveTextContent('9CWTatIWS');
    expect(container.querySelector('.spk')).toBeNull();
    expect(container.querySelector('.hd')).toBeNull();
    expect(container.querySelector('.bb-situ')).toBeNull();
    expect(container).not.toHaveTextContent('NCAA Football');
    expect(container).not.toHaveTextContent('Red zone');
    expect(container.querySelector('.bb-copy .act')).toBeTruthy();
    expect(container.querySelector('.bb-art .act')).toBeNull();
    expect(container.querySelector('.bb-copy .act')).not.toHaveTextContent('Numbers');
    expect(container.querySelector('.bb-copy .act')).toHaveTextContent('Watch');
    expect(container.querySelector('.hero-tab')).toBeNull();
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

describe('the billboard of a championship or a starred team (ez-053)', () => {
  const show = (over: Parameters<typeof game>[1], favorites: string[] = []) =>
    render(
      <Hero
        pick={{ game: game('g1', over), tile: null, program: false }}
        pending={false}
        favorites={favorites.map((id) => ({ id, sport: 'college_football', name: id, abbr: id }))}
        onPlay={vi.fn()}
        onWatch={vi.fn()}
      />,
    ).container;

  it('has neither on a regular game', () => {
    const c = show({});
    expect(c.querySelector('.gt-champ, .gt-fav, .is-fav, [data-foil]')).toBeNull();
  });

  it('has the gold tag on the art, and a 32-wide ribbon in the middle', () => {
    const c = show({ champLabel: 'NATIONAL TITLE' });
    expect(c.querySelector('.bb-art > .gt-champ')).toHaveTextContent('NATIONAL TITLE');
    const [left, right, low] = c
      .querySelector('[data-foil="ribbon"]')!
      .getAttribute('points')!
      .split(' ')
      .map(parseFloat) as [number, number, number];
    expect(right - left).toBeCloseTo(32);
    // Its middle, halfway down: 0.5 of the 749 box (ez-067).
    expect((left + low) / 2 / 749).toBeCloseTo(0.5, 2);
  });

  it('has the pill in the kicker, the rim, and the ring on the team’s mark', () => {
    const c = show({ champLabel: 'NATIONAL TITLE' }, ['iws']);
    expect(c.querySelector('.bb-where > .gt-fav')).toHaveTextContent('Your team');
    expect(screen.getByRole('article')).toHaveClass('is-fav');
    expect(c.querySelector('.mk.is-fav')).toHaveAttribute('data-team', 'IWS');
  });
});
