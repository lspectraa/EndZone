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

describe('the director in the game sheet', () => {
  it('gives its place in the order, the reason and what moves it, with no score', () => {
    const v = directorScoreFor(
      [
        { ...row('a', 99), tile: 1 },
        row('g', 87.4, { situation: 72, sportWeight: 1.15, userTeam: 4, swing: 0.02 }),
      ],
      game('g'),
    );
    expect(v).toEqual({
      kind: 'reason',
      place: 2,
      of: 2,
      reason: expect.stringMatching(/^Close & late/),
      raises: ['Sport weight', 'Your team'],
      lowers: [],
    });
    expect(JSON.stringify(v)).not.toMatch(/87|72/);
    expect(scoreFactors(breakdown(30, { content: 0.6, imminent: 2.5 }))).toEqual({
      raises: ['Score may be next'],
      lowers: ['Highlight or replay'],
    });
  });

  it('hides it while the stream is behind, and says when there is none', () => {
    const rows = [row('g', 60)];
    expect(directorScoreFor(rows, game('g', { scorePending: true }))).toMatchObject({ kind: 'hidden' });
    expect(directorScoreFor(rows, game('other'))).toMatchObject({
      kind: 'none',
      note: expect.stringMatching(/Not on the multiview/),
    });
  });
});
