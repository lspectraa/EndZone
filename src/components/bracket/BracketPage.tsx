import { BACK } from '../../lib/backStack';
import { bracketLine, bracketNote, BRACKET_TEXT as TEXT } from '../../lib/bracket';
import type { BracketView, DataStatus } from '../../types';
import { Dialog } from '../Dialog';
import { CloseIcon } from '../icons';
import type { PageBar } from '../live/GameSheet';
import { BracketNotes, BracketTree, NoBracket, type BracketActions } from './BracketBoard';

/** The playoff bracket on the desktop (ez-090): the whole window, like a game's page. */
export function BracketPage({
  bracket,
  now,
  actions,
  from = null,
  status = null,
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
            <h2 id="bracket-t">{bracket?.title ?? TEXT.open}</h2>
            {bracket ? <p>{bracketLine(bracket)}</p> : null}
          </header>
          {bracket ? (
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
