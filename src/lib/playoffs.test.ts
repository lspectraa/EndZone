import { describe, expect, it } from 'vitest';
import { playoffSnapshot } from '../test/playoff';
import { playoffs, SERIES_GAME } from '../test/playoffs';
import type { PlayoffView, Sport } from '../types';
import { roundLines } from './bracket';
import {
  bracketParts,
  firstPlayoffs,
  partOnNow,
  playoffNotes,
  playoffsOf,
  playoffTitle,
  PLAYOFF_LEAGUES,
  seedsLine,
} from './playoffs';

// Fictional placeholder data only. The core drew it from recorded seeds and games.
const college = () => playoffs('college_basketball').bracket!;

describe('the leagues of the Brackets button (ez-091)', () => {
  it('are the ones with playoffs, in Home’s order', () => {
    expect(PLAYOFF_LEAGUES.map((l) => l.label)).toEqual([
      'NFL',
      'NBA',
      'MLB',
      'NHL',
      'NCAA Football',
      "NCAA Men's BB",
    ]);
  });

  it('opens the league that is filtered to, one whose bracket is on the boards, or the first', () => {
    const { brackets } = playoffSnapshot();
    expect(firstPlayoffs('hockey', brackets)).toBe('hockey');
    expect(firstPlayoffs('all', brackets)).toBe('college_football');
    expect(firstPlayoffs('all', [])).toBe('pro_football');
  });

  it('opens a league with playoffs while the filter is on one without', () => {
    expect(firstPlayoffs('soccer', [])).toBe('pro_football');
    expect(firstPlayoffs('mma', [])).toBe('pro_football');
  });
});

describe('a league’s playoffs', () => {
  it('are on their way until the core has them', () => {
    const open = playoffsOf({}, 'hockey');
    expect(open.view?.state).toBe('loading');
    expect(open.bracket).toBeUndefined();
    expect(playoffTitle(open)).toBe('NHL bracket');
  });

  it('are the ones the core drew', () => {
    const open = playoffsOf({ brackets: [], playoffs: [playoffs('hockey'), playoffs('baseball')] }, 'hockey');
    expect(open.view?.projected).toBe('standings');
    expect(playoffTitle(open)).toBe('Stanley Cup Playoffs');
  });

  it('are the bracket on the boards while there is one, with nothing projected on it', () => {
    const { brackets } = playoffSnapshot();
    const open = playoffsOf({ brackets, playoffs: [playoffs('college_football')] }, 'college_football');
    expect(open.bracket).toBe(brackets[0]);
    expect(open.view).toBeUndefined();
  });
});

describe('what it says over a bracket', () => {
  it.each<[Sport, RegExp]>([
    ['pro_football', /^From the standings of \w{3} \d+, \d+:\d\d [AP]M$/],
    ['college_football', /^From the playoff committee's ranking of /],
    ['college_basketball', /^From the projected tournament field of /],
  ])('a projection of %s has where its seeds are from, and when', (sport, words) => {
    expect(seedsLine(playoffs(sport))).toMatch(words);
  });

  it('a projection from the AP poll says so', () => {
    expect(seedsLine({ ...playoffs('college_football'), projected: 'poll' })).toMatch(
      /^From the AP poll of /,
    );
  });

  it('a real bracket has no such line', () => {
    expect(seedsLine(playoffs('basketball'))).toBeNull();
    expect(playoffNotes(playoffs('basketball'), [SERIES_GAME])).toEqual([]);
  });

  it('a projection is not the real bracket', () => {
    expect(playoffNotes(playoffs('hockey'), [])).toEqual([
      'Not the real bracket yet. This is who would play if the regular season ended now.',
    ]);
  });

  it('the NFL draws its pairs again', () => {
    expect(playoffNotes(playoffs('pro_football'), [])[1]).toMatch(/^The pairs are drawn again/);
  });

  it('a season that is over, and one that could not all be read', () => {
    const over = playoffs('baseball');
    expect(playoffNotes(over, [])).toEqual([
      'This season is over. The next bracket shows here once its games start.',
    ]);
    expect(playoffNotes({ ...over, partial: true }, [])).toHaveLength(2);
  });

  it('a game that is on but not on the boards has the score of when it was read', () => {
    expect(playoffNotes(playoffs('basketball'), [])).toEqual([
      expect.stringMatching(/^Scores as of \w{3} \d+, \d+:\d\d [AP]M\. Open the bracket again/),
    ]);
  });
});

describe('a bracket in parts', () => {
  it('is one tree while it fits', () => {
    for (const sport of ['pro_football', 'basketball', 'baseball', 'hockey', 'college_football'] as const) {
      const { bracket } = playoffs(sport);
      expect(bracketParts(bracket!).map((p) => p.bracket)).toEqual([bracket]);
    }
  });

  it('is four regions and the rounds after them for 76 teams', () => {
    const parts = bracketParts(college());
    expect(parts.map((p) => p.name)).toEqual(['Region 1', 'Region 2', 'Region 3', 'Region 4', 'Final Four']);
    for (const { bracket } of parts.slice(0, 4)) {
      const sizes = bracket.rounds.map((r) => r.matchups.length);
      expect(sizes.slice(1)).toEqual([8, 4, 2, 1]);
      // The picker has the region's name.
      expect(bracket.rounds.flatMap((r) => r.matchups).every((m) => m.group === undefined)).toBe(true);
    }
    const last = parts[4]!.bracket;
    expect(last.rounds.map((r) => r.name)).toEqual(['Elite 8', 'Final Four', 'National Championship']);
    expect(last.rounds[0]!.matchups.map((m) => m.group)).toEqual([
      'Region 1',
      'Region 2',
      'Region 3',
      'Region 4',
    ]);
  });

  it('has every game in a region, and every line inside it', () => {
    const parts = bracketParts(college()).slice(0, 4);
    const ids = (rounds: PlayoffView['bracket']) =>
      (rounds?.rounds ?? []).flatMap((r) => r.matchups.map((m) => m.id));
    const all = college().rounds.slice(0, 5);
    expect(parts.flatMap((p) => ids(p.bracket)).sort()).toEqual(
      all.flatMap((r) => r.matchups.map((m) => m.id)).sort(),
    );
    for (const { bracket } of parts) {
      bracket.rounds.slice(0, -1).forEach((r, i) => {
        expect(roundLines(r, bracket.rounds[i + 1])).toHaveLength(r.matchups.length);
      });
    }
  });

  it('starts with the first region, the one with a game on, or the last rounds', () => {
    const b = college();
    const start = (bracket: typeof b) => partOnNow(bracketParts(bracket), bracket);
    expect(start(b)).toBe(0);
    const on = {
      ...b,
      rounds: b.rounds.map((r) => ({
        ...r,
        matchups: r.matchups.map((m, i) =>
          r.name === 'Sweet 16' && i === 4 ? { ...m, gameId: 'g', status: 'in_progress' as const } : m,
        ),
      })),
    };
    expect(start(on)).toBe(2);
    expect(start({ ...b, current: 5 })).toBe(4);
  });
});
