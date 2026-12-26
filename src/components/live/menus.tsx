import type { GameView } from '../../types';
import { ADD_AT_START } from '../../lib/addAtStart';
import type { FavoriteTeam } from '../../lib/favorites';
import type { StartOption } from '../../lib/useAddAtStart';
import { CheckIcon, CloseIcon, DetailsIcon, EyeIcon, PlayIcon, StarIcon } from '../icons';
import type { MenuItem, MenuSpec } from '../useItemMenu';
import { matchName, sportIdOf, starred } from './bits';

/**
 * A game card's menu (`ItemMenu`): watch (or back to its tile), select for the multiview, add at
 * game start, a star for each team, details. The stars are here for a controller, which doesn't stop on them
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
  /** Add at game start, when this game is offered it. */
  atStart?: StartOption | null;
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
  if (o.atStart)
    items.push({
      label: o.atStart.on ? ADD_AT_START.undo : ADD_AT_START.label,
      icon: o.atStart.on ? <CloseIcon /> : <CheckIcon />,
      onSelect: o.atStart.toggle,
    });
  if (onToggleTeam)
    for (const t of [g.away, g.home].filter((x) => x.id)) {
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
