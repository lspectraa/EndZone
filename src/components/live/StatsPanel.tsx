import type { Bridge } from '../../bridge/types';
import { useGameDetail } from '../../lib/useGameDetail';
import type { GameDetail, GameView, NewsCard } from '../../types';
import { hasNumbers, hasPregame, MATCHUP_TEXT, phaseOf, statNumber } from '../../lib/matchup';
import { CardSummary } from './FightCard';
import { GameNumbers } from './GameNumbers';
import { MatchupSummary } from './MatchupSections';

/**
 * Team stats under the top pick. ESPN summaries replace the short list. Before the game starts the
 * pregame matchup is here instead (ez-023). An MMA card has its main card here (ez-038).
 */
export function StatsPanel({
  game,
  detail = null,
  headlines = [],
  bridge = null,
  detailRev = 0,
  onOpen,
}: {
  game: GameView;
  /** A summary already in hand. When null, the panel asks the shell. */
  detail?: GameDetail | null;
  headlines?: readonly NewsCard[];
  bridge?: Bridge | null;
  detailRev?: number;
  /** The game page, from the pregame matchup. */
  onOpen?: () => void;
}) {
  const fetched = useGameDetail(bridge, detail ? null : game.id, detailRev);
  const shown = detail ?? fetched;
  const before = phaseOf(game) === 'pregame' ? shown?.matchup : null;
  const matchup = hasPregame(before) ? before : null;
  const rows = (game.teamStats ?? []).slice(0, 6);
  return (
    <section
      className="stx"
      aria-label={game.fightCard ? 'Bouts' : matchup ? 'Matchup' : 'Stats'}
      style={{ ['--a' as string]: game.away.color, ['--h' as string]: game.home.color }}
    >
      {game.fightCard ? (
        <CardSummary game={game} onOpen={onOpen} />
      ) : matchup ? (
        <MatchupSummary game={game} matchup={matchup} onOpen={onOpen} />
      ) : hasNumbers(shown) ? (
        <GameNumbers detail={shown} headlines={headlines} />
      ) : rows.length === 0 ? (
        <p>{MATCHUP_TEXT.noNumbers}</p>
      ) : (
        <ul>
          {rows.map(([label, away, home]) => {
            const a = statNumber(away);
            const b = statNumber(home);
            const pct = !(a + b) ? 50 : Math.round((a / (a + b)) * 100);
            return (
              <li key={label}>
                <span>{away}</span>
                <span>{label}</span>
                <span>{home}</span>
                <span className="sx-b" aria-hidden="true">
                  <i style={{ width: `${pct}%` }} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
