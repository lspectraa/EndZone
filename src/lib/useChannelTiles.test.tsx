import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mockBridge, tile } from '../test/fixtures';
import type { LinearChannel, SourcesState, TileView } from '../types';
import { useChannelTiles } from './useChannelTiles';

const ch: LinearChannel = {
  id: 'hn',
  type: 'tv',
  name: 'Harbor Network',
  description: '',
  manifestUrl: 'https://example.invalid/h',
};
/** A tile whose saved source has this id and name. */
const on = (index: number, id: string, detail: string): TileView => ({
  ...tile(index, 'g1'),
  source: { id, label: detail, typeLabel: 'Add-on channel', detail, kind: { kind: 'demo' } },
});
const sources = (...tiles: { index: number; sourceId: string }[]) =>
  ({ sources: [], tiles }) as unknown as SourcesState;

describe('useChannelTiles (ez-030)', () => {
  it('knows a channel already on the multiview by its name, without asking anything', () => {
    const bridge = mockBridge();
    const { result } = renderHook(() => useChannelTiles(bridge, [on(0, 's1', 'Harbor Network')]));
    expect(result.current.tileOf(ch)).toBe(0);
    expect(bridge.watchChannel).not.toHaveBeenCalled();
  });

  it('follows a listing saved under its game’s title by the source it opened', async () => {
    const bridge = mockBridge();
    vi.mocked(bridge.watchChannel).mockResolvedValue(2);
    vi.mocked(bridge.listSources).mockResolvedValue(sources({ index: 2, sourceId: 's9' }));
    const { result, rerender } = renderHook(({ tiles }) => useChannelTiles(bridge, tiles), {
      initialProps: { tiles: [] as TileView[] },
    });
    await act(async () => expect(await result.current.open(ch)).toBe(2));
    expect(bridge.watchChannel).toHaveBeenCalledExactlyOnceWith(ch.manifestUrl, 'hn', 'tv', 'Harbor Network');
    rerender({ tiles: [on(2, 's9', 'Coldwater Tech at Ironwood State')] });
    await waitFor(() => expect(result.current.tileOf(ch)).toBe(2));
    // The tile plays something else now.
    rerender({ tiles: [on(2, 's10', 'Pinecrest at Riverbend')] });
    expect(result.current.tileOf(ch)).toBeNull();
  });

  it('passes the shell’s refusal on, and a failed source list is not one', async () => {
    const bridge = mockBridge();
    vi.mocked(bridge.watchChannel).mockRejectedValueOnce(new Error('This game has not started yet'));
    const { result } = renderHook(() => useChannelTiles(bridge, []));
    await expect(result.current.open(ch)).rejects.toThrow('This game has not started yet');
    vi.mocked(bridge.watchChannel).mockResolvedValue(1);
    vi.mocked(bridge.listSources).mockRejectedValue(new Error('no'));
    await expect(result.current.open(ch)).resolves.toBe(1);
  });
});
