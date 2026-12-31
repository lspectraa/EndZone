import type { GameView, TileView, UiSnapshot } from '../types';
import { isOpen, startPhase } from './addAtStart';
import {
  dayEnd,
  dayListCount,
  dayLists,
  nflFirst,
  ranksAhead,
  recommendedOrder,
  type DayList,
} from './dayLists';
import type { FavoriteTeam } from './favorites';
import { kickoffLabel, matchup } from './format';
import { DAY_WINDOW_TITLES, type DayWindowId } from './liveConfig';
import { slate } from './liveFilters';
import { inRankOrder } from './recommend';
import { sportTabLabel, type SportTab } from './sportTabs';

/**
 * Watch a Recommended today list in the multiview (ez-027): the list's games that are on open on
 * free tiles, and the rest open as they start. These are the pure rules; `useFollowList` runs them
 * on each snapshot.
 */

/** Which list: a part of the day, narrowed by the sport and conference chips it was picked under. */
export interface ListScope {
  list: DayWindowId;
  sport: SportTab;
  conf: string;
}

/** The followed list, as saved. */
export interface FollowedList extends ListScope {
  /** Local 06:00 that ends the day it was picked on. */
  until: number;
  /** Ids of the list's games. A later part of the day keeps the ones that have started. */
  games: readonly string[];
  /** Games on a tile because this list opened them. Only these can give up their tile. */
  opened: readonly string[];
  /** The same, from the list followed before this one: they give up their tile first. */
  left: readonly string[];
  /** Games the user closed. This list does not open them again. */
  off: readonly string[];
}

export function sameScope(a: ListScope, b: ListScope): boolean {
  return a.list === b.list && a.sport === b.sport && a.conf === b.conf;
}

/** "On now", or "On now · NHL · Top 25" when the page's chips narrowed it. */
export function listLabel(scope: ListScope): string {
  const conf = { all: null, top25: 'Top 25', mine: 'My teams' }[scope.conf];
  return [
    DAY_WINDOW_TITLES[scope.list],
    scope.sport === 'all' ? null : sportTabLabel(scope.sport),
    conf === undefined ? scope.conf : conf,
  ]
    .filter((part): part is string => part != null)
    .join(' · ');
}

/** The list as the Live page shows it now; null when it has no game. */
export function listNow(
  scope: ListScope,
  games: readonly GameView[],
  favorites: readonly FavoriteTeam[],
  now: number,
  cap: number,
): DayList | null {
  const base = slate(games, { sport: scope.sport, status: 'all', conf: scope.conf }, favorites, now);
  return dayLists(base, now, cap, favorites).find((l) => l.id === scope.list) ?? null;
}

const ids = (games: readonly GameView[]) => games.map((g) => g.id);

/** The game has a stream the user can see. On the phone a stream can also wait off screen. */
export function isUp(snap: Pick<UiSnapshot, 'tiles' | 'slots'>, gameId: string): boolean {
  return snap.tiles.some(
    (t) => t.gameId === gameId && t.source != null && (!snap.slots || snap.slots.order.includes(t.index)),
  );
}

/** Start following. The games the list before it opened stay until this one needs their tiles. */
export function followList(
  scope: ListScope,
  shown: readonly GameView[],
  now: number,
  before: FollowedList | null,
): FollowedList {
  return {
    list: scope.list,
    sport: scope.sport,
    conf: scope.conf,
    until: dayEnd(now),
    games: ids(shown),
    opened: [],
    left: before ? [...before.opened, ...before.left] : [],
    off: [],
  };
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The followed list after a snapshot: its games, and which tiles are still the list's.
 *
 * On now is the row as shown. A later part of the day also keeps its games once they start, because
 * the page moves those to On now. A tile the user pinned or kept becomes the user's, and a game that
 * left its tile while still on was closed by the user (`seen`: games this session saw on a tile).
 */
export function refreshList(
  f: FollowedList,
  snap: Pick<UiSnapshot, 'games' | 'tiles' | 'slots' | 'now'>,
  shown: readonly GameView[],
  seen: ReadonlySet<string>,
): FollowedList {
  const byId = new Map(snap.games.map((g) => [g.id, g]));
  // A game the feed has not listed yet may still load: boards arrive one sport at a time.
  const over = (id: string) => {
    const g = byId.get(id);
    return g != null && startPhase(g, snap.now) === 'over';
  };
  const gone = (id: string) => seen.has(id) && !isOpen(snap.tiles, id);
  const users = new Set(
    snap.tiles
      .filter((t) => t.pinned || t.kept || snap.slots?.pins.includes(t.index))
      .map((t) => t.gameId)
      .filter((id) => id != null),
  );

  const now = ids(shown);
  const started = f.games.filter((id) => {
    if (f.list === 'now' || now.includes(id)) return false;
    const g = byId.get(id);
    if (!g) return true;
    const phase = startPhase(g, snap.now);
    return phase === 'on' || phase === 'due';
  });
  const games = [...now, ...started];
  const closed = [...new Set([...f.games, ...f.opened, ...f.left])].filter(
    (id) => gone(id) && !over(id) && !f.off.includes(id),
  );
  const ours = (id: string) =>
    !users.has(id) && !closed.includes(id) && (isOpen(snap.tiles, id) || !(over(id) || gone(id)));
  const next: FollowedList = {
    ...f,
    games,
    opened: [...f.opened, ...f.left.filter((id) => games.includes(id))].filter(ours),
    left: f.left.filter((id) => !games.includes(id) && ours(id)),
    off: closed.length > 0 ? [...f.off, ...closed] : f.off,
  };
  const unchanged =
    same(next.games, f.games) &&
    same(next.opened, f.opened) &&
    same(next.left, f.left) &&
    same(next.off, f.off);
  return unchanged ? f : next;
}

/** One move: open a game, close one of the list's tiles, or both when one takes the other's place. */
export interface ListMove {
  add: GameView | null;
  drop: TileView | null;
}

export interface MoveInput {
  follow: FollowedList;
  snap: UiSnapshot;
  /** Tiles free for one more game; null while that is not known. */
  free: (snap: UiSnapshot, placed: ReadonlySet<number>) => number | null;
  /** Games just opened, with their tiles, which are not up in the snapshot yet. */
  landed: ReadonlyMap<string, number>;
  /** Games whose tile was just given up, which the snapshot may still show on it. */
  dropped: ReadonlySet<string>;
  /** Games that started while the list was followed. */
  started: ReadonlySet<string>;
  /** No stream was found for these a moment ago. */
  failed: ReadonlySet<string>;
  /** Marked Add at game start (ez-020): that feature opens it, and its tile comes first. */
  marked: (game: GameView) => boolean;
  /** Tiles the list fills by itself: as many as the row shows. */
  cap: number;
}

/** Worse Recommended-list place first, so that tile is the one a better game can take. */
function worseFirst(a: GameView | undefined, b: GameView | undefined): number {
  if (a == null && b == null) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  return recommendedOrder(b, a);
}

/** The snapshot as it will be once these tiles have no stream. */
function without(snap: UiSnapshot, gone: (t: TileView) => boolean): UiSnapshot {
  const tiles = snap.tiles.map((t) => (gone(t) ? { ...t, source: null, gameId: null } : t));
  const shown = (i: number) => !snap.tiles.some((t) => t.index === i && gone(t));
  return { ...snap, tiles, slots: snap.slots && { ...snap.slots, order: snap.slots.order.filter(shown) } };
}

/** The list may close this tile: it opened it, and it is not the main game, the one heard or a final. */
export function canGiveUp(
  f: FollowedList,
  snap: Pick<UiSnapshot, 'games' | 'featured' | 'audioTile'>,
  tile: TileView,
): boolean {
  const id = tile.gameId;
  if (tile.source == null || id == null) return false;
  if (!f.opened.includes(id) && !f.left.includes(id)) return false;
  if (tile.index === snap.featured || tile.index === (snap.audioTile ?? snap.featured)) return false;
  // A final has its own countdown (ADR-016).
  return tile.brk.state !== 'final' && snap.games.find((g) => g.id === id)?.status !== 'final';
}

/** What the board allows: free tiles, tiles owed to marked games, and the list's tiles that can go. */
function survey(m: MoveInput) {
  const { follow: f, landed } = m;
  const snap = without(m.snap, (t) => t.gameId != null && m.dropped.has(t.gameId));
  const placed = new Set(landed.values());
  const byId = new Map(snap.games.map((g) => [g.id, g]));
  const phase = (g: GameView | undefined) => (g ? startPhase(g, snap.now) : null);
  const on = (id: string) => isOpen(snap.tiles, id) || landed.has(id);
  /** From the list before, or a game that will not be played: any game may have its tile. */
  const spent = (gameId: string) => f.left.includes(gameId) || phase(byId.get(gameId)) === 'over';
  const makes = (gone: readonly TileView[]) =>
    (m.free(
      without(snap, (t) => gone.includes(t)),
      placed,
    ) ?? 0) > 0;
  const closable = snap.tiles
    .flatMap((tile) => {
      const id = tile.gameId;
      if (id == null || !canGiveUp(f, snap, tile)) return [];
      return [{ tile, spent: spent(id), game: byId.get(id) }];
    })
    .sort((a, b) => Number(b.spent) - Number(a.spent) || worseFirst(a.game, b.game));
  const givesUp = closable.filter((t) => makes([t.tile]));
  // More games are on than the layout has tiles, as after a switch while one was replacing another.
  // Closing one frees nothing then, so the spent ones go one by one until there is room.
  const spentTiles = closable.filter((t) => t.spent).map((t) => t.tile);
  const extra = givesUp.length === 0 && makes(spentTiles) ? (spentTiles[0] ?? null) : null;
  const owed = snap.games.filter((g) => {
    const at = phase(g);
    return m.marked(g) && (at === 'on' || at === 'due') && !on(g.id);
  }).length;
  return { snap, free: m.free(snap, placed), owed, givesUp, extra, byId, phase, on };
}

/**
 * The next thing to do for the followed list, or null when there is nothing.
 *
 * Games that are on open NFL first, then in the core's order, on free tiles. With no free tile, a
 * game that starts takes the tile of the lowest-ranked game the list opened, when it ranks above
 * it on that same order. Tiles of the list followed before, and of games that will not be played,
 * go first and to any game. Never the main game, the one being heard, a final, or a tile the list
 * did not open.
 */
export function nextMove(m: MoveInput): ListMove | null {
  const { snap, free, owed, givesUp, extra, byId, phase, on } = survey(m);
  const f = m.follow;
  if (free == null) return null;
  if (owed > free) {
    const drop = givesUp[0]?.tile ?? extra;
    return drop && { add: null, drop };
  }

  const held = f.opened.filter(
    (id) => (isUp(snap, id) || m.landed.has(id)) && phase(byId.get(id)) === 'on',
  ).length;
  const waiting = nflFirst(
    inRankOrder(
      snap.games.filter(
        (g) =>
          f.games.includes(g.id) &&
          phase(g) === 'on' &&
          !on(g.id) &&
          !f.off.includes(g.id) &&
          !m.marked(g) &&
          !m.failed.has(g.id) &&
          !m.dropped.has(g.id),
      ),
    ),
  );
  for (const g of waiting) {
    const justStarted = m.started.has(g.id);
    if (free > owed && (justStarted || held < m.cap)) return { add: g, drop: null };
    const drop = givesUp.find((t) => t.spent || (justStarted && (t.game == null || ranksAhead(g, t.game))));
    if (drop) return { add: g, drop: drop.tile };
    if (free <= owed && extra) return { add: null, drop: extra };
  }
  return null;
}

/**
 * With every tile in use, a list tile is making way for a game marked Add at game start, or still
 * can. That game waits for it.
 */
export function makesRoom(m: MoveInput): boolean {
  const { free, owed, givesUp, extra } = survey(m);
  return owed > 0 && ((free ?? 0) > 0 || givesUp.length > 0 || extra != null);
}

/** What the feature says. */
export const FOLLOW_TEXT = {
  /** The action on a list's header. */
  watch: 'Watch in multiview',
  /** The same place while that list is followed. */
  watching: 'Watching',
  stop: 'Stop',
  switch: 'Switch list',
  choose: 'Choose a list',
  /** Where the multiview's side panel and the phone's Controls name the list. */
  kicker: 'Following',
  title: 'Recommended list',
  short: 'List',
  none: 'No list followed',
  on: 'On',
  off: 'Off',
  offNote: 'you pick the games',
  noLists: 'No recommended games today yet.',
  hint: 'Games on the list open on free tiles, and new ones as they start. Games you add, pin or keep stay put.',
} as const;

function times(n: number): string {
  return `${n} ${n === 1 ? 'game' : 'games'}`;
}

/**
 * The line beside the list's name: how many of its games that are on have a tile, why the others
 * do not, and the next start.
 */
export function followStatus(
  f: FollowedList,
  snap: Pick<UiSnapshot, 'games' | 'tiles' | 'slots' | 'now'>,
  noStream: readonly string[],
  /** Streams are being found now. */
  opening: boolean,
  /** The page's clock, for the start time. */
  now: number,
): string {
  const mine = snap.games.filter((g) => f.games.includes(g.id) && !f.off.includes(g.id));
  const live = mine.filter((g) => startPhase(g, snap.now) === 'on');
  const shut = live.filter((g) => !isUp(snap, g.id));
  const missed = shut.filter((g) => noStream.includes(g.id)).length;
  const starts = mine
    .filter((g) => ['waiting', 'due'].includes(startPhase(g, snap.now)))
    .map((g) => g.startsAt)
    .filter((at) => at != null);
  const next = starts.length > 0 ? kickoffLabel(Math.min(...starts), now) : null;
  if (live.length === 0) {
    if (next) return `None on yet · next ${next}`;
    if (f.list === 'now') return 'None on right now · new games open as they start';
    return mine.length > 0 ? 'None on yet · start times to be set' : 'No games left on this list';
  }
  const open = live.length - shut.length;
  return [
    shut.length === 0 ? `${times(open)} on` : `${open} of ${times(live.length)} on`,
    missed > 0 ? `no stream for ${missed}` : null,
    shut.length > missed ? `${shut.length - missed} ${opening ? 'opening' : 'waiting for a tile'}` : null,
    next ? `next ${next}` : null,
  ]
    .filter((part) => part != null)
    .join(' · ');
}

/** A list in the multiview's own picker. */
export interface ListChoice {
  scope: ListScope;
  label: string;
  detail: string;
}

/** The day's lists over every sport. A followed list that is not one of them is offered first. */
export function listChoices(
  games: readonly GameView[],
  now: number,
  cap: number,
  followed: ListScope | null,
  favorites: readonly FavoriteTeam[] = [],
): ListChoice[] {
  const board = slate(games, { sport: 'all', status: 'all', conf: 'all' }, favorites, now);
  const all = dayLists(board, now, cap, favorites).map((l): ListChoice => {
    const scope: ListScope = { list: l.id, sport: 'all', conf: 'all' };
    const starts = l.games.map((g) => g.startsAt).filter((at) => at != null);
    const from =
      l.id !== 'now' && starts.length > 0 ? ` · from ${kickoffLabel(Math.min(...starts), now)}` : '';
    return { scope, label: listLabel(scope), detail: `${dayListCount(l)}${from}` };
  });
  if (!followed || all.some((c) => sameScope(c.scope, followed))) return all;
  return [{ scope: followed, label: listLabel(followed), detail: 'Followed now' }, ...all];
}

export function startedText(game: GameView, tile: number, instead: GameView | null): string {
  const spot = instead ? `in place of ${matchup(instead)}` : `tile ${tile + 1}`;
  return `${matchup(game)} started · ${spot}`;
}

export function noStreamText(game: GameView, why: string): string {
  return `${matchup(game)} started · not opened · ${why.replace(/\.$/, '')}`;
}
