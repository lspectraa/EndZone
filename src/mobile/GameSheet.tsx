import type { ReactNode } from 'react';
import type { Bridge } from '../bridge';
import { DirectorScore } from '../components/live/DirectorScore';
import { GameStory } from '../components/live/GameNumbers';
import { MatchHead } from '../components/live/MatchHead';
import { MatchupParts } from '../components/live/MatchupSections';
import { matchName, sportIdOf, starred, teamVars } from '../components/live/bits';
import { ADD_AT_START } from '../lib/addAtStart';
import type { FavoriteTeam } from '../lib/favorites';
import { directorScoreFor } from '../lib/directorScore';
import { hasNumbers, MATCHUP_TEXT, partsOf, phaseOf } from '../lib/matchup';
import type { StartOption } from '../lib/useAddAtStart';
import { useGameDetail } from '../lib/useGameDetail';
import type { GameDetail, GameView, NewsCard, UiSnapshot } from '../types';
import { GameNumbersTabs } from './GameNumbersTabs';
import { statusLine } from './lib/view';
import { Icon, Sheet } from './parts';

/**
 * The phone's game page (ez-023), opened from any game on Live: the two teams, where it is and what
 * you can do with it, then the matchup before the start or the numbers once it is on.
 */
export function PhoneGameSheet({
  game,
  snap,
  bridge = null,
  held = null,
  headlines = [],
  favorites = [],
  onToggleTeam,
  action = null,
  atStart = null,
  atStartNote = null,
  onClose,
}: {
  game: GameView;
  snap: UiSnapshot;
  bridge?: Bridge | null;
  /** What the page behind already has for this game, until the sheet's own answer. */
  held?: GameDetail | null;
  headlines?: NewsCard[];
  favorites?: readonly FavoriteTeam[];
  /** Star or unstar a team (as on the desktop's game cards). */
  onToggleTeam?: (team: FavoriteTeam) => void;
  /** On screen, Add or Find: the same button the game has in the lists. */
  action?: ReactNode;
  /** Add at game start (ez-020). Null: not offered for this game. */
  atStart?: StartOption | null;
  /** Why the game was not added when it started. */
  atStartNote?: string | null;
  onClose: () => void;
}) {
  const sportId = sportIdOf(game);
  const detail = useGameDetail(bridge, game.id, snap.detailRev ?? 0) ?? held;
  const tile = snap.tiles.find((t) => t.gameId === game.id && t.source);
  const where = tile ? `On tile ${tile.index + 1}` : (game.broadcasts?.[0] ?? 'No channel listed');
  const phase = phaseOf(game);
  const parts = partsOf(phase, detail?.matchup);
  // Its numbers would give away a score the stream has not reached.
  const numbers = phase !== 'pregame' && !game.scorePending;
  const counted = numbers && hasNumbers(detail);
  const empty =
    phase === 'pregame'
      ? parts.main.length + parts.side.length === 0
        ? MATCHUP_TEXT.noPregame
        : null
      : numbers && !counted
        ? MATCHUP_TEXT.noNumbers
        : null;
  return (
    <Sheet
      id="m-game"
      title={matchName(game)}
      kicker={statusLine(game, tile, snap.now) || 'Game'}
      onClose={onClose}
      className="m-gsheet"
    >
      <MatchHead game={game} detail={detail} now={snap.now} phone />
      <div className="m-gsheet-cols">
        <div className="m-card">
          <div className="m-gsheet-do">
            <p className="m-gsheet-where">{where}</p>
            {action}
          </div>
          {atStart && (
            <div className="m-gsheet-start">
              <button
                type="button"
                className={`m-btn sm${atStart.on ? ' pri' : ''}`}
                aria-pressed={atStart.on}
                aria-describedby="m-game-start"
                onClick={atStart.toggle}
              >
                <Icon name={atStart.on ? 'check' : 'plus'} />
                {ADD_AT_START.label}
              </button>
              <small id="m-game-start">{atStart.on ? ADD_AT_START.on : ADD_AT_START.off}</small>
            </div>
          )}
          {atStartNote && <p className="m-gsheet-where">{atStartNote}</p>}
          {onToggleTeam && (
            <div className="m-row2 m-gsheet-stars">
              {[game.away, game.home].map((t) => {
                const on = starred(favorites, sportId, t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={`m-btn xs${on ? ' pri' : ''}`}
                    aria-pressed={on}
                    aria-label={`${on ? 'Unfavorite' : 'Favorite'} ${t.name}`}
                    onClick={() => onToggleTeam({ id: t.id, name: t.name, abbr: t.abbr, sport: sportId })}
                  >
                    <Icon name={on ? 'starOn' : 'star'} />
                    {t.abbr}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <div className="m-gsheet-page" style={teamVars(game)}>
          {counted ? <GameNumbersTabs detail={detail} headlines={headlines} /> : null}
          {empty ? <p className="mu-none">{empty}</p> : null}
          <MatchupParts
            parts={[...parts.main, ...parts.side]}
            matchup={detail?.matchup}
            game={game}
            phase={phase}
          />
          {/* The numbers carry this game's headline themselves. */}
          {counted || !headlines.some((card) => card.gameId === game.id) ? null : (
            <div className="m-card">
              <GameStory gameId={game.id} headlines={headlines} />
            </div>
          )}
        </div>
        <div className="m-card" tabIndex={0} role="group" aria-labelledby="m-game-ds">
          <DirectorScore id="m-game-ds" view={directorScoreFor(snap.scores, game)} />
        </div>
      </div>
    </Sheet>
  );
}
