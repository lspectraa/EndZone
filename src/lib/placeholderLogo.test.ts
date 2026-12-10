import { safeLogoSrc } from './teamLogo';
import { placeholderLogo } from './placeholderLogo';

describe('placeholderLogo', () => {
  it('is a generated inline image the logo slot accepts, in the team colour', () => {
    const src = placeholderLogo({ id: 'cwt', color: '#36b3a8' });
    expect(src.startsWith('data:image/svg+xml;base64,')).toBe(true);
    expect(safeLogoSrc(src)).toBe(src);
    const svg = atob(src.split(',')[1] ?? '');
    expect(svg).toContain('fill="#36b3a8"');
    expect(svg).not.toMatch(/<script|onload|href/);
  });

  it('never injects a colour that is not a plain hex value', () => {
    const svg = atob(placeholderLogo({ id: 'x', color: '"/><script>' }).split(',')[1] ?? '');
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('#888888');
  });
});
