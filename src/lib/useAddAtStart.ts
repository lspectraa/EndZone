import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GameView, UiSnapshot } from '../types';
import {
  addedText,
  busyText,
  canAddAtStart,
  gamesToAdd,
  isOpen,
  notAddedText,
  startPhase,
} from './addAtStart';
import { matchup } from './format';
import type { GameOpener } from './gameOpener';
import { WATCH_LATER_AUTO_ADD } from './liveConfig';
import { loadAddAtStart, saveAddAtStart } from './livePrefs';

/**
 * A marked game the live feed has not listed for this long is gone, and so is its mark. Boards load
 * one sport at a time after launch, so a missing game is not gone at once. The core calls a game
 * off its board after the same ten minutes (`OFF_BOARD_AFTER_MS`, `data/slate.rs`).
 */
export const GONE_AFTER_MS = 10 * 60 * 1000;

/** The Add at game start choice for one game. */
export interface StartOption {
  on: boolean;
  toggle: () => void;
}

export interface StartAdds {
  /** Null when the game is not offered the option. `open`: it is on a tile already. */
  option: (game: GameView, open: boolean) => StartOption | null;
  /** Why the game was not added when it started. Kept for this session. */
  note: (gameId: string) => string | null;
}

/** The feed is answering, so a game it does not list is really off the slate. */
function feedAnswers(s: UiSnapshot): boolean {
  return s.mode === 'live' && (s.dataStatus == null || s.dataStatus.kind === 'no_games');
}

/**
 * Add at game start (ez-020), for the desktop and the phone. The marked games are saved; each one is
 * added once when it starts. It only opens the stream: nothing here features a tile, moves the
 * audio, changes the page or the layout, or replaces a tile.
 */
export function useAddAtStart({
  snap,
  opener,
  free,
  toast,
  onAdded,
}: {
  snap: UiSnapshot | null;
  opener: GameOpener;
  /**
   * Tiles free for one more game; null while that is not known. `placed`: tiles filled in this run,
   * which the snapshot may not show yet.
   */
  free: (snap: UiSnapshot, placed: ReadonlySet<number>) => number | null;
  /** `failed`: it did not work. The phone shows only those messages. */
  toast: (text: string, failed?: boolean) => void;
  /** The stream is on its tile (the phone still has to put it on screen). */
  onAdded?: (game: GameView, tile: number) => void;
}): StartAdds {
  const [marks, setMarks] = useState(loadAddAtStart);
  const [notes, setNotes] = useState<Readonly<Record<string, string>>>({});
  const marksRef = useRef(marks);
  const latest = useRef({ snap, opener, free, toast, onAdded });
  latest.current = { snap, opener, free, toast, onAdded };
  /** Nothing found at the start time; one more try when play begins. */
  const tried = useRef(new Set<string>());
  /** Engine time a marked game was first missing from the slate. */
  const missing = useRef(new Map<string, number>());
  const running = useRef(false);

  const write = useCallback((next: readonly string[]) => {
    for (const id of marksRef.current) if (!next.includes(id)) tried.current.delete(id);
    marksRef.current = next;
    setMarks(next);
    saveAddAtStart(next);
  }, []);
  const unmark = useCallback(
    (id: string) => {
      if (marksRef.current.includes(id)) write(marksRef.current.filter((x) => x !== id));
    },
    [write],
  );
  const toggle = useCallback(
    (id: string) => {
      setNotes(({ [id]: _gone, ...rest }) => rest);
      if (marksRef.current.includes(id)) unmark(id);
      else write([...marksRef.current, id]);
    },
    [unmark, write],
  );

  /** One game at a time, so each one sees the tiles the last one took. */
  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    const placed = new Set<number>();
    const busy: GameView[] = [];
    const next = (): GameView | undefined => {
      const { snap: s, opener: o } = latest.current;
      if (!s) return undefined;
      // Watch is already looking for this game: wait and see whether it lands on a tile.
      return gamesToAdd(marksRef.current, tried.current, s.games, s.tiles, s.now).find((g) => !o.busy(g.id));
    };
    const fail = (g: GameView, text: string) => setNotes((cur) => ({ ...cur, [g.id]: text }));
    try {
      for (let g = next(); g; g = next()) {
        const { snap: s, opener: o, free: room } = latest.current;
        const n = s ? room(s, placed) : null;
        if (!s || n == null) break;
        if (n <= 0) {
          unmark(g.id);
          fail(g, busyText([g]));
          busy.push(g);
          continue;
        }
        const again = startPhase(g, s.now) === 'due';
        try {
          const { tile, mapped } = await o.open(g.id);
          if (!mapped.ok) throw new Error(mapped.message ?? `Could not open ${matchup(g)}`);
          placed.add(tile);
          unmark(g.id);
          latest.current.toast(addedText(g, tile));
          latest.current.onAdded?.(g, tile);
        } catch (e) {
          const text = notAddedText(g, e instanceof Error ? e.message : 'No stream found', again);
          if (again) tried.current.add(g.id);
          else unmark(g.id);
          fail(g, text);
          latest.current.toast(text, true);
        }
      }
    } finally {
      running.current = false;
    }
    if (busy.length > 0) latest.current.toast(busyText(busy), true);
  }, [unmark]);

  useEffect(() => {
    if (!WATCH_LATER_AUTO_ADD || !snap || marksRef.current.length === 0) return;
    const answers = feedAnswers(snap);
    const keep = marksRef.current.filter((id) => {
      const g = snap.games.find((x) => x.id === id);
      if (g) {
        missing.current.delete(id);
        return startPhase(g, snap.now) !== 'over' && !isOpen(snap.tiles, id);
      }
      const since = missing.current.get(id);
      if (!answers || since == null || since > snap.now) {
        if (answers) missing.current.set(id, snap.now);
        else missing.current.delete(id);
        return true;
      }
      return snap.now - since <= GONE_AFTER_MS;
    });
    if (keep.length !== marksRef.current.length) write(keep);
    void run();
  }, [snap, run, write]);

  // Cards read it while they draw: a new one when an answer changes, and only then (ez-039).
  return useMemo(
    () => ({
      option: (game, open) => {
        if (!WATCH_LATER_AUTO_ADD) return null;
        const on = marks.includes(game.id);
        if (!on && !canAddAtStart(game, open)) return null;
        return { on, toggle: () => toggle(game.id) };
      },
      note: (gameId) => notes[gameId] ?? null,
    }),
    [marks, notes, toggle],
  );
}
