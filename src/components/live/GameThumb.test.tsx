import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SLATE } from '../../lib/thumb/colors';
import { paintThumb, type ThumbRequest } from '../../lib/thumb/paint';
import { GameThumb } from './GameThumb';

const LOGO = `ezlogo://localhost/${'ab'.repeat(16)}`;

function paint(over: Partial<ThumbRequest> = {}) {
  return paintThumb({
    sport: 'football',
    id: 'g1',
    state: 'live',
    width: 320,
    height: 180,
    look: 0,
    home: { id: 'h', abbr: 'IWS', color: '#8c1515' },
    ...over,
    away: { id: 'a', abbr: 'CWT', color: '#003366', ...over.away },
  });
}

describe('GameThumb', () => {
  it('draws the art for a look and a monogram when there is no logo', () => {
    const { container } = render(<GameThumb paint={paint()} />);
    expect(container.querySelector('svg.tsvg')).toBeTruthy();
    expect(container.querySelector('[data-look="0"]')).toBeTruthy();
    expect(container.querySelector('[data-team="CWT"]')).toHaveAttribute('data-mark', 'monogram');
  });

  it('uses a cached logo and falls back to the monogram when the image fails', () => {
    const { container } = render(
      <GameThumb
        paint={paint({
          away: { id: 'a', abbr: 'CWT', color: '#003366', logo: LOGO },
        })}
      />,
    );
    const img = container.querySelector('[data-team="CWT"] img');
    expect(img).toHaveAttribute('src', LOGO);
    fireEvent.error(img!);
    expect(container.querySelector('[data-team="CWT"]')).toHaveAttribute('data-mark', 'monogram');
  });

  it('paints the neutral slate when the colour is missing, even if a placeholder was stored', () => {
    const { container } = render(
      <GameThumb
        paint={paint({
          away: { id: 'a', abbr: 'NMH', color: '#ff00ff', colorMissing: true },
        })}
      />,
    );
    expect(container.querySelector('polygon')).toHaveAttribute('fill', SLATE);
    expect(container.querySelector('[data-team="NMH"]')).toHaveClass('is-dashed');
  });

  it('reuses the frame for a news item', () => {
    const { container } = render(
      <GameThumb
        paint={paintThumb({
          kind: 'news',
          sport: 'football',
          id: 'story-1',
          state: 'live',
          width: 320,
          height: 180,
          league: 'CFB',
        })}
      />,
    );
    expect(container.querySelector('[data-motif]')?.getAttribute('data-motif')).toMatch(/^news-motif-/);
    expect(container.querySelectorAll('[data-mark="monogram"]')).toHaveLength(1);
  });
});
