import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { GameDetail, NewsCard } from '../../types';
import { GameNumbers } from './GameNumbers';

function card(id: string, gameId: string | null, headline: string): NewsCard {
  return {
    id,
    source: 'ESPN',
    builtin: true,
    headline,
    at: 1,
    image: null,
    sport: 'college_football',
    teams: [],
    gameId,
    yourTeam: false,
    onTile: null,
    alsoIn: 0,
  };
}

function detail(partial: Partial<GameDetail> & Pick<GameDetail, 'sport' | 'timeline' | 'teamStats'>): GameDetail {
  return {
    gameId: 'g',
    fetchedAt: 1,
    final: true,
    periodLabels: ['1', '2'],
    linescore: [
      { teamId: 'a', abbr: 'AWY', periods: ['7', '7'], total: '14' },
      { teamId: 'h', abbr: 'HME', periods: ['3', '10'], total: '13' },
    ],
    leaders: [],
    venue: null,
    ...partial,
  };
}

describe('GameNumbers', () => {
  it('hidden when null (CFBD)', () => {
    const { container } = render(<GameNumbers detail={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('football/basketball/hockey columns', () => {
    const { rerender } = render(
      <GameNumbers
        detail={detail({
          sport: 'college_football',
          teamStats: [
            {
              key: 'totalYards',
              label: 'Total yards',
              away: '345',
              home: '523',
              awayV: 345,
              homeV: 523,
              lowerIsBetter: false,
            },
          ],
          leaders: [
            {
              key: 'passing',
              label: 'Passing',
              away: { name: 'Thomas Castellanos', pos: 'QB', line: '280' },
              home: { name: 'Devon Dampier', pos: 'QB', line: '310' },
            },
          ],
          timeline: {
            kind: 'scoringPlays',
            plays: [
              {
                period: '1',
                clock: '8:02',
                teamId: 'a',
                kind: 'TD',
                text: 'Castellanos pass',
                away: 7,
                home: 0,
              },
            ],
          },
        })}
      />,
    );
    expect(screen.getByText('Total yards')).toBeInTheDocument();
    expect(screen.getByText('Passing')).toBeInTheDocument();
    expect(screen.getByText('Castellanos pass')).toBeInTheDocument();

    rerender(
      <GameNumbers
        detail={detail({
          sport: 'basketball',
          teamStats: [
            {
              key: 'fieldGoalPct',
              label: 'FG%',
              away: '54%',
              home: '46%',
              awayV: 54,
              homeV: 46,
              lowerIsBetter: false,
            },
          ],
          timeline: {
            kind: 'runs',
            leadChanges: 4,
            ties: 1,
            runs: [
              {
                teamId: 'a',
                pointsFor: 12,
                pointsAgainst: 2,
                startPeriod: '2',
                startClock: '6:00',
                endPeriod: '2',
                endClock: '2:10',
                away: 40,
                home: 30,
              },
            ],
          },
        })}
      />,
    );
    expect(screen.getByText('FG%')).toBeInTheDocument();
    expect(screen.getByText('12–2')).toBeInTheDocument();
    expect(screen.getByText(/Lead changes 4/)).toBeInTheDocument();

    rerender(
      <GameNumbers
        detail={detail({
          sport: 'hockey',
          periodLabels: ['1', '2', '3', 'OT'],
          linescore: [
            { teamId: 'a', abbr: 'COL', periods: ['1', '0', '1', '0'], total: '2' },
            { teamId: 'h', abbr: 'NYR', periods: ['0', '1', '0', '1'], total: '2' },
          ],
          teamStats: [
            {
              key: 'shotsTotal',
              label: 'Shots',
              away: '28',
              home: '35',
              awayV: 28,
              homeV: 35,
              lowerIsBetter: false,
            },
            {
              key: 'powerPlay',
              label: 'Power play',
              away: '1/2',
              home: '0/3',
              awayV: null,
              homeV: null,
              lowerIsBetter: false,
            },
          ],
          timeline: {
            kind: 'goals',
            goals: [
              {
                period: 'OT',
                clock: '1:12',
                teamId: 'h',
                text: 'Korpisalo beaten',
                strength: 'PP',
                away: 2,
                home: 3,
              },
            ],
          },
        })}
      />,
    );
    expect(screen.getByText('Shots')).toBeInTheDocument();
    expect(screen.getByText('Power play')).toBeInTheDocument();
    expect(screen.getByText('PP')).toBeInTheDocument();
  });

  it('venue line and headlines for this game', () => {
    render(
      <GameNumbers
        detail={detail({
          sport: 'college_football',
          gameId: '401869533',
          teamStats: [],
          timeline: { kind: 'none' },
          venue: { name: 'AT&T Stadium', place: 'Arlington, TX', attendance: 63416 },
        })}
        headlines={[
          card('other', 'nope', 'A different game'),
          card('this', '401869533', 'Castellanos finds the end zone'),
        ]}
      />,
    );
    expect(
      screen.getByText('AT&T Stadium · Arlington, TX · 63,416 · from the game summary'),
    ).toBeInTheDocument();
    expect(screen.getByText('Castellanos finds the end zone')).toBeInTheDocument();
    expect(screen.queryByText('A different game')).not.toBeInTheDocument();
  });
});
