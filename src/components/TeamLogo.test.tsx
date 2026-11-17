import { fireEvent, render } from '@testing-library/react';
import { monogram, safeLogoSrc } from '../lib/teamLogo';
import { TeamLogo } from './TeamLogo';

const team = { abbr: 'CWT', color: '#36b3a8' };

describe('TeamLogo', () => {
  it('draws a team-colour monogram when no image is handed in', () => {
    const { container } = render(<TeamLogo team={team} size={104} sticker />);
    const mark = container.querySelector('.lg') as HTMLElement;
    expect(mark).toHaveAttribute('aria-hidden', 'true');
    expect(mark).toHaveAttribute('data-mark', 'monogram');
    expect(mark).toHaveClass('sticker');
    expect(mark.querySelector('b')).toHaveTextContent('CWT');
    expect(mark.querySelector('img')).toBeNull();
    expect(mark.style.getPropertyValue('--s')).toBe('104px');
    expect(mark.style.getPropertyValue('--c')).toBe('#36b3a8');
  });

  it('keeps the monogram behind an image and falls back when the image fails', () => {
    const { container } = render(<TeamLogo team={team} src="https://cdn.example.org/cwt.png" />);
    const mark = container.querySelector('.lg') as HTMLElement;
    const img = mark.querySelector('img') as HTMLImageElement;
    expect(img).toHaveAttribute('alt', '');
    expect(mark.querySelector('b')).toHaveTextContent('CWT');
    expect(mark).not.toHaveClass('has');
    fireEvent.load(img);
    expect(mark).toHaveClass('has');
    fireEvent.error(img);
    expect(mark.querySelector('img')).toBeNull();
    expect(mark).toHaveAttribute('data-mark', 'monogram');
  });

  it('ignores anything that is not a plain https address', () => {
    expect(safeLogoSrc('http://cdn.example.org/a.png')).toBeNull();
    expect(safeLogoSrc('javascript:alert(1)')).toBeNull();
    expect(safeLogoSrc('https://user:pw@cdn.example.org/a.png')).toBeNull();
    expect(safeLogoSrc('not a url')).toBeNull();
    expect(safeLogoSrc(null)).toBeNull();
    expect(safeLogoSrc('https://cdn.example.org/a.png')).toBe('https://cdn.example.org/a.png');
    const { container } = render(<TeamLogo team={team} src="http://cdn.example.org/a.png" />);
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
});
