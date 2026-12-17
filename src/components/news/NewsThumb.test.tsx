import { act, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { publishNewsArt } from '../../lib/newsArtStore';
import { NewsThumb } from './NewsThumb';

const LOGO = `ezlogo://localhost/${'cd34'.repeat(8)}`;

function thumb() {
  return document.querySelector<HTMLElement>('.nthumb');
}

describe('NewsThumb', () => {
  it('shows the sport tag, the category word with its tick and the glyph chip', () => {
    render(
      <NewsThumb
        story={{ id: 's1', headline: 'Cardinals exec suspended for violating policy', sport: 'pro_football' }}
        width={232}
      />,
    );
    const t = thumb();
    expect(t?.dataset.cat).toBe('discipline');
    expect(t?.querySelector('.nsport')).toHaveTextContent('NFL');
    const word = t?.querySelector<HTMLElement>('.nword');
    expect(word).toHaveTextContent('DISCIPLINE');
    expect(word?.querySelector('.ntick')).not.toBeNull();
    expect(word?.style.fontSize).toBe('35px');
    const glyph = t?.querySelector<HTMLElement>('.nglyph i');
    expect(glyph?.style.getPropertyValue('--glyph')).toContain('url(');
    expect(t?.style.getPropertyValue('--cc')).toBe('#f04d42');
    expect(t?.classList.contains('lgL')).toBe(true);
  });

  it('shows the league mark on the sport tier, and its short name until the logo is cached', () => {
    act(() =>
      publishNewsArt({
        games: [],
        leagueMarks: [
          { sport: 'baseball', label: 'MLB', name: 'Major League Baseball', logo: null, logoDark: null },
        ],
      }),
    );
    const { rerender } = render(
      <NewsThumb story={{ id: 's2', headline: 'Lockout talk: day 15', sport: 'baseball' }} width={232} />,
    );
    expect(thumb()?.dataset.tier).toBe('sport');
    expect(thumb()?.querySelector('[data-mark="monogram"]')).toHaveTextContent('MLB');
    act(() =>
      publishNewsArt({
        games: [],
        leagueMarks: [
          { sport: 'baseball', label: 'MLB', name: 'Major League Baseball', logo: LOGO, logoDark: LOGO },
        ],
      }),
    );
    rerender(
      <NewsThumb story={{ id: 's2', headline: 'Lockout talk: day 15', sport: 'baseball' }} width={232} />,
    );
    expect(thumb()?.querySelector('[data-mark="league"] img')).toHaveAttribute('src', LOGO);
    expect(thumb()?.querySelector('.nword')).toHaveTextContent('LEAGUE');
  });

  it('draws the generic soccer ball for a soccer story with no team', () => {
    render(
      <NewsThumb
        story={{ id: 's3', headline: 'Bottom of the table at Christmas', sport: 'soccer' }}
        width={140}
      />,
    );
    const t = thumb();
    expect(t?.dataset.tier).toBe('sport');
    expect(t?.querySelector('[data-team="SOCCER-generic"]')).not.toBeNull();
    expect(t?.querySelector('.nsport')).toHaveTextContent('SOCCER');
    expect(t?.classList.contains('is-small')).toBe(true);
  });

  it('caps the logos at two below 140 px', () => {
    act(() =>
      publishNewsArt({
        games: [
          {
            ...gameOf('g1', 'a', 'b'),
          },
          {
            ...gameOf('g2', 'c', 'd'),
          },
        ],
      }),
    );
    const story = {
      id: 's4',
      headline: 'Injury report: three stars out',
      sport: 'pro_football' as const,
      teamsConfident: ['a', 'b', 'c'],
    };
    const { rerender } = render(<NewsThumb story={story} width={232} />);
    expect(thumb()?.querySelectorAll('.nmk')).toHaveLength(3);
    rerender(<NewsThumb story={story} width={128} />);
    expect(thumb()?.querySelectorAll('.nmk')).toHaveLength(2);
    expect(thumb()?.dataset.teamsIn).toBe('3');
  });
});

function gameOf(id: string, away: string, home: string) {
  const side = (t: string) => ({
    id: t,
    abbr: t.toUpperCase(),
    name: t,
    color: '#335577',
    rank: null,
    logo: LOGO,
  });
  return {
    id,
    sport: 'pro_football' as const,
    away: side(away),
    home: side(home),
    awayScore: 0,
    homeScore: 0,
    status: 'scheduled' as const,
    period: 0,
    clockSecs: 0,
    clockLabel: '',
    situationLabel: '',
    possession: null,
    homeWp: null,
    redZone: false,
    breakState: 'live' as const,
  };
}
