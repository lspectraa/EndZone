import { memo, useEffect, useRef, useState } from 'react';
import type { GameView } from '../types';
import { cardSlot, sidesNow } from '../lib/fightCard';
import { inningMark, matchup, wpPercents } from '../lib/format';
import { safeLogoSrc } from '../lib/teamLogo';
import { padSkip } from '../lib/input/focusNav';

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

/** Baseball: inning arrow + number and the outs as dots. Words for screen readers. */
function Inning({ g }: { g: GameView }) {
  const b = g.baseball;
  if (!b) return null;
  const batting = b.half === 'top' || b.half === 'bottom';
  return (
    <>
      <span className="tk-q">
        <span aria-hidden="true">{inningMark(g, b)}</span>
        <span className="sr-only">{g.clockLabel}</span>
      </span>
      {batting && (
        <span className="tk-outs">
          <span aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <i key={i} className={i < b.outs ? 'on' : undefined} />
            ))}
          </span>
          <span className="sr-only">{b.outs === 1 ? '1 out' : `${b.outs} outs`}</span>
        </span>
      )}
    </>
  );
}

const Item = memo(function Item({ g, on }: { g: GameView; on: boolean }) {
  const off = g.breakState !== 'live' || g.status !== 'in_progress';
  const diamond = g.baseball != null && g.status === 'in_progress';
  const { away, home } = sidesNow(g);
  // The side that is ahead comes first (ez-067). A card has no score, so its two names stay as they are.
  const homeFirst = !g.fightCard && !g.scorePending && g.homeScore > g.awayScore;
  const side = (team: GameView['away'], score: number, ahead: boolean) => (
    <span className={ahead ? 'tk-t is-ahead' : 'tk-t'} key={team.id || team.abbr}>
      {safeLogoSrc(team.logo) ? <img src={safeLogoSrc(team.logo) ?? undefined} alt="" /> : null}
      {team.rank ? <sup>{team.rank}</sup> : null}
      {team.abbr} {g.fightCard ? null : <b>{g.scorePending ? '–' : score}</b>}
    </span>
  );
  return (
    <div className={`tk${on ? ' on' : ''}${off ? ' off' : ''}`}>
      <div className="tk-s">
        {homeFirst
          ? [side(home, g.homeScore, true), side(away, g.awayScore, false)]
          : [side(away, g.awayScore, g.awayScore > g.homeScore), side(home, g.homeScore, false)]}
      </div>
      <div className="tk-m">
        {/* A finished card says who won: it has no score that would. */}
        {diamond ? <Inning g={g} /> : <span className="tk-q">{cardSlot(g)?.lead || g.clockLabel}</span>}
        {g.breakState === 'break' && g.status === 'in_progress' && <em className="tk-b">Commercial</em>}
        {g.breakState === 'halftime' && <em className="tk-b">Halftime</em>}
        {g.breakState === 'intermission' && <em className="tk-b">Intermission</em>}
        {g.breakState === 'delay' && <em className="tk-b">Delay</em>}
        {g.breakState === 'final' && (
          <em className="tk-b">{g.status === 'postponed' ? 'Postponed' : 'Final'}</em>
        )}
        {g.breakState !== 'final' && g.status === 'postponed' && <em className="tk-b">Postponed</em>}
        {g.breakState === 'likely_break' && <em className="tk-l">Likely break</em>}
        {/* A card's situation is the two names already here. Its own name says which card it is. */}
        {!diamond && !g.scorePending && <span>{g.fightCard ? matchup(g) : g.situationLabel}</span>}
      </div>
      <div className="tk-w">
        <WinProbBar g={g} />
      </div>
    </div>
  );
});

/**
 * Score ticker. The row sits still when every game fits; it cycles only when they overflow. It is
 * measured when a score changes, so the app keeps `games` the same list while none does (ez-039).
 */
export const Ticker = memo(function Ticker({
  games,
  featuredGame,
  reducedMotion = false,
}: {
  games: GameView[];
  featuredGame: string | null;
  /** Reduced motion: an overflowing row wraps into a box that scrolls instead of cycling. */
  reducedMotion?: boolean;
}) {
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
    <div
      id="live-scores"
      className={`ticker${fits ? ' fits' : ''}`}
      role="region"
      aria-label="Live scores"
      // Nothing in it can be picked, so it takes no focus: not from a controller, a click or
      // Tab. The pointer pauses it; reduced motion stops it. One exception: with reduced motion
      // an overflowing row becomes a scroll box, which a keyboard can only scroll with focus.
      tabIndex={reducedMotion && !fits ? 0 : undefined}
      {...padSkip}
      ref={host}
    >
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
});
