import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * What a tile with no moving picture is waiting for (ez-084). The desktop and the phone tile both show it
 * as a small note on the picture (`FindingPill`).
 */
export type SearchPhase =
  /** Another stream is being looked for: this one failed or froze, or the user asked for a new one. */
  | 'find'
  /** A stream is on the tile and has not shown a picture yet. */
  | 'load'
  /** The picture stopped, and the same stream is being brought back. */
  | 'reconnect';

export const SEARCH_TEXT: Record<SearchPhase, { long: string; short: string }> = {
  find: { long: 'Finding a new stream…', short: 'Finding…' },
  load: { long: 'Loading stream…', short: 'Loading…' },
  reconnect: { long: 'Reconnecting…', short: 'Reconnecting…' },
};

/** A wait shorter than this shows nothing. */
export const SEARCH_SHOW_AFTER_MS = 500;
/** Once it is up, the note stays this long, so it never flashes. */
export const SEARCH_SHOW_AT_LEAST_MS = 500;
/** How often the tile looks at its picture. */
export const SEARCH_POLL_MS = 250;
/** A picture that has not moved for this long is stuck. Shorter than the 5 s a freeze takes (ez-045). */
export const SEARCH_STUCK_MS = 1_500;
/** A longer gap between two looks is a sleep or a page in the background, not a stuck picture. */
const POLL_GAP_MS = 2_000;
/** A clock that moved less than this has not moved. */
const MOVED_S = 0.01;
/** A found stream is on the tile with the next snapshot, a second away at most. */
export const FOUND_LINGER_MS = 3_000;

/** One look at a tile's picture. */
export type Picture = 'none' | 'moving' | 'stuck';

interface PictureWatch {
  picture: Picture;
  /** This stream has shown a frame. */
  had: boolean;
  time: number;
  movedAt: number;
  lookedAt: number;
}

const unseen = (now: number): PictureWatch => ({
  picture: 'none',
  had: false,
  time: -1,
  movedAt: now,
  lookedAt: now,
});

/** The next state of a picture. A paused one is the user's or the system's doing, so it is not stuck. */
export function lookAtPicture(
  prev: PictureWatch,
  video: Pick<HTMLVideoElement, 'readyState' | 'currentTime' | 'paused'> | null,
  now: number,
): PictureWatch {
  if (!video || video.readyState < 2)
    return { ...prev, picture: 'none', time: -1, movedAt: now, lookedAt: now };
  const time = video.currentTime;
  const moved = video.paused || now - prev.lookedAt > POLL_GAP_MS || Math.abs(time - prev.time) > MOVED_S;
  const movedAt = moved ? now : prev.movedAt;
  return {
    picture: now - movedAt >= SEARCH_STUCK_MS ? 'stuck' : 'moving',
    had: true,
    time,
    movedAt,
    lookedAt: now,
  };
}

export interface StreamSearch {
  phase: SearchPhase;
  /** The picture is moving: the note keeps to a corner. */
  moving: boolean;
}

/** What a tile knows about its stream. */
export interface TileStream {
  /** The tile is on screen, and nothing else (an error, a final score) explains it. */
  on: boolean;
  /** The app plays this stream itself, so the tile can see whether its picture moves. */
  watched: boolean;
  /** Another stream is being looked for. */
  finding: boolean;
  /** One stay of a stream on the tile. A new value is a new stream, or the same one opened again. */
  stay: string;
  video: () => HTMLVideoElement | null;
}

/**
 * The note a tile shows while it has no stream to play, or null. It waits {@link SEARCH_SHOW_AFTER_MS}
 * before it shows, and goes at once when `on` turns false.
 */
export function useStreamSearch(s: TileStream): StreamSearch | null {
  const { on, watched, finding, stay } = s;
  const video = useRef(s.video);
  video.current = s.video;
  const [seen, setSeen] = useState<{ stay: string; picture: Picture; had: boolean }>({
    stay,
    picture: 'none',
    had: false,
  });
  const looking = on && watched;
  /** Looks at the picture now, between two polls. */
  const lookNow = useRef<(() => Picture) | null>(null);
  useEffect(() => {
    if (!looking) return;
    let watch = unseen(Date.now());
    const look = () => {
      if (document.hidden) return watch.picture;
      watch = lookAtPicture(watch, video.current(), Date.now());
      const { picture, had } = watch;
      setSeen((was) =>
        was.stay === stay && was.picture === picture && was.had === had ? was : { stay, picture, had },
      );
      return picture;
    };
    look();
    lookNow.current = look;
    const id = window.setInterval(look, SEARCH_POLL_MS);
    return () => {
      lookNow.current = null;
      window.clearInterval(id);
    };
  }, [looking, stay]);

  // What was seen of the last stream says nothing about this one.
  const now = seen.stay === stay ? seen : { picture: 'none' as const, had: false };
  const moving = watched ? now.picture === 'moving' : true;
  let phase: SearchPhase | null = null;
  if (on && finding) phase = 'find';
  else if (looking && !moving) phase = now.had ? 'reconnect' : 'load';

  const busy = phase != null;
  const waitsForPicture = busy && phase !== 'find';
  const [shown, setShown] = useState(false);
  const shownAt = useRef(0);
  useEffect(() => {
    if (!on) {
      setShown(false);
      return;
    }
    if (busy === shown) return;
    let id = 0;
    const after = (ms: number) => {
      id = window.setTimeout(() => {
        // A picture that came since the last look needs no note. One that stops again does.
        if (waitsForPicture && lookNow.current?.() === 'moving') return after(SEARCH_SHOW_AFTER_MS);
        if (busy) shownAt.current = Date.now();
        setShown(busy);
      }, ms);
    };
    after(busy ? SEARCH_SHOW_AFTER_MS : Math.max(0, shownAt.current + SEARCH_SHOW_AT_LEAST_MS - Date.now()));
    return () => window.clearTimeout(id);
  }, [on, busy, shown, waitsForPicture]);

  const last = useRef<SearchPhase>('load');
  if (phase) last.current = phase;
  return on && shown ? { phase: phase ?? last.current, moving } : null;
}

/**
 * True while the tile's stream is the one the user asked to replace. `asked` stays on for a moment after
 * the search found one; the note goes from "finding" to "loading" as soon as the new stream is there.
 */
export function useAskedFor(asked: boolean, stream: string): boolean {
  const from = useRef<string | null>(null);
  if (!asked) from.current = null;
  else from.current ??= stream;
  return asked && from.current === stream;
}

const NO_TILES: ReadonlySet<number> = new Set();

/**
 * The tiles a stream is being found for because the user asked (Find another stream, a swap to a game with
 * no stream yet). `during` marks the tile while `work` runs, and `linger` ms after it was done. The mark
 * goes at once when the work fails.
 */
export function useTileFinding(): {
  finding: ReadonlySet<number>;
  during: <T>(tile: number, work: Promise<T>, linger?: number) => Promise<T>;
} {
  const [finding, setFinding] = useState(NO_TILES);
  /** The newest search of each tile. An older one that ends later leaves the mark alone. */
  const newest = useRef(new Map<number, number>());
  const count = useRef(0);
  const timers = useRef(new Set<number>());
  useEffect(() => {
    const all = timers.current;
    return () => all.forEach((id) => window.clearTimeout(id));
  }, []);
  const during = useCallback(<T>(tile: number, work: Promise<T>, linger = 0): Promise<T> => {
    const mine = ++count.current;
    newest.current.set(tile, mine);
    setFinding((was) => (was.has(tile) ? was : new Set(was).add(tile)));
    const end = () => {
      if (newest.current.get(tile) !== mine) return;
      newest.current.delete(tile);
      setFinding((was) => new Set([...was].filter((t) => t !== tile)));
    };
    work.then(
      () => {
        if (linger <= 0) return end();
        const id = window.setTimeout(() => {
          timers.current.delete(id);
          end();
        }, linger);
        timers.current.add(id);
      },
      () => end(),
    );
    return work;
  }, []);
  return { finding, during };
}
