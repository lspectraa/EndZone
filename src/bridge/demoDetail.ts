import type { GameDetail, GameTimeline, GameView, LineRow, Matchup, Sport, StatRow, Team } from '../types';

/**
 * A made-up game page for the browser preview (ez-023), so every section has something to draw in
 * every sport. All of it is fictional: placeholder names, an "Example Sportsbook", and numbers
 * worked out from the team ids. Only the preview uses it. The app reads the feed.
 */

const DAY = 24 * 60 * 60 * 1000;

/** The same small number for the same words, every time. */
function pick(words: string, below: number): number {
  let n = 7;
  for (const c of words) n = (n * 31 + c.charCodeAt(0)) % 9973;
  return n % below;
}

interface Kind {
  labels: readonly string[];
  /** How one score is worth, to spread a total over the periods. */
  unit: number;
  /** key, label, a base value, its spread, a suffix, lower is better. */
  stats: readonly (readonly [string, string, number, number, string, boolean])[];
  season: readonly (readonly [string, string, number, number, string, boolean])[];
  leaders: readonly (readonly [string, string, string])[];
  outdoors: boolean;
  /** The US leagues' feed has an injury report; college and soccer have none. */
  injuries: boolean;
}

const FOOTBALL: Kind = {
  labels: ['1', '2', '3', '4'],
  unit: 7,
  stats: [
    ['totalYards', 'Total yards', 280, 140, '', false],
    ['passYards', 'Passing yards', 170, 110, '', false],
    ['rushYards', 'Rushing yards', 90, 70, '', false],
    ['turnovers', 'Turnovers', 0, 3, '', true],
  ],
  season: [
    ['ppg', 'Points per game', 22, 14, '.4', false],
    ['papg', 'Points allowed per game', 16, 12, '.8', true],
    ['ypg', 'Yards per game', 340, 110, '.2', false],
    ['to', 'Turnovers', 8, 12, '', true],
  ],
  leaders: [
    ['Passing', 'QB', '2,184 YDS, 19 TD'],
    ['Rushing', 'RB', '911 YDS, 8 TD'],
    ['Receiving', 'WR', '702 YDS, 6 TD'],
  ],
  outdoors: true,
  injuries: false,
};

const HOOPS: Kind = {
  labels: ['1', '2', '3', '4'],
  unit: 0,
  stats: [
    ['fg', 'Field goal %', 40, 14, '.5%', false],
    ['3p', '3-point %', 30, 14, '.2%', false],
    ['reb', 'Rebounds', 28, 16, '', false],
    ['ast', 'Assists', 16, 12, '', false],
    ['to', 'Turnovers', 6, 9, '', true],
  ],
  season: [
    ['ppg', 'Points per game', 102, 16, '.6', false],
    ['fg', 'Field goal %', 43, 7, '.1%', false],
    ['reb', 'Rebounds per game', 39, 8, '.3', false],
    ['ast', 'Assists per game', 22, 8, '.9', false],
  ],
  leaders: [
    ['Points per game', 'G', '26.4'],
    ['Rebounds per game', 'C', '11.2'],
    ['Assists per game', 'G', '7.8'],
  ],
  outdoors: false,
  injuries: true,
};

/** A fight card has no numbers page. Its bouts are on the game itself. */
type PageSport = Exclude<Sport, 'mma'>;

const KINDS: Readonly<Record<PageSport, Kind>> = {
  college_football: FOOTBALL,
  pro_football: { ...FOOTBALL, injuries: true },
  basketball: HOOPS,
  college_basketball: { ...HOOPS, labels: ['1', '2'], injuries: false },
  hockey: {
    labels: ['1', '2', '3'],
    unit: 1,
    stats: [
      ['sog', 'Shots', 22, 16, '', false],
      ['hits', 'Hits', 14, 12, '', false],
      ['fo', 'Faceoff %', 44, 12, '.0%', false],
    ],
    season: [
      ['gpg', 'Goals per game', 2, 2, '.9', false],
      ['gapg', 'Goals against per game', 2, 2, '.5', true],
      ['pp', 'Power play %', 17, 9, '.4%', false],
    ],
    leaders: [
      ['Goals', 'C', '18'],
      ['Assists', 'D', '27'],
    ],
    outdoors: false,
    injuries: true,
  },
  soccer: {
    labels: ['1st', '2nd'],
    unit: 1,
    stats: [
      ['shots', 'Shots', 7, 9, '', false],
      ['sot', 'Shots on target', 2, 5, '', false],
      ['corners', 'Corners', 2, 7, '', false],
      ['fouls', 'Fouls', 6, 8, '', true],
    ],
    season: [
      ['goals', 'Goals', 18, 16, '', false],
      ['against', 'Goals against', 12, 14, '', true],
    ],
    leaders: [
      ['Goals', 'F', '9'],
      ['Assists', 'M', '6'],
    ],
    outdoors: false,
    injuries: false,
  },
  baseball: {
    labels: ['1', '2', '3', '4', '5', '6', '7', '8', '9'],
    unit: 1,
    stats: [
      ['hits', 'Hits', 4, 8, '', false],
      ['hr', 'Home runs', 0, 3, '', false],
      ['lob', 'Left on base', 4, 6, '', true],
      ['ks', 'Strikeouts', 5, 7, '', true],
    ],
    season: [],
    leaders: [],
    outdoors: false,
    injuries: true,
  },
};

const PLAYERS = ['Alex Arm', 'Sam Spiral', 'Pat Placeholder', 'Drew Demo', 'Casey Caption', 'Robin Example'];

const OPPONENTS = ['OAK', 'PNH', 'RDG', 'LKV', 'SDT', 'MRW', 'FLT', 'CPR'];

function player(team: Team, n: number): string {
  return PLAYERS[(pick(team.id, PLAYERS.length) + n) % PLAYERS.length] ?? 'Alex Arm';
}

function rows(kind: Kind['stats'], g: GameView, what: string): StatRow[] {
  return kind.map(([key, label, base, spread, tail, lowerIsBetter]) => {
    const cell = (t: Team) => `${base + pick(`${t.id}${key}${what}`, spread)}${tail}`;
    const [away, home] = [cell(g.away), cell(g.home)];
    return {
      key,
      label,
      away,
      home,
      awayV: parseFloat(away),
      homeV: parseFloat(home),
      lowerIsBetter,
    };
  });
}

/** A total spread over the periods played, so the line score adds up to the score. */
function spread(total: number, periods: number, unit: number): number[] {
  const out = Array.from({ length: periods }, () => 0);
  let left = total;
  for (let i = 0; i < periods; i += 1) {
    const rest = periods - i;
    const part = unit > 0 ? Math.min(unit, left) : Math.floor(left / rest);
    out[i] = part;
    left -= part;
  }
  if (periods > 0) out[0] = (out[0] ?? 0) + left;
  return out;
}

function timeline(g: GameView, kind: Kind, away: number[], home: number[]): GameTimeline {
  const sport = g.sport ?? 'college_football';
  if (sport === 'basketball' || sport === 'college_basketball') {
    const run = {
      teamId: g.home.id,
      pointsFor: 11,
      pointsAgainst: 2,
      startPeriod: '2',
      startClock: '7:40',
      endPeriod: '2',
      endClock: '4:12',
      away: 0,
      home: 0,
    };
    return { kind: 'runs', runs: [run], leadChanges: 6, ties: 4 };
  }
  const score = [0, 0];
  const events = kind.labels.flatMap((period, i) =>
    [away[i] ?? 0, home[i] ?? 0].flatMap((points, side) => {
      const team = side === 0 ? g.away : g.home;
      const name = player(team, i);
      // More than a touchdown in one period is more than one play.
      const plays = kind.unit === 7 && points > 7 ? [7, points - 7] : points > 0 ? [points] : [];
      return plays.map((worth, n) => {
        score[side] = (score[side] ?? 0) + worth;
        const clock =
          sport === 'soccer'
            ? `${i * 45 + 12 + side * 9}'`
            : `${8 - side * 4 - n * 2}:0${(i * 3 + side) % 10}`;
        return {
          period,
          clock,
          teamId: team.id,
          name,
          abbr: team.abbr,
          points: worth,
          away: score[0] ?? 0,
          home: score[1] ?? 0,
        };
      });
    }),
  );
  if (sport === 'hockey' || sport === 'soccer')
    return {
      kind: 'goals',
      goals: events.map((e) => ({ ...e, text: `${e.name} (${e.abbr})`, strength: '' })),
    };
  return {
    kind: 'scoringPlays',
    plays: events.map((e) => ({
      ...e,
      clock: sport === 'baseball' ? '' : e.clock,
      kind: 'demo',
      text:
        sport === 'baseball'
          ? `${e.name} singles, ${e.points} in (${e.abbr})`
          : `${e.name} ${e.points >= 6 ? '12-yd run' : '38-yd field goal'} (${e.abbr})`,
    })),
  };
}

function matchup(g: GameView, kind: Kind, now: number): Matchup {
  const sport = g.sport ?? 'college_football';
  const draws = sport === 'soccer';
  const teams = [g.away, g.home] as const;
  const losses = (t: Team) => 1 + pick(t.id, 5);
  const record = (t: Team, at: string) => {
    const lost = losses(t);
    return {
      overall: draws ? `${12 - lost}-3-${lost}` : `${12 - lost}-${lost}`,
      split: draws ? `${39 - lost * 3} pts` : `${6 - (lost % 3)}-${lost % 3} ${at}`,
    };
  };
  const form = (t: Team) => {
    // Never more losses than the record has.
    let left = losses(t);
    return [1, 2, 3, 4, 5].map((n) => {
      const roll = pick(`${n}${t.name}${n * n}`, 7);
      const result = draws && roll === 4 ? 'D' : roll >= 4 && left > 0 ? 'L' : 'W';
      if (result === 'L') left -= 1;
      const small = kind.unit === 1;
      const low = small ? pick(`${t.id}lo${n}`, 3) : kind.unit === 0 ? 94 + roll : 10 + roll;
      const high = low + (small ? 1 + (roll % 2) : 3 + roll);
      return {
        result,
        score: result === 'D' ? `${low}-${low}` : `${high}-${low}`,
        opponent: `${n % 2 ? 'vs' : '@'} ${OPPONENTS[(n + pick(t.name, OPPONENTS.length)) % OPPONENTS.length]}`,
        at: now - n * (kind.unit === 7 ? 7 : 3) * DAY,
      };
    });
  };
  const [a, h] = teams;
  const favoured = pick(h.id, 2) === 0 ? -1 : 1;
  return {
    records: [record(a, 'away'), record(h, 'home')],
    form: [form(a), form(h)],
    seasonStats: rows(kind.season, g, 'season'),
    seasonLeaders: kind.leaders.map(([label, pos, line], i) => ({
      key: label,
      label,
      away: { name: player(a, i), pos, line },
      home: { name: player(h, i), pos, line },
    })),
    injuries: kind.injuries
      ? [
          [
            { name: player(a, 3), pos: null, status: 'Questionable', part: 'Ankle' },
            { name: player(a, 4), pos: null, status: 'Out', part: 'Knee' },
          ],
          [{ name: player(h, 3), pos: null, status: 'Out', part: 'Shoulder' }],
        ]
      : null,
    line: {
      source: 'Example Sportsbook',
      spread: draws || kind.unit === 1 ? null : favoured * (2.5 + pick(a.id, 6)),
      total: kind.unit === 7 ? 47.5 : kind.unit === 0 ? 218.5 : draws ? 2.5 : 6.5,
      awayPrice: favoured > 0 ? -150 : 130,
      homePrice: favoured > 0 ? 130 : -150,
      drawPrice: draws ? 240 : null,
    },
    weather: kind.outdoors ? { sky: 'Partly cloudy', tempF: 54, gustMph: 12, precipPct: 10 } : null,
    series:
      kind.injuries && sport !== 'pro_football' ? { label: 'Season series', text: 'Series tied 1-1' } : null,
    note: null,
  };
}

/** The preview's page for a game: the matchup always, its numbers once it has started. */
export function fictionalDetail(g: GameView, now: number): GameDetail {
  const sport = g.sport ?? 'college_football';
  const kind = KINDS[sport as PageSport];
  const started = g.status !== 'scheduled' && g.status !== 'postponed';
  const final = g.status === 'final';
  const played = !started
    ? 0
    : final
      ? kind.labels.length
      : Math.min(Math.max(1, g.period), kind.labels.length);
  const away = spread(g.awayScore, played, kind.unit);
  const home = spread(g.homeScore, played, kind.unit);
  const line = (t: Team, by: number[], total: number): LineRow => ({
    teamId: t.id,
    abbr: t.abbr,
    periods: started ? kind.labels.map((_, i) => (i < played ? String(by[i] ?? 0) : '')) : [],
    total: started ? String(total) : '',
  });
  return {
    gameId: g.id,
    sport,
    fetchedAt: now,
    final,
    periodLabels: started ? [...kind.labels] : [],
    linescore: [line(g.away, away, g.awayScore), line(g.home, home, g.homeScore)],
    teamStats: started ? rows(kind.stats, g, 'game') : [],
    leaders: started
      ? kind.leaders.map(([label, pos], i) => ({
          key: label,
          label,
          away: { name: player(g.away, i), pos, line: `${8 + pick(`${g.away.id}${label}`, 20)}` },
          home: { name: player(g.home, i), pos, line: `${8 + pick(`${g.home.id}${label}`, 20)}` },
        }))
      : [],
    timeline: started ? timeline(g, kind, away, home) : { kind: 'none' },
    venue: { name: `${g.home.name} Stadium`, place: 'Demo City', attendance: null },
    matchup: matchup(g, kind, now),
  };
}
