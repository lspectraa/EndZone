import type { GameDetail, GameView, NewsCard } from '../../types';
import { cardPlace } from '../../lib/fightCard';
import { wpPercents } from '../../lib/format';
import { HERO_NUMBERS_ID } from '../../lib/heroNumbers';
import { stadiumPlace } from '../../lib/matchup';
import { SituationBar } from '../SituationBar';
import { StatsPanel } from './StatsPanel';

/**
 * The rest of the hero's game, in a tray under the 140px strip (ez-067): where it is played, the field
 * or the clock line, the win probability and the box score. The hero's own button opens and closes it.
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
  const place = cardPlace(game) ?? stadiumPlace(detail);
  return (
    <div className="hero-more feat" id={HERO_NUMBERS_ID}>
      {place ? <p className="bb-venue">{place}</p> : null}
      {game.status === 'scheduled' ? null : <SituationBar game={game} />}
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
