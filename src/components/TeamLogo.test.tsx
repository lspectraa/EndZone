import { fireEvent, render } from '@testing-library/react';
import { monogram, monogramInk, safeLogoSrc, slabColor } from '../lib/teamLogo';
import type * as TeamLogoModule from '../lib/teamLogo';
import { TeamLogo } from './TeamLogo';

vi.mock('../lib/teamLogo', async (orig) => {
  const real = await orig<typeof TeamLogoModule>();
  return { ...real, monogram: vi.fn(real.monogram) };
});

const team = { abbr: 'CWT', color: '#36b3a8' };
const CACHED = `ezlogo://localhost/${'0123456789abcdef'.repeat(2)}`;

describe('TeamLogo', () => {
  it('is drawn again for a new colour, name or logo, and not for a new score (ez-039)', () => {
    const { container, rerender } = render(<TeamLogo team={team} size={20} />);
    /** Drawing it asks for its letters. */
    const drawn = (t: typeof team & { logo?: string }) => {
      vi.mocked(monogram).mockClear();
      rerender(<TeamLogo team={t} size={20} />);
      return vi.mocked(monogram).mock.calls.length;
    };
    expect(drawn({ ...team })).toBe(0);
    expect(drawn({ ...team, abbr: 'IWS' })).toBe(1);
    expect(container.querySelector('b')).toHaveTextContent('IWS');
    expect(drawn({ ...team, abbr: 'IWS', color: '#112233' })).toBe(1);
    expect((container.querySelector('.lg') as HTMLElement).style.getPropertyValue('--c')).toBe('#112233');
    expect(drawn({ ...team, logo: CACHED })).toBe(1);
    expect(container.querySelector('.lg')).toHaveAttribute('data-mark', 'logo');
  });

  it('draws a team-colour monogram with the large-mark class when there is no logo', () => {
    const { container } = render(<TeamLogo team={team} size={104} sticker />);
    const mark = container.querySelector('.lg') as HTMLElement;
    expect(mark).toHaveAttribute('aria-hidden', 'true');
    expect(mark).toHaveAttribute('data-mark', 'monogram');
    expect(mark).toHaveClass('sticker');
    expect(mark).not.toHaveClass('has');
    expect(mark.querySelector('b')).toHaveTextContent('CWT');
    expect(mark.querySelector('img')).toBeNull();
    expect(mark.style.getPropertyValue('--s')).toBe('104px');
    expect(mark.style.getPropertyValue('--c')).toBe('#36b3a8');
    expect(mark.className).not.toMatch(/tone-/);
  });

  it('adds tone-dark only to a shown logo with a dark tone', () => {
    const shown = render(<TeamLogo team={{ ...team, logo: CACHED }} size={104} sticker tone="dark" />);
    const mark = shown.container.querySelector('.lg') as HTMLElement;
    expect(mark).toHaveClass('sticker', 'has', 'tone-dark');
    const mono = render(<TeamLogo team={team} size={104} sticker tone="dark" />);
    expect(mono.container.querySelector('.lg')).not.toHaveClass('tone-dark');
    expect((mono.container.querySelector('.lg') as HTMLElement).className).not.toMatch(/tone-/);
  });

  it("shows the team's logo by default and the monogram only when it fails to load", () => {
    const { container } = render(<TeamLogo team={{ ...team, logo: CACHED }} />);
    const mark = container.querySelector('.lg') as HTMLElement;
    const img = mark.querySelector('img') as HTMLImageElement;
    expect(img).toHaveAttribute('src', CACHED);
    expect(img).toHaveAttribute('alt', '');
    expect(mark).toHaveClass('has');
    expect(mark).toHaveAttribute('data-mark', 'logo');
    fireEvent.error(img);
    expect(mark.querySelector('img')).toBeNull();
    expect(mark).not.toHaveClass('has');
    expect(mark).toHaveAttribute('data-mark', 'monogram');
  });

  it('only loads local cache URLs and inline images, never a remote host', () => {
    expect(safeLogoSrc(CACHED)).toBe(CACHED);
    expect(safeLogoSrc(`http://ezlogo.localhost/${'a'.repeat(32)}`)).not.toBeNull();
    expect(safeLogoSrc('data:image/png;base64,iVBORw0KGgo=')).not.toBeNull();
    expect(safeLogoSrc('https://cdn.example.org/a.png')).toBeNull();
    expect(safeLogoSrc('http://cdn.example.org/a.png')).toBeNull();
    expect(safeLogoSrc('ezlogo://localhost/../../etc/passwd')).toBeNull();
    expect(safeLogoSrc('javascript:alert(1)')).toBeNull();
    expect(safeLogoSrc('data:text/html;base64,PHA+')).toBeNull();
    expect(safeLogoSrc(null)).toBeNull();
    const { container } = render(<TeamLogo team={{ ...team, logo: 'https://cdn.example.org/a.png' }} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.lg')).toHaveAttribute('data-mark', 'monogram');
  });

  it('lets an explicit src override the team logo', () => {
    const { container } = render(<TeamLogo team={{ ...team, logo: CACHED }} src={null} />);
    expect(container.querySelector('img')).toBeNull();
  });

  it('builds the monogram from letters and digits only', () => {
    expect(monogram('SAM')).toBe('SAM');
    expect(monogram('A&M')).toBe('AM');
    expect(monogram('qhu')).toBe('QHU');
    expect(monogram('LAKES')).toBe('LAK');
    expect(monogram('IRON')).toBe('IRON');
    expect(monogram('&')).toBe('?');
  });

  it('picks dark monogram ink on light team colours so the letters keep their contrast', () => {
    expect(monogramInk('#d6c13c')).toBe('dark');
    expect(monogramInk('#fff')).toBe('dark');
    expect(monogramInk('#123456')).toBe('light');
    expect(monogramInk('#5aa0e0')).toBe('dark');
    expect(monogramInk('var(--team-colour)')).toBe('light'); // not a hex colour: the default
    const light = render(<TeamLogo team={{ abbr: 'PLC', color: '#d6c13c' }} />);
    expect(
      (light.container.querySelector('.lg') as HTMLElement).style.getPropertyValue('--monogram-ink'),
    ).toBe('var(--on-paper)');
    const dark = render(<TeamLogo team={{ abbr: 'GBU', color: '#123456' }} />);
    expect(
      (dark.container.querySelector('.lg') as HTMLElement).style.getPropertyValue('--monogram-ink'),
    ).toBe('');
  });

  it('keeps white text readable on a slab, and changes only the colours that are too light (ez-083)', () => {
    for (const dark of ['#123456', '#b3261e', '#000', 'var(--team-colour)'])
      expect(slabColor(dark)).toBe(dark);
    const light = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => {
        const v = parseInt(hex.slice(i, i + 2), 16) / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    for (const pale of ['#ffc62f', '#5aa0e0', '#fff', '#9aa4b0', '#ff7a1a']) {
      const contrast = 1.05 / (light(slabColor(pale)) + 0.05);
      expect(contrast).toBeGreaterThanOrEqual(4.5);
      // No darker than that takes.
      expect(contrast).toBeLessThan(4.9);
    }
  });
});
