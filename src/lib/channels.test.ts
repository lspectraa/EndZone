import { describe, expect, it } from 'vitest';
import { game } from '../test/fixtures';
import type { LinearChannel } from '../types';
import { channelStatus, familyOf, gamesOnChannel, nowNext } from './channels';

const ch = (name: string, description = ''): LinearChannel => ({
  id: name,
  type: 'linear',
  name,
  description,
  manifestUrl: 'https://example.invalid/a.m3u8',
});

describe('channel schedule', () => {
  const live = game('live', { broadcasts: ['Harbor Network'], breakState: 'live' });
  const broken = game('break', { broadcasts: ['Harbor Network'], breakState: 'break' });
  const laterEarly = game('early', { status: 'scheduled', startsAt: 200, broadcasts: ['Harbor Network'] });
  const laterLate = game('late', { status: 'scheduled', startsAt: 900, broadcasts: ['Harbor Network'] });
  const other = game('other', { broadcasts: ['Harbor2'] });

  it('matches a channel to the games it carries', () => {
    const names = gamesOnChannel(ch('Harbor'), [live, other]).map((g) => g.id);
    expect(names).toEqual(['live']);
    expect(gamesOnChannel(ch('Harbor 2'), [other]).map((g) => g.id)).toEqual([]);
    expect(gamesOnChannel(ch('Harbor Network'), [live]).map((g) => g.id)).toEqual(['live']);
  });

  it('now prefers a game not in a break', () => {
    expect(nowNext(ch('Harbor Network'), [broken, live]).now?.id).toBe('live');
  });

  it('next is the earliest later game', () => {
    expect(nowNext(ch('Harbor Network'), [laterLate, laterEarly]).next?.id).toBe('early');
  });

  it('unknown when no game names the channel', () => {
    expect(channelStatus(ch('Pine Network'), [live])).toBe('unknown');
    expect(channelStatus(ch('Harbor Network'), [laterEarly])).toBe('later');
    expect(channelStatus(ch('Harbor Network'), [live])).toBe('live');
    expect(
      channelStatus(ch('Harbor Network'), [
        game('done', { status: 'final', broadcasts: ['Harbor Network'] }),
      ]),
    ).toBe('none');
  });

  it('uses the description, else strips a trailing number', () => {
    expect(familyOf(ch('Harbor 2', 'League & regional'))).toBe('League & regional');
    expect(familyOf(ch('Harbor 2'))).toBe('Harbor');
    expect(familyOf(ch('Cedar Plus'))).toBe('Cedar Plus');
  });
});
