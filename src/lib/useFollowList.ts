import { useCallback, useEffect, useRef, useState } from 'react';
import type { Bridge } from '../bridge/types';
import type { UiSnapshot } from '../types';
import { freeTiles, isOpen, startPhase } from './addAtStart';
import { dayEnd } from './dayLists';
import type { FavoriteTeam } from './favorites';
import {
  followList,
  followStatus,
  isUp,
  listChoices,
  listLabel,
  listNow,
  makesRoom,
  nextMove,
  noStreamText,
  refreshList,
  sameScope,
  startedText,
  type FollowedList,
  type ListChoice,
  type ListScope,
  type MoveInput,
} from './followList';
import type { GameOpener } from './gameOpener';
import { loadFollowList, saveFollowList } from './livePrefs';
import { MAX_DESKTOP_TILES } from './slots';
import type { StartAdds } from './useAddAtStart';

/** How long a game with no stream waits before the list looks for one again. */
export const RETRY_MS = 5 * 60 * 1000;
/** The snapshot shows a tile the list gave up as empty within a second or two. */
const DROPPED_MS = 5_000;

export interface ListFollow {
  /** The list being followed, its name and where its games stand. Null when none is. */
  followed: { scope: ListScope; label: string; status: string } | null;
  /** Follow this list. Another one that is followed is switched. */
  start: (scope: ListScope) => void;
  /** Stop following. Every tile stays, and is the user's from here. */
  stop: () => void;
  /** The user took this game off the screen while its stream stays on the board (the phone). */
  takeOff: (gameId: string) => void;
  /** The lists on offer, for the multiview's own picker. */
  choices: () => ListChoice[];
  /**
   * Tiles free for a game marked Add at game start (ez-020), less the one the list is filling now.
   * Null while a list tile makes way for it: the marked game waits for the next snapshot instead of
   * being told that every tile is busy. With no list followed, exactly `free`.
   */
  spare: MoveInput['free'];
}

/**
 * Watch a Recommended today list (ez-027), for the desktop and the phone. The choice is saved. It
 * opens and closes only the list's own tiles: nothing here features a tile, moves the audio or
 * changes the page or the layout.
 */
export function useFollowList({
  snap,
  bridge,
  opener,
  favorites,
  cap,
  clock,
  free,
  startAdds,
  toast,
  onAdded,
}: {
  snap: UiSnapshot | null;
  bridge: Pick<Bridge, 'assignSource'>;
  opener: GameOpener;
  favorites: readonly FavoriteTeam[];
  /** Games in a row on this device (`DAY_LIST_CAP`). */
  cap: number;
  /** The clock the page splits the day with. */
  clock: (snap: UiSnapshot) => number;
  free: MoveInput['free'];
  startAdds: StartAdds;
  toast: (text: string) => void;
  /** The stream is on its tile (the phone still has to put it on screen). */
  onAdded?: (gameId: string, tile: number) => void;
}): ListFollow {
  const [follow, setFollow] = useState(loadFollowList);
  const [noStream, setNoStream] = useState<readonly string[]>([]);
  const [opening, setOpening] = useState(false);
  const followRef = useRef(follow);
  const latest = useRef({ snap, bridge, opener, favorites, cap, clock, free, startAdds, toast, onAdded });
  latest.current = { snap, bridge, opener, favorites, cap, clock, free, startAdds, toast, onAdded };
  /** The list's games this session has seen on a tile: one that is gone was closed by the user. */
  const seen = useRef(new Set<string>());
  /** Seen before their start, so they started while the list was followed. */
  const early = useRef(new Set<string>());
  const started = useRef(new Set<string>());
  /** Told once that a game that started has no stream. */
  const told = useRef(new Set<string>());
  /** Engine time each game found no stream. */
  const failed = useRef(new Map<string, number>());
  /** Opened by the list; its tile has not shown it yet. */
  const asked = useRef(new Set<string>());
  /** Engine time the list gave up each game's tile. */
  const dropped = useRef(new Map<string, number>());
  const mode = useRef<UiSnapshot['mode'] | null>(null);
  const running = useRef(false);
  /** The list's own search is running. */
  const searching = useRef(false);

  const write = useCallback((next: FollowedList | null) => {
    if (next === followRef.current) return;
    followRef.current = next;
    setFollow(next);
    saveFollowList(next);
  }, []);
  const forget = useCallback(() => {
    for (const x of [seen, early, started, told, failed, asked, dropped]) x.current.clear();
    setNoStream([]);
  }, []);

  /** The list's games and tiles as of the newest snapshot. */
  const refresh = useCallback((): FollowedList | null => {
    const { snap: s, opener: o, favorites: favs, cap: n, clock: at, toast: say } = latest.current;
    const f = followRef.current;
    if (!s || !f) return null;
    const now = at(s);
    if (f.until !== dayEnd(now)) {
      write(null);
      forget();
      say(`Stopped following ${listLabel(f)} · a new day’s lists have started`);
      return null;
    }
    // Another data source has other tiles: nothing was closed by the user.
    if (mode.current !== s.mode) seen.current.clear();
    mode.current = s.mode;
    for (const [id, since] of dropped.current)
      if (!isOpen(s.tiles, id) || s.now - since > DROPPED_MS || s.now < since) dropped.current.delete(id);
    // A stream that another game took back never showed this one: the same as no stream.
    const landed = o.landed((id) => isUp(s, id));
    for (const id of asked.current) {
      if (!isOpen(s.tiles, id) && landed.has(id)) continue;
      asked.current.delete(id);
      if (!isOpen(s.tiles, id)) failed.current.set(id, s.now);
    }
    for (const [id, since] of failed.current)
      if (s.dataStatus?.kind === 'offline' || s.now - since > RETRY_MS || s.now < since)
        failed.current.delete(id);
    setNoStream((cur) => {
      const next = [...failed.current.keys()];
      return next.length === cur.length && next.every((id, i) => id === cur[i]) ? cur : next;
    });
    for (const g of s.games) {
      const phase = startPhase(g, s.now);
      if (phase === 'waiting' || phase === 'due') early.current.add(g.id);
      else if (phase === 'on' && early.current.delete(g.id)) started.current.add(g.id);
    }
    const shown = listNow(f, s.games, favs, now, n)?.games ?? [];
    const next = refreshList(f, s, shown, seen.current);
    write(next);
    for (const id of next.off) seen.current.delete(id);
    for (const id of [...next.games, ...next.opened, ...next.left])
      if (isOpen(s.tiles, id) && !dropped.current.has(id) && !next.off.includes(id)) seen.current.add(id);
    return next;
  }, [write, forget]);

  /** Give up one of the list's tiles. The saved stream stays in Sources. */
  const release = useCallback(
    async (tile: number, gameId: string) => {
      const f = followRef.current;
      if (f) {
        const others = (id: string) => id !== gameId;
        write({ ...f, opened: f.opened.filter(others), left: f.left.filter(others) });
      }
      seen.current.delete(gameId);
      dropped.current.set(gameId, latest.current.snap?.now ?? 0);
      await latest.current.bridge.assignSource(tile, null).catch(() => undefined);
    },
    [write],
  );

  const input = useCallback((s: UiSnapshot, f: FollowedList): MoveInput => {
    const { opener: o, free: room, startAdds: adds, cap: n } = latest.current;
    return {
      follow: f,
      snap: s,
      free: room,
      landed: o.landed((id) => isUp(s, id)),
      dropped: new Set(dropped.current.keys()),
      started: started.current,
      failed: new Set(failed.current.keys()),
      marked: (g) => adds.option(g, false)?.on === true,
      cap: n,
    };
  }, []);

  /** Open a game for the list followed as `scope`. Throws when there is no stream for it. */
  const open = useCallback(
    async (gameId: string, scope: ListScope): Promise<number> => {
      searching.current = true;
      try {
        const { tile, mapped } = await latest.current.opener.open(gameId);
        if (!mapped.ok) throw new Error(mapped.message ?? 'No stream found');
        asked.current.add(gameId);
        dropped.current.delete(gameId);
        const f = followRef.current;
        // Stopped meanwhile: the tile is the user's.
        if (f && sameScope(f, scope)) write({ ...f, opened: [...f.opened, gameId] });
        else if (f) write({ ...f, left: [...f.left, gameId] });
        return tile;
      } finally {
        searching.current = false;
      }
    },
    [write],
  );

  /** One move at a time, so each one sees the tiles the last one took. */
  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    const next = () => {
      const f = refresh();
      const { snap: s, opener: o } = latest.current;
      // Offline, every search fails. A search something else started takes its tile first.
      if (!s || !f || s.dataStatus?.kind === 'offline' || o.searching()) return null;
      const move = nextMove(input(s, f));
      return move && { ...move, snap: s, scope: f };
    };
    try {
      for (let m = next(); m; m = next()) {
        const { add, drop, snap: s, scope } = m;
        const old = drop?.gameId ?? null;
        const giveUp = async () => {
          if (drop && old != null) await release(drop.index, old);
        };
        if (!add) {
          await giveUp();
          continue;
        }
        setOpening(true);
        const justStarted = started.current.has(add.id);
        // Open first, so a game with no stream costs nothing. A full board has to close first.
        const full = freeTiles(s.tiles, new Set(input(s, scope).landed.values()), MAX_DESKTOP_TILES) === 0;
        try {
          if (full) await giveUp();
          const tile = await open(add.id, scope);
          started.current.delete(add.id);
          if (!full) await giveUp();
          latest.current.onAdded?.(add.id, tile);
          const instead = s.games.find((g) => g.id === old) ?? null;
          if (justStarted) latest.current.toast(startedText(add, tile, instead));
        } catch (e) {
          failed.current.set(add.id, latest.current.snap?.now ?? 0);
          const why = e instanceof Error ? e.message : 'No stream found';
          if (justStarted && !told.current.has(add.id)) latest.current.toast(noStreamText(add, why));
          told.current.add(add.id);
          if (full && old != null && followRef.current) {
            // The game that made way for nothing goes back on, and does not make way again.
            started.current.delete(add.id);
            await open(old, scope).then(
              (tile) => latest.current.onAdded?.(old, tile),
              () => undefined,
            );
          }
        }
      }
    } finally {
      running.current = false;
      setOpening(false);
    }
  }, [input, open, refresh, release]);

  useEffect(() => {
    if (snap && follow) void run();
  }, [snap, follow, run]);

  const start = useCallback(
    (scope: ListScope) => {
      const { snap: s, favorites: favs, cap: n, clock: at, toast: say } = latest.current;
      const before = followRef.current;
      if (!s || (before && sameScope(before, scope))) return;
      const now = at(s);
      for (const x of [early, started, told, failed]) x.current.clear();
      write(followList(scope, listNow(scope, s.games, favs, now, n)?.games ?? [], now, before));
      say(`Following ${listLabel(scope)}`);
    },
    [write],
  );
  const stop = useCallback(() => {
    const f = followRef.current;
    if (!f) return;
    write(null);
    forget();
    latest.current.toast(`Stopped following ${listLabel(f)} · its games stay on`);
  }, [forget, write]);

  const takeOff = useCallback(
    (gameId: string) => {
      const f = followRef.current;
      if (!f || f.off.includes(gameId)) return;
      if (![...f.games, ...f.opened, ...f.left].includes(gameId)) return;
      const others = (id: string) => id !== gameId;
      write({
        ...f,
        opened: f.opened.filter(others),
        left: f.left.filter(others),
        off: [...f.off, gameId],
      });
    },
    [write],
  );

  return {
    followed:
      follow && snap
        ? {
            scope: follow,
            label: listLabel(follow),
            status: followStatus(follow, snap, noStream, opening, clock(snap)),
          }
        : null,
    start,
    stop,
    takeOff,
    choices: () => (snap ? listChoices(snap.games, clock(snap), cap, follow) : []),
    spare: (s, placed) => {
      const f = followRef.current;
      if (!f) return free(s, placed);
      const n = free(s, new Set([...placed, ...input(s, f).landed.values()]));
      if (n == null) return null;
      const left = Math.max(0, n - (searching.current ? 1 : 0));
      return left === 0 && makesRoom(input(s, f)) ? null : left;
    },
  };
}
