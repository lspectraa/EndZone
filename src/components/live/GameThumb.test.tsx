import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SLATE } from '../../lib/thumb/colors';
import { paintThumb, type ThumbRequest } from '../../lib/thumb/paint';
import { CARD_MARKS, PHONE_MARKS, type MarkPlace } from '../../lib/thumb/sizes';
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
    // The rink and the colour fields keep their shape, and the box crops them (ez-067).
    expect(container.querySelector('svg.tsvg')).toHaveAttribute('preserveAspectRatio', 'xMidYMid slice');
  });

  it.each([
    ['a card', CARD_MARKS],
    ['the phone’s card', PHONE_MARKS],
  ])('stands the marks of %s in their own places, one size and level (ez-067)', (_, marks) => {
    const at = (place?: MarkPlace) => {
      const { container, unmount } = render(<GameThumb paint={paint({ look: 1 })} marks={place} />);
      const styles = ['CWT', 'IWS'].map((abbr) => {
        const { left, top, width, height } = container.querySelector<HTMLElement>(
          `[data-team="${abbr}"]`,
        )!.style;
        return { left, top, width, height };
      });
      unmount();
      return styles;
    };
    const [away, home] = at(marks);
    const fit = 'fit' in marks;
    const size = fit ? `var(--mk-box, ${marks.size}px)` : `${marks.size}px`;
    const left = (i: 0 | 1) => (fit ? `var(--mk-x${i}, ${marks.x[i]}%)` : `${marks.x[i]}%`);
    expect(away).toEqual({ left: left(0), top: `${marks.y}%`, width: size, height: size });
    expect(home).toEqual({ ...away, left: left(1) });
    // Mirrored about the middle, so a score can stand beside each (desktop) or under it (phone).
    expect(marks.x[0] + marks.x[1]).toBe(100);
    // With no place given, each is in the middle of its half and grows with the art.
    expect(at()[0]!.width).toContain('cqw');
  });

  describe('for a championship and a starred team (ez-053)', () => {
    /** What is drawn, from the back to the front. */
    const layers = (over: Partial<ThumbRequest>) => {
      const { container } = render(<GameThumb paint={paint(over)} />);
      const all = '[data-bloom], [data-motif], [data-foil], [data-watermark], [data-seam]';
      const order = [...container.querySelectorAll<SVGElement>(all)].map((e) => {
        const { bloom, motif, foil, watermark, seam } = e.dataset;
        return bloom ? `bloom ${bloom}` : motif ? 'motif' : watermark ? 'trophy' : (foil ?? `seam ${seam}`);
      });
      const rings = [...container.querySelectorAll('.mk.is-fav')].map((e) => e.getAttribute('data-team'));
      return { order, rings, container };
    };

    it('leaves a regular game its two stripes and no gold', () => {
      expect(layers({})).toMatchObject({ order: ['motif', 'seam away', 'seam home'], rings: [] });
    });

    it('puts rays, the trophy and the foil ribbon over the motif, in place of the stripes', () => {
      const { order, container } = layers({ champLabel: 'NATIONAL TITLE' });
      expect(order).toEqual(['motif', 'rays', 'trophy', 'ribbon', 'hairline', 'hairline']);
      expect(container.querySelector('[data-watermark]')).toHaveAttribute(
        'data-watermark',
        'champ-watermark-football',
      );
      const ribbon = container.querySelector('[data-foil="ribbon"]')!;
      const [left, right] = ribbon.getAttribute('points')!.split(' ').map(parseFloat) as [number, number];
      expect(right - left).toBeCloseTo(24);
      expect(ribbon).toHaveAttribute('opacity', '0.92');
      const stops = container.querySelectorAll(`${ribbon.getAttribute('fill')!.slice(4, -1)} stop`);
      expect([...stops].map((s) => s.getAttribute('stop-color'))).toEqual([
        '#fff0bc',
        '#d89e3c',
        '#ffe599',
        '#9e6d20',
      ]);
    });

    it.each([
      ['away', ['bloom away'], ['CWT']],
      ['home', ['bloom home'], ['IWS']],
      ['both', ['bloom away', 'bloom home'], ['CWT', 'IWS']],
    ] as const)('lights the starred side (%s) behind the motif and rings its mark', (fav, blooms, marks) => {
      const { order, rings, container } = layers({ fav });
      expect(order).toEqual([...blooms, 'motif', 'seam away', 'seam home']);
      expect(rings).toEqual([...marks]);
      for (const bloom of container.querySelectorAll('[data-bloom]'))
        expect(container.querySelector(bloom.getAttribute('fill')!.slice(4, -1))).not.toBeNull();
    });

    it('stacks both, with no blur in the art', () => {
      const { order, container } = layers({ fav: 'away', champLabel: 'FINALS' });
      expect(order).toEqual(['bloom away', 'motif', 'rays', 'trophy', 'ribbon', 'hairline', 'hairline']);
      expect(container.querySelector('filter, feGaussianBlur, [filter]')).toBeNull();
    });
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
