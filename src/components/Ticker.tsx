import type { GameView } from '../types';
import { wpPercents } from '../lib/format';

export function WinProbBar({ g }: { g: GameView }) {
  const wp = wpPercents(g);
  if (!wp) return null;
  return (
    <>
      <span
        className="wp"
        role="img"
        aria-label={`Win probability ${g.away.abbr} ${wp.away}%, ${g.home.abbr} ${wp.home}%`}
      >
        <i style={{ width: `${wp.away}%`, background: g.away.color }} />
        <i style={{ width: `${wp.home}%`, background: g.home.color }} />
      </span>
      <span className="wpn" aria-hidden="true">
        <span>{wp.away}</span>
        <span>{wp.home}</span>
      </span>
    </>
  );
}

function Item({ g, on }: { g: GameView; on: boolean }) {
  const off = g.breakState !== 'live' || g.status !== 'in_progress';
  return (
    <div className={`tk${on ? ' on' : ''}${off ? ' off' : ''}`}>
      <div className="tk-s">
        <span className="tk-t">
          {g.away.rank ? <sup>{g.away.rank}</sup> : null}
          {g.away.abbr} <b>{g.awayScore}</b>
        </span>
        <span className="tk-t">
          {g.home.rank ? <sup>{g.home.rank}</sup> : null}
          {g.home.abbr} <b>{g.homeScore}</b>
        </span>
      </div>
      <div className="tk-m">
        <span className="tk-q">{g.clockLabel}</span>
        {g.breakState === 'break' && g.status === 'in_progress' && <em className="tk-b">Break</em>}
        {g.breakState === 'likely_break' && <em className="tk-l">Likely break</em>}
        <span>{g.situationLabel}</span>
      </div>
      <div className="tk-w">
        <WinProbBar g={g} />
      </div>
    </div>
  );
}

/** Score ticker with win-probability bars. Scrolls (CSS) unless reduced motion. */
export function Ticker({ games, featuredGame }: { games: GameView[]; featuredGame: string | null }) {
  const run = games.map((g) => <Item key={g.id} g={g} on={g.id === featuredGame} />);
  return (
    <div className="ticker" role="region" aria-label="Live scores">
      <div className="track" style={{ ['--ticker-dur' as string]: `${Math.max(30, games.length * 9)}s` }}>
        <div className="tk-run">{run}</div>
        <div className="tk-run" aria-hidden="true">
          {games.map((g) => (
            <Item key={g.id} g={g} on={g.id === featuredGame} />
          ))}
        </div>
      </div>
    </div>
  );
}
