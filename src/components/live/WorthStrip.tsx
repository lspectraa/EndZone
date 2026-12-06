import type { GameView } from '../../types';
import { SelectMark } from '../Hero';
import { TeamLogo } from '../TeamLogo';
import type { OpenTile } from './bits';
import { Score, WatchButton, matchName, teamVars } from './bits';

export interface WorthPick {
  game: GameView;
  reason: string | null;
}

/** The current recommendation cards, under the new section name. Rules arrive later. */
export function WorthStrip({
  picks,
  selected,
  tiles,
  pendingId,
  spoilerFree,
  onPlay,
  onToggle,
  onGoWatch,
}: {
  picks: readonly WorthPick[];
  selected: Set<string>;
  tiles: readonly OpenTile[];
  pendingId: string | null;
  spoilerFree: boolean;
  onPlay: (game: GameView) => void;
  onToggle: (game: GameView) => void;
  onGoWatch: () => void;
}) {
  return (
    <ul className="recs">
      {picks.map((pick) => {
        const g = pick.game;
        const held = spoilerFree || !!g.scorePending;
        const lead = (mine: number, theirs: number) => (!held && mine < theirs ? ' trail' : '');
        return (
          <li key={g.id} className={`rec${selected.has(g.id) ? ' is-picked' : ''}`} style={teamVars(g)}>
            <span className="why">{pick.reason ? <span className="tag amber">{pick.reason}</span> : null}</span>
            <div className="rows">
              <span className={`ln${lead(g.awayScore, g.homeScore)}`}>
                <TeamLogo team={g.away} size={26} />
                {g.away.abbr}
                <Score n={g.awayScore} spoilerFree={held} className="n" />
              </span>
              <span className={`ln${lead(g.homeScore, g.awayScore)}`}>
                <TeamLogo team={g.home} size={26} />
                {g.home.abbr}
                <Score n={g.homeScore} spoilerFree={held} className="n" />
              </span>
            </div>
            <div className="act">
              <SelectMark title={matchName(g)} selected={selected.has(g.id)} onToggle={() => onToggle(g)} />
              <WatchButton
                game={g}
                watching={tiles.some((t) => t.gameId === g.id)}
                pending={pendingId === g.id}
                onPlay={onPlay}
                onGoWatch={onGoWatch}
              />
            </div>
            <small>
              {g.scorePending ? '' : g.clockLabel}
              {!g.scorePending && g.situationLabel ? ` · ${g.situationLabel}` : ''}
            </small>
          </li>
        );
      })}
    </ul>
  );
}
