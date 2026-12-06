import { useState } from 'react';
import type { GameView } from '../../types';
import { sportLabel } from '../../lib/format';

function statNumber(v: string): number {
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Team stats, collapsed until asked. The wave chart waits for a moments digest. */
export function StatsPanel({ game, spoilerFree }: { game: GameView; spoilerFree: boolean }) {
  const [open, setOpen] = useState(false);
  const rows = (game.teamStats ?? []).slice(0, 6);
  const note = rows.length > 0 ? `${rows.length} stats · ${sportLabel(game.sport)}` : 'not in the feed yet';
  return (
    <section className={`stx${open ? ' open' : ''}`} aria-label="Stats" style={{ ['--a' as string]: game.away.color, ['--h' as string]: game.home.color }}>
      <button type="button" className="stx-b" aria-expanded={open} aria-controls="stx-w" onClick={() => setOpen((v) => !v)}>
        <span>
          <b>Stats</b> <small>{note}</small>
        </span>
        <span>{open ? 'Hide stats' : 'Show stats'}</span>
      </button>
      <div className="stx-w" id="stx-w">
        <div className="stx-in">
          {rows.length === 0 ? (
            <p>Stats show up here when the feed has them.</p>
          ) : (
            <ul>
              {rows.map(([label, away, home]) => {
                // "45.5", "7/18" (made of attempted: the made count), "6".
                const a = statNumber(away);
                const b = statNumber(home);
                const pct = spoilerFree || !(a + b) ? 50 : Math.round((a / (a + b)) * 100);
                return (
                  <li key={label}>
                    <span data-spoiler="score">{spoilerFree ? '–' : away}</span>
                    <span>{label}</span>
                    <span data-spoiler="score">{spoilerFree ? '–' : home}</span>
                    <span className="sx-b" aria-hidden="true">
                      <i style={{ width: `${pct}%` }} />
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
