import { describe, expect, it } from 'vitest';
import { breakdown, game } from '../test/fixtures';
import type { TileScore } from '../types';
import { directorScoreFor, scoreFactors } from './directorScore';

const row = (gameId: string, score: number, over = {}): TileScore => ({
  tile: 0,
  gameId,
  matchup: 'CWT–IWS',
  score,
  reason: 'close_late',
  reasonText: 'Close & late',
  content: 'live_gameplay',
  anticipation: false,
  garbage: false,
  excluded: false,
  breakState: 'live',
  breakdown: breakdown(score, over),
});

describe('director score for the game sheet', () => {
  it('reads the score and only the factors that moved it', () => {
    const v = directorScoreFor([row('g', 87.4, { situation: 72, sportWeight: 1.15, userTeam: 4, swing: 0.02 })], game('g'), false);
    expect(v).toEqual({
      kind: 'score',
      score: 87,
      reason: 'Close & late',
      factors: [
        { label: 'Situation', value: '72' },
        { label: 'Sport weight', value: '×1.15' },
        { label: 'Your team', value: '+4' },
      ],
    });
    expect(scoreFactors(breakdown(30, { content: 0.6, imminent: 2.5 }))).toEqual([
      { label: 'Situation', value: '30' },
      { label: 'Picture', value: '×0.60' },
      { label: 'Score may be next', value: '+2.5' },
    ]);
  });

  it('hides it while spoiler-free is on or the stream is behind, and says when there is none', () => {
    const rows = [row('g', 60)];
    expect(directorScoreFor(rows, game('g'), true)).toMatchObject({ kind: 'hidden', note: expect.stringMatching(/spoiler-free/) });
    expect(directorScoreFor(rows, game('g', { scorePending: true }), false)).toMatchObject({ kind: 'hidden' });
    expect(directorScoreFor(rows, game('other'), false)).toMatchObject({ kind: 'none', note: expect.stringMatching(/Not on the multiview/) });
  });
});
