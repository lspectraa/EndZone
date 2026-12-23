import { describe, expect, it, vi } from 'vitest';
import { mockBridge } from '../test/fixtures';
import { gameOpener } from './gameOpener';

describe('gameOpener', () => {
  it('finds a stream, then maps the game to its tile', async () => {
    const bridge = mockBridge();
    vi.mocked(bridge.watchGame).mockResolvedValue(3);
    await expect(gameOpener(bridge).open('g')).resolves.toEqual({
      tile: 3,
      mapped: { ok: true, message: null },
    });
    expect(bridge.command).toHaveBeenCalledWith({ type: 'map_tile', tile: 3, game_id: 'g' });
  });

  it('two callers for one game share a search; another game gets its own', async () => {
    const bridge = mockBridge();
    const done: ((tile: number) => void)[] = [];
    vi.mocked(bridge.watchGame).mockImplementation(() => new Promise((r) => done.push(r)));
    const opener = gameOpener(bridge);
    const a = opener.open('g');
    const b = opener.open('g');
    const other = opener.open('h');
    expect(opener.busy('g')).toBe(true);
    expect(bridge.watchGame).toHaveBeenCalledTimes(2);
    done.forEach((r, i) => r(i));
    expect((await a).tile).toBe(0);
    expect((await b).tile).toBe(0);
    expect((await other).tile).toBe(1);
    expect(opener.busy('g')).toBe(false);
  });

  it('a failed search is over, so the next caller searches again', async () => {
    const bridge = mockBridge();
    vi.mocked(bridge.watchGame).mockRejectedValueOnce(new Error('No stream')).mockResolvedValueOnce(1);
    const opener = gameOpener(bridge);
    await expect(opener.open('g')).rejects.toThrow('No stream');
    expect(opener.busy('g')).toBe(false);
    await expect(opener.open('g')).resolves.toMatchObject({ tile: 1 });
  });
});
