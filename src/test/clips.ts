import { act, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { EMBED_ORIGIN } from '../lib/clips';
import type { Clip } from '../types';

// Fictional placeholder clips, and a stand-in for the YouTube player inside the frame.

export function clip(id: string, over: Partial<Clip> = {}): Clip {
  return {
    id,
    title: `Clip ${id}`,
    durationSecs: 48,
    gameId: null,
    channel: 'Placeholder channel',
    videoId: `video-${id}`,
    url: `https://www.youtube.com/watch?v=video-${id}`,
    at: 0,
    ...over,
  };
}

export const playerFrame = (title: string) => screen.getByTitle<HTMLIFrameElement>(`Clip: ${title}`);

/** The player in `frame` says something. */
export function say(frame: HTMLIFrameElement, message: unknown, over: MessageEventInit = {}): void {
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: typeof message === 'string' ? message : JSON.stringify(message),
        origin: EMBED_ORIGIN,
        source: frame.contentWindow,
        ...over,
      }),
    );
  });
}

/** What the app sends to the player in `frame` from now on: function names, or `listening`. */
export function heard(frame: HTMLIFrameElement): () => string[] {
  const spy = vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation(() => undefined);
  return () =>
    spy.mock.calls.map(([data, target]) => {
      const m = JSON.parse(String(data)) as { event: string; func?: string; args?: unknown[] };
      if (String(target) !== EMBED_ORIGIN) throw new Error(`sent to ${String(target)}`);
      return m.func ? `${m.func}(${(m.args ?? []).join(',')})` : m.event;
    });
}
