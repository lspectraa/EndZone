import type { GameView } from '../../types';
import type { FavoriteTeam } from '../../lib/favorites';
import { CheckIcon, DetailsIcon, EyeIcon, PlayIcon, StarIcon } from '../icons';
import type { MenuItem, MenuSpec } from '../useItemMenu';
import { matchName, sportIdOf, starred } from './bits';

/**
 * A game card's menu (`ItemMenu`): watch (or back to its tile), select for the multiview, a star
 * for each team, details. The stars are here for a controller, which doesn't stop on them
 * (`padSkip`).
 */
export function gameMenu(o: {
  game: GameView;
  /** In play: it can be watched and selected. */
  live: boolean;
  watching: boolean;
  pending: boolean;
  selected: boolean;
  favorites: readonly FavoriteTeam[];
  onPlay?: (game: GameView) => void;
  onGoWatch?: () => void;
  onToggleSelect?: (game: GameView) => void;
  onToggleTeam?: (team: FavoriteTeam) => void;
  onOpen?: (game: GameView) => void;
}): MenuSpec {
  const g = o.game;
  const sportId = sportIdOf(g);
  const items: MenuItem[] = [];
  const { onPlay, onGoWatch, onToggleSelect, onToggleTeam, onOpen } = o;
  if (o.watching && onGoWatch)
    items.push({ label: 'Go to the multiview', icon: <EyeIcon />, onSelect: onGoWatch });
  else if (o.live && !o.pending && onPlay)
    items.push({ label: 'Watch', icon: <PlayIcon />, onSelect: () => onPlay(g) });
  if (o.live && onToggleSelect)
    items.push({
      label: o.selected ? 'Unselect' : 'Select for the multiview',
      icon: <CheckIcon />,
      onSelect: () => onToggleSelect(g),
    });
  if (onToggleTeam)
    for (const t of [g.away, g.home]) {
      const on = starred(o.favorites, sportId, t.id);
      items.push({
        label: `${on ? 'Unfavorite' : 'Favorite'} ${t.name}`,
        icon: <StarIcon filled={on} />,
        onSelect: () => onToggleTeam({ id: t.id, name: t.name, abbr: t.abbr, sport: sportId }),
      });
    }
  if (onOpen) items.push({ label: 'Details', icon: <DetailsIcon />, onSelect: () => onOpen(g) });
  return { title: matchName(g), items };
}
