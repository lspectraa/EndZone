import { fireEvent, render } from '@testing-library/react';
import { monogram, monogramInk, safeLogoSrc } from '../lib/teamLogo';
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
});
