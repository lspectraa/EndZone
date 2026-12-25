import { describe, expect, it } from 'vitest';
import { game, tile } from '../test/fixtures';
import type { LinearChannel, TileView } from '../types';
import {
  channelAddedText,
  channelKey,
  channelLight,
  channelStatus,
  channelTile,
  familyOf,
  gamesOnChannel,
  nowNext,
} from './channels';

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

describe('a channel and its multiview tile (ez-030)', () => {
  /** A tile whose saved source is called `detail`. */
  const on = (index: number, detail: string, id?: string): TileView => ({
    ...tile(index, 'g'),
    gameId: null,
    source: {
      id,
      label: `Add-on channel · ${detail}`,
      typeLabel: 'Add-on channel',
      detail,
      kind: { kind: 'demo' },
    },
  });

  it('finds the tile by the name its stream was saved under, letters and digits only', () => {
    const tiles = [on(0, 'Ridge Network'), on(3, 'HARBOR-Network')];
    expect(channelTile(ch('Harbor Network'), tiles)).toBe(3);
    // Tile 1 has index 0: found, not "none".
    expect(channelTile(ch('Ridge Network'), tiles)).toBe(0);
    expect(channelTile(ch('Harbor'), tiles)).toBeNull();
    expect(channelTile(ch('Harbor Network'), [])).toBeNull();
  });

  it('never matches a name without letters or digits to a source without one', () => {
    expect(channelTile(ch('—'), [on(0, '')])).toBeNull();
    expect(channelTile(ch('Harbor Network'), [{ ...on(0, ''), source: null }])).toBeNull();
  });

  it('a listing saved under its game’s title is found by the source its card opened', () => {
    const tiles = [on(1, 'Coldwater Tech at Ironwood State', 's7'), on(2, 'Harbor Network', 's8')];
    expect(channelTile(ch('Harbor Network'), tiles, 's7')).toBe(1);
    // That source is gone: back to the name.
    expect(channelTile(ch('Harbor Network'), tiles, 's9')).toBe(2);
  });

  it('two add-ons with one channel id are two keys', () => {
    const a = ch('Harbor');
    expect(channelKey(a)).toBe('ch:https://example.invalid/a.m3u8:Harbor');
    expect(channelKey({ ...a, manifestUrl: 'https://example.invalid/b' })).not.toBe(channelKey(a));
  });

  it('the added message counts tiles from 1', () => {
    expect(channelAddedText(ch('Harbor Network'), 0)).toBe('Harbor Network added · tile 1');
  });
});

describe('channelLight (ez-030)', () => {
  it('gives a name the same light every time, whatever its case or outer spaces', () => {
    expect(channelLight('Harbor Network')).toEqual(channelLight('  HARBOR network '));
    // Pinned: a new hash would recolour every channel people know.
    expect(channelLight('Harbor Network')).toEqual({ hue: 81, sat: 56 });
  });

  it('stays inside its ranges and tells names apart', () => {
    const names = Array.from({ length: 200 }, (_, i) => `Channel ${i}`);
    const lights = [...names, '', 'Ⅎ 台'].map(channelLight);
    for (const { hue, sat } of lights) {
      expect(hue).toBeGreaterThanOrEqual(0);
      expect(hue).toBeLessThan(360);
      expect(sat).toBeGreaterThanOrEqual(42);
      expect(sat).toBeLessThanOrEqual(62);
    }
    expect(new Set(lights.map((l) => l.hue)).size).toBeGreaterThan(100);
  });
});
