import { baseballGame, game, ufcCard } from '../test/fixtures';
import type { GameView } from '../types';
import { breakNotice, gameReason, inRankOrder, topGame } from './recommend';

const team = (abbr: string, name: string, rank: number | null = null) => ({
  id: abbr.toLowerCase(),
  abbr,
  name,
  color: '#123456',
  rank,
});

// With no places from the core (an older snapshot, the browser preview) the board decides.
describe('topGame without places', () => {
  const on = (id: string, awayScore: number, homeScore: number, over: Partial<GameView> = {}) =>
    game(id, {
      status: 'in_progress',
      awayScore,
      homeScore,
      away: team('SAM', 'Saltmarsh'),
      home: team('HPU', 'Harbor Point'),
      redZone: false,
      homeWp: null,
      ...over,
    });

  it('leads with a tied game over a blowout, and with none when all are blowouts', () => {
    const blowout = on('blow', 42, 7);
    expect(topGame([blowout, on('tied', 14, 14)])?.id).toBe('tied');
    expect(topGame([blowout])).toBeNull();
  });

  it('puts a ranked one-score game ahead of an unranked one-score game', () => {
    const ranked = on('ranked', 21, 17, { away: team('ERU', 'Ember Ridge', 2) });
    expect(topGame([on('plain', 10, 7), ranked])?.id).toBe('ranked');
  });

  it('puts a close game ahead of a ranked team that is not close', () => {
    const ranked = on('ranked', 35, 7, {
      away: team('ERU', 'Ember Ridge', 1),
      home: team('LKS', 'Lakeshire', 4),
      redZone: true,
    });
    expect(topGame([ranked, on('close', 14, 14)])?.id).toBe('close');
  });

  it('leaves out halftime, an intermission, a commercial and an unconfirmed return', () => {
    const off = [
      on('half', 7, 7, { status: 'halftime' }),
      on('gap', 1, 1, { status: 'intermission', sport: 'hockey' }),
      on('ad', 7, 7, { breakState: 'break' }),
      on('back', 7, 7, { returnConfirmed: false }),
    ];
    expect(topGame(off)).toBeNull();
    expect(topGame([...off, on('live', 10, 7)])?.id).toBe('live');
  });

  it('knows how close one score is in each sport', () => {
    const lead = (g: GameView) => topGame([g])?.id ?? null;
    expect(lead(on('pitch', 1, 0, { sport: 'soccer', period: 2 }))).toBe('pitch');
    expect(lead(on('rout', 4, 0, { sport: 'soccer', period: 2 }))).toBeNull();
    expect(lead(on('hoops', 60, 64, { sport: 'college_basketball', period: 2 }))).toBe('hoops');
    expect(lead(baseballGame('b', { awayScore: 3, homeScore: 2, period: 8, redZone: false }))).toBe('b');
  });

  it('never calls a fight card close: it leads when nothing else does', () => {
    // Its two scores are both 0, which would be a tie in any other sport.
    const card = ufcCard('title');
    expect(topGame([card, on('close', 14, 14)])?.id).toBe('close');
    expect(topGame([card, on('blow', 42, 7)])?.id).toBe('demo-ufc');
    expect(topGame([ufcCard('gap')])).toBeNull();
  });
});

describe('gameReason', () => {
  it('says how close it is and who is ranked', () => {
    const tied = { awayScore: 14, homeScore: 14, redZone: false };
    expect(gameReason(game('t', { ...tied, away: team('CWT', 'Coldwater Tech', 8) }))).toBe('Tied · No. 8');
    expect(gameReason(baseballGame('b', { awayScore: 3, homeScore: 2, redZone: false }))).toMatch(
      /One score/,
    );
    expect(gameReason(game('p', { sport: 'soccer', awayScore: 1, homeScore: 0, redZone: false }))).toMatch(
      /One score/,
    );
  });
});

// The core sends each game's place in its top-game order (ez-019). 1 leads.
describe('the core order', () => {
  const on = (id: string, topRank: number | null, awayScore = 14, homeScore = 14) =>
    game(id, { status: 'in_progress', topRank, awayScore, homeScore, redZone: false, homeWp: null });
  const ids = (games: readonly { id: string }[]) => games.map((g) => g.id);

  it('leads with the best-placed game, even a rout', () => {
    expect(topGame([on('tied', 2), on('rout', 1, 45, 3)])?.id).toBe('rout');
  });

  it('does not lead with a commercial, an unconfirmed return or a break', () => {
    const games = [
      { ...on('ad', 1), breakState: 'break' as const },
      { ...on('back', 2), returnConfirmed: false },
      { ...on('half', 3), status: 'halftime' as const },
      on('live', 4),
    ];
    expect(topGame(games)?.id).toBe('live');
    expect(topGame(games.slice(0, 3))).toBeNull();
  });

  it('leads with the top pick when no game has a place', () => {
    expect(topGame([on('close', null, 17, 14), on('tied', null)])?.id).toBe('tied');
    expect(topGame([on('rout', null, 45, 3)])).toBeNull();
  });

  it('does not offer a game its boards dropped, with or without another game on', () => {
    const stuck = { ...on('stuck', null), offBoard: true };
    expect(topGame([stuck])).toBeNull();
    expect(topGame([stuck, on('close', null, 17, 14)])?.id).toBe('close');
    expect(topGame([stuck, on('close', 1, 17, 14)])?.id).toBe('close');
  });

  it('sorts by place and leaves the rest as they came', () => {
    const board = [on('x', null), on('b', 2), on('y', null), on('a', 1)];
    expect(ids(inRankOrder(board))).toEqual(['a', 'b', 'x', 'y']);
    expect(ids(board)).toEqual(['x', 'b', 'y', 'a']);
  });
});

describe('breakNotice', () => {
  it('names a halftime and an intermission, and counts a mix', () => {
    const half = game('h', { status: 'halftime' });
    const gap = game('i', {
      status: 'intermission',
      sport: 'hockey',
      away: team('ERU', 'Ember Ridge'),
      home: team('LKS', 'Lakeshire'),
    });
    expect(breakNotice([half])).toBe(
      'Coldwater Tech at Ironwood State is at halftime. It will open muted until the second half.',
    );
    expect(breakNotice([gap])).toBe(
      'Ember Ridge at Lakeshire is in an intermission. It will open muted until play resumes.',
    );
    expect(breakNotice([ufcCard('gap')])).toBe(
      'UFC 900: Alder vs. Marchetti is between bouts. It will open muted until the next one starts.',
    );
    expect(breakNotice([half, gap])).toBe('2 games are in a break. They will open muted until play resumes.');
    expect(breakNotice([game('live')])).toBeNull();
  });
});
