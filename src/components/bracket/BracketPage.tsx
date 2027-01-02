import { BACK } from '../../lib/backStack';
import { bracketLine, bracketNote, BRACKET_TEXT as TEXT } from '../../lib/bracket';
import { LEAGUE_NAMES, leagueAt, PLAYOFF_LEAGUES, PLAYOFF_TEXT, playoffTitle } from '../../lib/playoffs';
import type { BracketView, DataStatus } from '../../types';
import { Dialog } from '../Dialog';
import { CloseIcon } from '../icons';
import type { PageBar } from '../live/GameSheet';
import { BracketNotes, BracketTree, NoBracket, type BracketActions } from './BracketBoard';
import { NoPlayoffs, Picks, PlayoffLine, PlayoffNotes, PlayoffTree, type Playoffs } from './Playoffs';

/** The playoff bracket on the desktop (ez-090): the whole window, like a game's page. */
export function BracketPage({
  bracket,
  now,
  actions,
  from = null,
  status = null,
  playoffs = null,
  bar,
  onClose,
}: {
  /** Undefined once its games have left the boards. */
  bracket: BracketView | undefined;
  now: number;
  actions: BracketActions;
  /** The game whose page it was opened from. */
  from?: string | null;
  /** What the data feed says when it has trouble. */
  status?: DataStatus | null;
  /** Opened from the Sports section (ez-091): any league, with a picker. `bracket` is its bracket. */
  playoffs?: Playoffs | null;
  bar: PageBar;
  onClose: () => void;
}) {
  const controls = (
    <>
      <button type="button" className="gp-back" onClick={onClose}>
        <span aria-hidden="true">←</span> {TEXT.leave}
      </button>
      <button type="button" className="gp-x" aria-label={TEXT.close} onClick={onClose}>
        <CloseIcon />
      </button>
    </>
  );
  return (
    <Dialog
      labelledBy="bracket-t"
      onClose={onClose}
      surface="game-page bk-page"
      scrim={false}
      backLayer={BACK.overlay}
      initialFocus=".gp-back"
    >
      {bar({ controls, onHome: onClose })}
      <div className="gp-scroll">
        <div className="gp-desk">
          <header className="bk-title">
            <h2 id="bracket-t">{playoffs ? playoffTitle(playoffs) : (bracket?.title ?? TEXT.open)}</h2>
            {playoffs ? <PlayoffLine {...playoffs} /> : bracket ? <p>{bracketLine(bracket)}</p> : null}
          </header>
          {playoffs ? (
            <>
              <Picks
                label={PLAYOFF_TEXT.leagues}
                names={LEAGUE_NAMES}
                on={leagueAt(playoffs.sport)}
                onPick={(i) => playoffs.onSport(PLAYOFF_LEAGUES[i]!.sport)}
              />
              <PlayoffNotes playoffs={playoffs} games={actions.games} status={status} />
              <PlayoffTree playoffs={playoffs} now={now} actions={actions} />
              {playoffs.view && !bracket ? (
                <NoPlayoffs view={playoffs.view} onRetry={playoffs.onRetry} status={status} />
              ) : null}
            </>
          ) : bracket ? (
            <>
              <BracketNotes note={bracketNote(bracket)} status={status} />
              <BracketTree bracket={bracket} now={now} actions={actions} from={from} />
            </>
          ) : (
            <NoBracket status={status} />
          )}
        </div>
      </div>
    </Dialog>
  );
}
