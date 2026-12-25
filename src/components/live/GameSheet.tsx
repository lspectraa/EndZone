import type { Bridge } from '../../bridge/types';
import type { GameDetail, GameView, LinearChannel, NewsCard, TileScore } from '../../types';
import { ADD_AT_START } from '../../lib/addAtStart';
import { beforeStart, startsText } from '../../lib/beforeStart';
import { directorScoreFor } from '../../lib/directorScore';
import { sportLabel } from '../../lib/format';
import { MATCHUP_TEXT, partsOf, phaseOf } from '../../lib/matchup';
import type { StartOption } from '../../lib/useAddAtStart';
import { useGameDetail } from '../../lib/useGameDetail';
import { Dialog } from '../Dialog';
import { BACK } from '../../lib/backStack';
import { CloseIcon, PinIcon, PinOutlineIcon } from '../icons';
import { matchName, statusWord, teamVars } from './bits';
import { DirectorScore } from './DirectorScore';
import { GameStory } from './GameNumbers';
import { MatchHead } from './MatchHead';
import { MatchupParts } from './MatchupSections';
import { StatsPanel } from './StatsPanel';

/**
 * The game page (ez-023), opened from any game on Live. Before the start it is the matchup; once
 * the game is on or over, its numbers come first. Catch me up arrives with a later section. Watch
 * waits for the scheduled start (ez-035).
 */
export function GameSheet({
  game,
  watching,
  pending,
  channel,
  pinned,
  onClose,
  onPlay,
  onGoWatch,
  onPin,
  scores = [],
  atStart = null,
  atStartNote = null,
  bridge = null,
  detailRev = 0,
  held = null,
  headlines = [],
  now = Date.now(),
}: {
  game: GameView;
  watching: boolean;
  pending: boolean;
  channel: LinearChannel | null;
  pinned: boolean;
  onClose: () => void;
  onPlay: (game: GameView) => void;
  onGoWatch: () => void;
  onPin: (() => void) | null;
  /** The snapshot's director rows. The sheet shows the score with its factors. */
  scores?: readonly TileScore[];
  /** Add at game start (ez-020). Null: not offered for this game. */
  atStart?: StartOption | null;
  /** Why the game was not added when it started. */
  atStartNote?: string | null;
  bridge?: Bridge | null;
  detailRev?: number;
  /** What the page behind already has for this game, until the sheet's own answer. */
  held?: GameDetail | null;
  headlines?: readonly NewsCard[];
  now?: number;
}) {
  const title = matchName(game);
  const detail = useGameDetail(bridge, game.id, detailRev) ?? held;
  const phase = phaseOf(game);
  const early = beforeStart(game, now);
  const parts = partsOf(phase, detail?.matchup);
  const columns = (
    <>
      <MatchupParts parts={parts.main} matchup={detail?.matchup} game={game} phase={phase} />
      {phase === 'pregame' && parts.main.length + parts.side.length === 0 ? (
        <p className="mu-none">{MATCHUP_TEXT.noPregame}</p>
      ) : null}
      {phase === 'pregame' ? <GameStory gameId={game.id} headlines={headlines} /> : null}
    </>
  );
  return (
    <Dialog
      labelledBy="game-sheet-t"
      onClose={onClose}
      surface="panel live-sheet"
      backLayer={BACK.gameSheet}
      initialFocus=".gp-act .fbtn:not(:disabled)"
    >
      <header className="gp-top">
        <p className="gp-kick">
          <b data-phase={phase}>{statusWord(game.status)}</b>
          <span>{sportLabel(game.sport)}</span>
        </p>
        <button type="button" className="fbtn sm icon" aria-label="Close" onClick={onClose}>
          <CloseIcon />
        </button>
      </header>
      <h2 id="game-sheet-t" className="sr-only">
        {title}
      </h2>
      <MatchHead game={game} detail={detail} now={now} />
      <div className="gp-act">
        {watching ? (
          <button type="button" className="fbtn pri" onClick={onGoWatch}>
            Watching
          </button>
        ) : (
          <button type="button" className="fbtn pri" disabled={pending || early} onClick={() => onPlay(game)}>
            {early ? startsText(game, now) : pending ? 'Finding a stream' : 'Watch'}
          </button>
        )}
        {atStart ? (
          <button
            type="button"
            className={`fbtn${atStart.on ? ' on' : ''}`}
            aria-pressed={atStart.on}
            aria-describedby="game-sheet-start"
            onClick={atStart.toggle}
          >
            {ADD_AT_START.label}
          </button>
        ) : null}
        {channel ? (
          <p className="gp-chan">
            {channel.name}
            {onPin ? (
              <button
                type="button"
                className="fbtn sm pin icon"
                aria-pressed={pinned}
                aria-label={`${pinned ? 'Unpin' : 'Pin'} ${channel.name}`}
                onClick={onPin}
              >
                {pinned ? <PinIcon /> : <PinOutlineIcon />}
              </button>
            ) : null}
          </p>
        ) : (
          <p className="gp-chan">{game.broadcasts?.[0] ?? 'No channel listed'}</p>
        )}
        {atStart ? (
          <p id="game-sheet-start" className="gp-note">
            {atStart.on ? ADD_AT_START.on : ADD_AT_START.off}
          </p>
        ) : null}
        {atStartNote ? <p className="gp-note">{atStartNote}</p> : null}
      </div>
      <div className="gp-body" style={teamVars(game)}>
        {/* Its numbers would give away a score the stream has not reached. */}
        {phase !== 'pregame' && !game.scorePending ? (
          <StatsPanel game={game} detail={detail} headlines={headlines} stop />
        ) : null}
        <div className="gp-cols">
          <div className="gp-col">{columns}</div>
          <div className="gp-col">
            <MatchupParts parts={parts.side} matchup={detail?.matchup} game={game} phase={phase} />
            <div className="mu-sec" tabIndex={0} role="group" aria-labelledby="game-sheet-ds">
              <DirectorScore id="game-sheet-ds" view={directorScoreFor(scores, game)} />
            </div>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
