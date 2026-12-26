import type { CSSProperties } from 'react';
import type { GameView } from '../../types';
import { beforeStart, BEFORE_START, startsShort, startsText } from '../../lib/beforeStart';
import { boardFor, showsOnBoard } from '../../lib/boards';
import { favoriteKey, type FavoriteTeam } from '../../lib/favorites';
import { starTeams } from '../../lib/fightCard';
import { gameName as matchName } from '../../lib/format';
import { padSkip } from '../../lib/input/focusNav';

export interface OpenTile {
  index: number;
  gameId: string | null;
  sourceId: string | null;
  label: string | null;
  /** The program tile (the director's featured game). */
  featured?: boolean;
  audible?: boolean;
  /** Commercial break, halftime or delay: the tile is dimmed and muted. */
  inBreak?: boolean;
}

export { matchName };

export function pausedLabel(status: GameView['status']): string | null {
  if (status === 'halftime') return 'Halftime · back when play resumes';
  if (status === 'intermission') return 'Intermission · back when play resumes';
  if (status === 'delayed') return 'Weather delay · back when play resumes';
  return null;
}

export function statusClass(status: GameView['status']): string {
  switch (status) {
    case 'in_progress':
      return 'hm-status';
    case 'halftime':
    case 'intermission':
    case 'delayed':
      return 'hm-status is-paused';
    case 'final':
    case 'postponed':
      return 'hm-status is-final';
    case 'scheduled':
      return 'hm-status is-final';
    default: {
      const never: never = status;
      return never;
    }
  }
}

export function statusWord(status: GameView['status']): string {
  switch (status) {
    case 'in_progress':
      return 'Live';
    case 'halftime':
      return 'Halftime';
    case 'intermission':
      return 'Intermission';
    case 'final':
      return 'Final';
    case 'delayed':
      return 'Delayed';
    case 'postponed':
      return 'Postponed';
    case 'scheduled':
      return 'Upcoming';
    default: {
      const never: never = status;
      return never;
    }
  }
}

/** A score, or a dash when the stream has not shown the number yet. */
export function Score({
  n,
  pending = false,
  className,
}: {
  n: number;
  pending?: boolean;
  className?: string;
}) {
  return <span className={className}>{pending ? '–' : n}</span>;
}

export const teamVars = (game: GameView) =>
  ({ ['--a' as string]: game.away.color, ['--h' as string]: game.home.color }) as CSSProperties;

export function Star({
  team,
  sportId,
  on,
  onToggle,
  padStop = false,
}: {
  team: GameView['home'];
  sportId: string;
  on: boolean;
  onToggle?: (team: FavoriteTeam) => void;
  /** A controller stops on it. Without this it doesn't, because the game's menu has the star too. */
  padStop?: boolean;
}) {
  // A fighter who is not announced yet (ez-038).
  if (!team.id) return null;
  return (
    <button
      type="button"
      className="hm-star"
      {...(padStop ? null : padSkip)}
      aria-pressed={on}
      aria-label={`${on ? 'Unfavorite' : 'Favorite'} ${team.name}`}
      onClick={() => onToggle?.({ id: team.id, name: team.name, abbr: team.abbr, sport: sportId })}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          d="M12 2.6l2.6 5.8 6.3.6-4.8 4.2 1.4 6.2L12 16.3 6.5 19.4l1.4-6.2L3.1 9l6.3-.6z"
          fill={on ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="miter"
        />
      </svg>
    </button>
  );
}

export function WatchButton({
  game,
  watching,
  pending,
  label,
  now = Date.now(),
  onPlay,
  onGoWatch,
}: {
  game: GameView;
  watching: boolean;
  pending: boolean;
  /** Visible text when not watching (defaults to "Watch"). */
  label?: string;
  /** The page clock. Before the game's scheduled start the button says when it is (ez-035). */
  now?: number;
  onPlay: (game: GameView) => void;
  onGoWatch: () => void;
}) {
  const title = matchName(game);
  if (watching) {
    return (
      <button type="button" className="fbtn sm on" aria-label={`Watching ${title}`} onClick={onGoWatch}>
        Watching
      </button>
    );
  }
  if (beforeStart(game, now)) {
    return (
      <button
        type="button"
        className="fbtn sm pri"
        aria-label={`${startsText(game, now)}: ${title}`}
        disabled
      >
        {BEFORE_START.starts} {startsShort(game, now)}
      </button>
    );
  }
  return (
    <button
      type="button"
      className="fbtn sm pri"
      aria-label={pending ? `Finding a stream for ${title}` : `Watch ${title}`}
      disabled={pending}
      onClick={() => onPlay(game)}
    >
      {pending ? 'Finding a stream' : (label ?? 'Watch')}
    </button>
  );
}

export function starred(favorites: readonly FavoriteTeam[], sportId: string, id: string): boolean {
  return favorites.some((t) => favoriteKey(t.sport, t.id) === favoriteKey(sportId, id));
}

export function gameForTeam(team: FavoriteTeam, games: readonly GameView[]): GameView | undefined {
  return games.find((g) => {
    if (!showsOnBoard(g)) return false;
    const sport = boardFor(g.sport).favoriteId;
    if (team.sport && sport !== team.sport) return false;
    return starTeams(g).some((t) => t.id === team.id);
  });
}

/** A short mark for a network that has no logo yet ("Harbor Network" → "HN"). */
export function channelAbbr(name: string): string {
  const words = name
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
  if (words.length >= 2) {
    return words
      .map((w) => w[0] ?? '')
      .join('')
      .slice(0, 4)
      .toUpperCase();
  }
  return (
    (words[0] ?? '?')
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 4)
      .toUpperCase() || '?'
  );
}

export function sportIdOf(game: GameView): string {
  return boardFor(game.sport).favoriteId;
}
