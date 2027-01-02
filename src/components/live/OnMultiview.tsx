import type { GameView } from '../../types';
import { sidesNow, slotLine, versus } from '../../lib/fightCard';
import { matchup } from '../../lib/format';
import { finalText } from '../../lib/thumb/copy';
import { TeamLogo } from '../TeamLogo';
import { Score, matchName, teamVars, type OpenTile } from './bits';

/** Tiles that already have a stream, plus the way back to Multiview. */
export function OnMultiview({
  games,
  playing,

  onWatch,
}: {
  games: readonly GameView[];
  playing: readonly OpenTile[];
  onWatch: () => void;
}) {
  const program = playing.find((t) => t.featured);
  const note = `${playing.length} ${playing.length === 1 ? 'tile' : 'tiles'}${
    program ? ` · tile ${program.index + 1} is program` : ''
  }`;
  return (
    <>
      {playing.length > 0 ? (
        <>
          <p className="card-note live-sec-note">{note}</p>
          <ul className="mv">
            {playing.map((t) => {
              const game = games.find((g) => g.id === t.gameId);
              const name = game ? matchName(game) : (t.label ?? `Tile ${t.index + 1}`);
              // A final is muted like a break, and it is not coming back from one (ez-092).
              const over = game ? finalText(game) : '';
              const sr = [
                `Tile ${t.index + 1}: ${name}`,
                over || (t.inBreak ? 'in break' : null),
                t.audible ? 'audio' : null,
                t.label ?? null,
              ]
                .filter(Boolean)
                .join(', ');
              const hide = !!game?.scorePending;
              const sides = game ? sidesNow(game) : null;
              return (
                <li key={t.index}>
                  <button
                    type="button"
                    className={`mvt${over ? ' over' : t.inBreak ? ' brk' : ''}${t.featured ? ' pgm' : ''}`}
                    style={game ? teamVars(game) : undefined}
                    title={t.label ?? undefined}
                    onClick={onWatch}
                  >
                    <span className="sr-only">{sr}</span>
                    <span aria-hidden="true">
                      <span className="pitch" />
                      <span className="num">
                        {t.featured ? 'PGM ' : ''}
                        {t.index + 1}
                      </span>
                      {t.audible ? <span className="aud">Audio</span> : null}
                      {over || t.inBreak ? <span className="b">{over || 'Break'}</span> : null}
                      {game && sides ? (
                        <span className="logos">
                          <TeamLogo team={sides.away} size={30} />
                          <i>{versus(game)}</i>
                          <TeamLogo team={sides.home} size={30} />
                        </span>
                      ) : null}
                      <span className="lbl">
                        {game?.fightCard ? (
                          slotLine(game) || matchup(game)
                        ) : game ? (
                          <>
                            {game.away.abbr} <Score n={game.awayScore} pending={hide} /> · {game.home.abbr}{' '}
                            <Score n={game.homeScore} pending={hide} />
                          </>
                        ) : (
                          (t.label ?? `Tile ${t.index + 1}`)
                        )}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <p className="card-note">
          No tiles yet. Press Watch on a game, or select a few and add them together.
        </p>
      )}
      <div className="actions">
        <button type="button" className="fbtn pri" onClick={onWatch}>
          Open multiview
        </button>
      </div>
    </>
  );
}
