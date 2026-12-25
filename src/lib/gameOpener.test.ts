import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockBridge } from '../test/fixtures';
import { gameOpener } from './gameOpener';

describe('gameOpener', () => {
  afterEach(() => vi.useRealTimers());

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

  it('refuses a game that may not be opened yet, and looks nothing up (ez-035)', async () => {
    const bridge = mockBridge();
    vi.mocked(bridge.watchGame).mockResolvedValue(1);
    let why: string | null = 'It starts at 7';
    const opener = gameOpener(bridge, (id) => (id === 'g' ? why : null));
    await expect(opener.open('g')).rejects.toThrow('It starts at 7');
    expect(bridge.watchGame).not.toHaveBeenCalled();
    expect(opener.busy('g')).toBe(false);
    await expect(opener.open('other')).resolves.toMatchObject({ tile: 1 });
    why = null;
    await expect(opener.open('g')).resolves.toMatchObject({ tile: 1 });
  });

  it('knows the games that landed until a snapshot shows them, or a few seconds pass', async () => {
    vi.useFakeTimers();
    const bridge = mockBridge();
    vi.mocked(bridge.watchGame).mockResolvedValueOnce(2).mockResolvedValueOnce(3);
    const opener = gameOpener(bridge);
    const g = opener.open('g');
    expect(opener.searching()).toBe(true);
    await g;
    await opener.open('h');
    expect(opener.searching()).toBe(false);
    expect([...opener.landed(() => false)]).toEqual([
      ['g', 2],
      ['h', 3],
    ]);
    expect([...opener.landed((id) => id === 'g')]).toEqual([['h', 3]]);
    // Closed again: it is not on its way any more.
    expect([...opener.landed(() => false)]).toEqual([['h', 3]]);
    vi.advanceTimersByTime(10_001);
    expect(opener.landed(() => false).size).toBe(0);
  });
});
