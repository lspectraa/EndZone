import { describe, expect, it } from 'vitest';
import { failureOf, playerCommand, readPlayerMessage } from './clipPlayer';

const read = (m: unknown) => readPlayerMessage(JSON.stringify(m));

describe('messages from the YouTube player', () => {
  it('reads its state, from either message that carries one', () => {
    for (const playerState of [1, 3])
      expect(read({ event: 'infoDelivery', info: { playerState } })).toEqual({
        kind: 'state',
        playing: true,
      });
    for (const playerState of [-1, 0, 2, 5])
      expect(read({ event: 'infoDelivery', info: { playerState } })).toEqual({
        kind: 'state',
        playing: false,
      });
    expect(read({ event: 'onStateChange', info: 1 })).toEqual({ kind: 'state', playing: true });
    expect(read({ event: 'onReady' })).toEqual({ kind: 'ready' });
    expect(read({ event: 'infoDelivery', info: { currentTime: 3 } })).toEqual({ kind: 'alive' });
    expect(read({ event: 'initialDelivery', info: null })).toEqual({ kind: 'alive' });
  });

  it('turns its error codes into reasons', () => {
    expect([2, 5, 100, 101, 150, 153, Number.NaN].map(failureOf)).toEqual([
      'error',
      'error',
      'gone',
      'not_allowed',
      'not_allowed',
      'refused',
      'error',
    ]);
    expect(read({ event: 'onError', info: 150 })).toEqual({ kind: 'error', failure: 'not_allowed' });
    expect(read({ event: 'onError', info: '100' })).toEqual({ kind: 'error', failure: 'gone' });
    expect(read({ event: 'onError' })).toEqual({ kind: 'error', failure: 'error' });
  });

  it('ignores anything else', () => {
    for (const data of [null, undefined, 7, { event: 'onReady' }, '', 'not json', 'null', '[]', '{"info":1}'])
      expect(readPlayerMessage(data), JSON.stringify(data)).toBeNull();
  });

  it('sends commands in the shape the player reads', () => {
    expect(JSON.parse(playerCommand('setVolume', [40]))).toMatchObject({
      event: 'command',
      func: 'setVolume',
      args: [40],
    });
  });
});
