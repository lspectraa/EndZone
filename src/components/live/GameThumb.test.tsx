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

/** Square side of a team mark: the paint frame's width share, capped by the banner height. */
function markExtent(box: number, height: number, logo: boolean, y = 40): string {
  const r = Math.min(height * 0.21, box * 0.12);
  const size = logo ? r * 2.25 : r * 2;
  const span = Math.round((size / box) * 100 * 1000) / 1000;
  const cap = 2 * Math.min(y, 100 - y) - 8;
  return `min(${span}cqw, ${cap}cqh)`;
}

describe('GameThumb', () => {
  it('grows a team mark evenly when the banner is wider than its paint frame', () => {
    const width = 749;
    const height = 214;
    const { container } = render(
      <GameThumb
        paint={paint({
          width,
          height,
          away: { id: 'a', abbr: 'VAN', color: '#003366', logo: LOGO },
        })}
      />,
    );
    const logo = container.querySelector('[data-team="VAN"]') as HTMLElement;
    const mono = container.querySelector('[data-team="IWS"]') as HTMLElement;
    // One length for both axes. A wider window then grows the disc evenly
    // instead of stretching it; the height term only keeps it on the banner.
    expect(logo.style.width).toBe(markExtent(width, height, true));
    expect(logo.style.height).toBe(logo.style.width);
    // The width share is a percentage of the banner. Missing the ×100
    // collapses the disc to a fraction of a pixel.
    expect(Number(logo.style.width.match(/min\(([\d.]+)cqw/)?.[1])).toBeGreaterThan(5);
    expect(mono.style.width).toBe(markExtent(width, height, false));
    expect(mono.style.height).toBe(mono.style.width);
    // The rink and the colour fields still stretch to the box.
    expect(container.querySelector('svg.tsvg')).toHaveAttribute('preserveAspectRatio', 'none');
  });

  it('stands the marks at the sides, and smaller, on the phone’s half-width card (ez-033)', () => {
    const at = (corners?: boolean) => {
      const { container, unmount } = render(
        <GameThumb paint={paint({ width: 164, height: 96 })} corners={corners} />,
      );
      const marks = ['CWT', 'IWS'].map((abbr) => {
        const { left, top, width } = (container.querySelector(`[data-team="${abbr}"]`) as HTMLElement).style;
        return { left: parseFloat(left), top, width: Number(width.match(/min\(([\d.]+)cqw/)?.[1]) };
      });
      unmount();
      return marks;
    };
    const [away, home] = at(true);
    const [mid] = at();
    // Mirrored about the middle, level, and out of the way of the scores and the clock.
    expect(away!.left + home!.left).toBe(100);
    expect(away!.left).toBeLessThan(mid!.left);
    expect(away!.top).toBe(home!.top);
    expect(away!.width).toBeLessThan(mid!.width);
  });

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
