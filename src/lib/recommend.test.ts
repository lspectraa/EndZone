import { baseballGame, game } from '../test/fixtures';
import { breakNotice, recommendGames } from './recommend';

const team = (abbr: string, name: string, rank: number | null = null) => ({
  id: abbr.toLowerCase(),
  abbr,
  name,
  color: '#123456',
  rank,
});

describe('recommendGames', () => {
  it('leads with a tied game and skips a blowout', () => {
    const tied = game('tied', {
      status: 'in_progress',
      awayScore: 14,
      homeScore: 14,
      away: team('CWT', 'Coldwater Tech', 8),
      home: team('IWS', 'Ironwood State', 12),
    });
    const blowout = game('blow', {
      status: 'in_progress',
      awayScore: 42,
      homeScore: 7,
      away: team('GBU', 'Granite Bluff'),
      home: team('MVU', 'Marrow Valley'),
      redZone: false,
      homeWp: 0.96,
    });
    const picks = recommendGames([blowout, tied]);
    expect(picks.map((p) => p.game.id)).toEqual(['tied']);
    expect(picks[0]?.reason).toMatch(/Tied/);
    expect(picks[0]?.reason).toMatch(/No\. 8/);
  });

  it('puts a ranked one-score game ahead of an unranked one-score game', () => {
    const ranked = game('ranked', {
      status: 'in_progress',
      awayScore: 21,
      homeScore: 17,
      period: 4,
      away: team('ERU', 'Ember Ridge', 2),
      home: team('LKS', 'Lakeshire'),
      redZone: false,
      homeWp: null,
    });
    const plain = game('plain', {
      status: 'in_progress',
      awayScore: 10,
      homeScore: 7,
      period: 2,
      away: team('SAM', 'Saltmarsh'),
      home: team('HPU', 'Harbor Point'),
      redZone: false,
      homeWp: null,
    });
    const picks = recommendGames([plain, ranked]);
    expect(picks[0]?.game.id).toBe('ranked');
    expect(picks[0]?.reason).toMatch(/One score/);
    expect(picks[0]?.reason).toMatch(/No\. 2/);
  });

  it('leaves halftime, intermission and games already on a tile off the list', () => {
    const live = game('live', { status: 'in_progress', awayScore: 7, homeScore: 7 });
    const half = game('half', { status: 'halftime', awayScore: 7, homeScore: 7 });
    const gap = game('gap', { status: 'intermission', awayScore: 1, homeScore: 1, sport: 'hockey' });
    const picks = recommendGames([live, half, gap], new Set(['live']));
    expect(picks).toEqual([]);
  });

  it('puts a close game ahead of a ranked team that is not close', () => {
    const close = game('close', {
      status: 'in_progress',
      awayScore: 14,
      homeScore: 14,
      away: team('SAM', 'Saltmarsh'),
      home: team('HPU', 'Harbor Point'),
      redZone: false,
      homeWp: null,
    });
    const ranked = game('ranked', {
      status: 'in_progress',
      awayScore: 35,
      homeScore: 7,
      period: 2,
      away: team('ERU', 'Ember Ridge', 1),
      home: team('LKS', 'Lakeshire', 4),
      redZone: true,
      homeWp: 0.08,
    });
    const picks = recommendGames([ranked, close]);
    expect(picks.map((p) => p.game.id)).toEqual(['close']);
  });

  it('leaves a commercial and an unconfirmed return off the list', () => {
    const ad = game('ad', { status: 'in_progress', awayScore: 7, homeScore: 7, breakState: 'break' });
    const back = game('back', {
      status: 'in_progress',
      awayScore: 7,
      homeScore: 7,
      returnConfirmed: false,
    });
    const live = game('live', { status: 'in_progress', awayScore: 10, homeScore: 7 });
    const picks = recommendGames([ad, back, live]);
    expect(picks.map((p) => p.game.id)).toEqual(['live']);
  });

  it('treats a one-goal soccer game and a two-basket college game as close, late in the 2nd half', () => {
    const picks = recommendGames([
      game('pitch', {
        sport: 'soccer',
        status: 'in_progress',
        period: 2,
        awayScore: 1,
        homeScore: 0,
        homeWp: null,
        redZone: false,
      }),
      game('hoops', {
        sport: 'college_basketball',
        status: 'in_progress',
        period: 2,
        awayScore: 60,
        homeScore: 64,
        homeWp: null,
        redZone: false,
      }),
      game('rout', {
        sport: 'soccer',
        status: 'in_progress',
        period: 2,
        awayScore: 4,
        homeScore: 0,
        homeWp: null,
        redZone: false,
      }),
    ]);
    expect(picks.map((p) => p.game.id).sort()).toEqual(['hoops', 'pitch']);
    expect(picks.find((p) => p.game.id === 'pitch')?.reason).toMatch(/One score/);
  });

  it('treats a one-run baseball game as close', () => {
    const picks = recommendGames([
      baseballGame('b', { awayScore: 3, homeScore: 2, period: 8, homeWp: 0.48, redZone: false }),
    ]);
    expect(picks).toHaveLength(1);
    expect(picks[0]?.reason).toMatch(/One score/);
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
    expect(breakNotice([half, gap])).toBe('2 games are in a break. They will open muted until play resumes.');
    expect(breakNotice([game('live')])).toBeNull();
  });
});
