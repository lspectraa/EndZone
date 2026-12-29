import type { GameDetail, GameView, NewsCard } from '../../types';
import { wpPercents } from '../../lib/format';
import { HERO_NUMBERS_ID } from '../../lib/heroNumbers';
import { SituationBar } from '../SituationBar';
import { StatsPanel } from './StatsPanel';

/**
 * The rest of the hero's game, extending the same card under the strip (ez-067): the field or the
 * situation, the win probability and the box score. The clock and the game's state (halftime,
 * intermission) stay on the hero art. The tab under the card opens and closes it.
 * The field stays at most 720px wide.
 */
export function HeroNumbers({
  game,
  detail,
  headlines,
  onOpen,
}: {
  game: GameView;
  detail: GameDetail | null;
  headlines: readonly NewsCard[];
  onOpen: () => void;
}) {
  const wp = game.scorePending ? null : wpPercents(game);
  return (
    <div className="hero-more feat" id={HERO_NUMBERS_ID}>
      {game.status === 'scheduled' ? null : <SituationBar game={game} clock={false} pauses={false} />}
      {wp ? (
        <div
          className="fwp"
          role="img"
          aria-label={`Win probability ${game.away.abbr} ${wp.away}%, ${game.home.abbr} ${wp.home}%`}
        >
          <span aria-hidden="true">
            {game.away.abbr} <b>{wp.away}%</b>
          </span>
          <span className="bar" aria-hidden="true">
            <i style={{ width: `${wp.away}%`, background: game.away.color }} />
            <i style={{ width: `${wp.home}%`, background: game.home.color }} />
          </span>
          <span aria-hidden="true">
            <b>{wp.home}%</b> {game.home.abbr}
          </span>
        </div>
      ) : null}
      <StatsPanel game={game} detail={detail} headlines={headlines} onOpen={onOpen} />
    </div>
  );
}
