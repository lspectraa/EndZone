import type { Bridge } from '../../bridge/types';
import { useGameDetail } from '../../lib/useGameDetail';
import type { GameDetail, GameView, NewsCard } from '../../types';
import { GameNumbers } from './GameNumbers';

function statNumber(v: string): number {
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Team stats under the top pick. ESPN summaries replace the short list. */
export function StatsPanel({
  game,
  detail = null,
  headlines = [],
  bridge = null,
  detailRev = 0,
}: {
  game: GameView;
  /** A summary already in hand. When null, the panel asks the shell. */
  detail?: GameDetail | null;
  headlines?: NewsCard[];
  bridge?: Bridge | null;
  detailRev?: number;
}) {
  const fetched = useGameDetail(bridge, detail ? null : game.id, detailRev);
  const shown = detail ?? fetched;
  const rows = (game.teamStats ?? []).slice(0, 6);
  return (
    <section
      className="stx"
      aria-label="Stats"
      style={{ ['--a' as string]: game.away.color, ['--h' as string]: game.home.color }}
    >
      {shown ? (
        <GameNumbers detail={shown} headlines={headlines} />
      ) : rows.length === 0 ? (
        <p>Stats show up here when the feed has them.</p>
      ) : (
        <ul>
          {rows.map(([label, away, home]) => {
            // "45.5", "7/18" (made of attempted: the made count), "6".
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
