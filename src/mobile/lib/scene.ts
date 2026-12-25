import { backdropSport, featuredGame, sceneOf, type BackdropScene } from '../../lib/backdrop';
import { showsOnBoard } from '../../lib/boards';
import { pickHero } from '../../lib/hero';
import { inRankOrder, topGame } from '../../lib/recommend';
import { tabFor, type SportTab } from '../../lib/sportTabs';
import type { GameView, UiSnapshot } from '../../types';
import { newsSport } from './news';
import { gameFor } from './view';

type Board = Pick<UiSnapshot, 'games' | 'tiles' | 'featured' | 'now'>;

/** The event at the top of the phone's Live page. */
export function topEvent(snap: Board): GameView | undefined {
  // ADR-017: the featured tile leads while it plays a stream. With scores and no streams the
  // tiles only hold the first few games of the board, so the top game leads instead: one that is
  // on, else the best of today's. See docs/adrs/017-top-game-ranking.md.
  const featured = snap.tiles.find((t) => t.index === snap.featured);
  const today = inRankOrder(snap.games.filter((g) => showsOnBoard(g, snap.now)));
  const top = topGame(today);
  return (
    (featured?.source ? gameFor(snap, featured) : undefined) ??
    pickHero(today, [], top ? [top] : [])?.game ??
    today[0] ??
    snap.games[0]
  );
}

/**
 * The dynamic background (ez-026) of News, Manage feeds and Settings (ez-033). They have no games of
 * their own for it to follow, so it is the picture at the top of Live, wherever they are scrolled.
 * With a `sport` picked in News it is that sport's, with the lights down when it has no game.
 */
export function steadyScene(snap: Board, sport: SportTab = 'all'): BackdropScene {
  if (sport === 'all') return sceneOf(topEvent(snap));
  const games = snap.games.filter((g) => tabFor(g) === sport && showsOnBoard(g, snap.now));
  const playing = snap.tiles.filter((t) => t.source);
  return { ...sceneOf(featuredGame(games, playing)), sport: backdropSport(newsSport(sport) ?? undefined) };
}
