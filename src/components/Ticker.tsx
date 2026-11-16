import { useEffect, useRef, useState } from 'react';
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
        {g.breakState === 'break' && g.status === 'in_progress' && <em className="tk-b">Commercial</em>}
        {g.breakState === 'halftime' && <em className="tk-b">Halftime</em>}
        {g.breakState === 'intermission' && <em className="tk-b">Intermission</em>}
        {g.breakState === 'final' && <em className="tk-b">Final</em>}
        {g.breakState === 'likely_break' && <em className="tk-l">Likely break</em>}
        <span>{g.situationLabel}</span>
      </div>
      <div className="tk-w">
        <WinProbBar g={g} />
      </div>
    </div>
  );
}

/** Score ticker. The row sits still when every game fits; it cycles only when they overflow. */
export function Ticker({ games, featuredGame }: { games: GameView[]; featuredGame: string | null }) {
  const host = useRef<HTMLDivElement>(null);
  const run = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(false);
  useEffect(() => {
    const measure = () => {
      const box = host.current;
      const row = run.current;
      if (!box || !row) return;
      setFits(row.scrollWidth <= box.clientWidth + 1);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    if (host.current) ro.observe(host.current);
    return () => ro.disconnect();
  }, [games]);
  const items = games.map((g) => <Item key={g.id} g={g} on={g.id === featuredGame} />);
  return (
    <div className={`ticker${fits ? ' fits' : ''}`} role="region" aria-label="Live scores" ref={host}>
      <div className="track" style={{ ['--ticker-dur' as string]: `${Math.max(30, games.length * 9)}s` }}>
        <div className="tk-run" ref={run}>
          {items}
        </div>
        {!fits && (
          <div className="tk-run" aria-hidden="true">
            {games.map((g) => (
              <Item key={`${g.id}-copy`} g={g} on={g.id === featuredGame} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
