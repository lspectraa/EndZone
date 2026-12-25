import type { CSSProperties } from 'react';
import type { GameView } from '../types';

/** Both teams' chances as one bar, each side in its team's colour. */
export function WinBar({ g, wp }: { g: GameView; wp: { away: number; home: number } }) {
  return (
    <div
      className="m-wp"
      role="img"
      aria-label={`Win probability ${g.away.abbr} ${wp.away}%, ${g.home.abbr} ${wp.home}%`}
      style={{ ['--ca' as string]: g.away.color, ['--ch' as string]: g.home.color } as CSSProperties}
    >
      <span>
        {g.away.abbr} {wp.away}%
      </span>
      <i>
        <b style={{ width: `${wp.away}%` }} />
      </i>
      <span>
        {wp.home}% {g.home.abbr}
      </span>
    </div>
  );
}
