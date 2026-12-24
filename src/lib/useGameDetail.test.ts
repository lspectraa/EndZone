import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bridge } from '../bridge/types';
import { pregameDetail } from '../test/details';
import type { GameDetail } from '../types';
import { useGameDetail } from './useGameDetail';

const settle = () => act(async () => undefined);

describe('useGameDetail', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function setup(answer: (id: string) => Promise<GameDetail | null>) {
    const gameDetail = vi.fn(answer);
    const bridge = { gameDetail } as unknown as Bridge;
    const hook = renderHook(
      (p: { id: string | null; rev: number; paused: boolean }) =>
        useGameDetail(bridge, p.id, p.rev, p.paused)?.gameId ?? null,
      { initialProps: { id: 'a' as string | null, rev: 0, paused: false } },
    );
    return { gameDetail, hook };
  }

  it('asks at once, every minute, and when the shell has something new', async () => {
    const { gameDetail, hook } = setup(async (gameId) => pregameDetail({ gameId }));
    await settle();
    expect(hook.result.current).toBe('a');
    expect(gameDetail).toHaveBeenCalledTimes(1);
    await act(async () => void vi.advanceTimersByTime(60_000));
    expect(gameDetail).toHaveBeenCalledTimes(2);
    hook.rerender({ id: 'a', rev: 1, paused: false });
    await settle();
    expect(gameDetail).toHaveBeenCalledTimes(3);
  });

  it('keeps what it has when a later read fails', async () => {
    let fail = false;
    const { hook } = setup(async (gameId) => {
      if (fail) throw new Error('offline');
      return pregameDetail({ gameId });
    });
    await settle();
    fail = true;
    hook.rerender({ id: 'a', rev: 1, paused: false });
    await settle();
    expect(hook.result.current).toBe('a');
  });

  it('never shows one game under another while the next answer is on its way', async () => {
    const waiting = new Promise<GameDetail | null>(() => undefined);
    const { hook } = setup((gameId) =>
      gameId === 'a' ? Promise.resolve(pregameDetail({ gameId })) : waiting,
    );
    await settle();
    hook.rerender({ id: 'b', rev: 0, paused: false });
    await settle();
    expect(hook.result.current).toBeNull();
  });

  it('stops asking while paused, keeps the last answer, and asks again after', async () => {
    const { gameDetail, hook } = setup(async (gameId) => pregameDetail({ gameId }));
    await settle();
    hook.rerender({ id: 'a', rev: 1, paused: true });
    await act(async () => void vi.advanceTimersByTime(300_000));
    expect(gameDetail).toHaveBeenCalledTimes(1);
    expect(hook.result.current).toBe('a');
    hook.rerender({ id: 'a', rev: 1, paused: false });
    await settle();
    expect(gameDetail).toHaveBeenCalledTimes(2);
  });

  it('asks for nothing without a game', async () => {
    const { gameDetail, hook } = setup(async (gameId) => pregameDetail({ gameId }));
    await settle();
    gameDetail.mockClear();
    hook.rerender({ id: null, rev: 0, paused: false });
    await settle();
    expect(gameDetail).not.toHaveBeenCalled();
    expect(hook.result.current).toBeNull();
  });
});
