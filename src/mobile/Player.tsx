import { TeamLogo } from '../components/TeamLogo';
import { cardReason, cardSlot, sidesNow } from '../lib/fightCard';
import { matchup, wpPercents } from '../lib/format';
import type { GameView, TileView } from '../types';
import { isCommercial, stateLine, tileName } from './lib/view';
import { Icon } from './parts';
import { WinBar } from './WinBar';

/**
 * The player upright (ez-033): one compact bar over the picture, the score and the situation once,
 * on a card under it, and the two switches. The picture itself only has its LIVE mark and its number
 * (`MobileTile`, `plain`). Sideways the picture fills the screen, with its own score bug and the dock.
 */
export function PlayerBar({
  t,
  g,
  now,
  directorOn,
  backTo,
  onBack,
  onMore,
  onPip,
}: {
  t: TileView | undefined;
  g: GameView | undefined;
  now: number;
  directorOn: boolean;
  /** Where it was opened from: "Live", "multiview". */
  backTo: string;
  onBack: () => void;
  onMore: (tile: number) => void;
  /** Picture-in-picture, on a phone that has it. */
  onPip: (() => void) | null;
}) {
  const state = t ? stateLine(g, t, now) : '';
  return (
    <div className="m-chrome m-ptab">
      <button type="button" className="m-ib bare" aria-label={`Back to ${backTo}`} onClick={onBack}>
        <Icon name="back" />
      </button>
      <div className="m-ptab-t">
        <h1>
          {g && !g.fightCard ? (
            <>
              {g.away.abbr} <i>at</i> {g.home.abbr}
            </>
          ) : t ? (
            tileName(t, g)
          ) : (
            'Player'
          )}
        </h1>
        {t ? (
          <small>
            {state ? `${state} · ` : ''}
            <span aria-hidden="true">T{t.index + 1}</span>
            <span className="sr-only">tile {t.index + 1}</span>
          </small>
        ) : (
          <small>director {directorOn ? 'on' : 'off'}</small>
        )}
      </div>
      {onPip && (
        <button type="button" className="m-ib sq" aria-label="Picture-in-picture" onClick={onPip}>
          <Icon name="pip" />
        </button>
      )}
      {t && (
        <button
          type="button"
          className="m-ib sq"
          aria-haspopup="dialog"
          aria-label={`More for tile ${t.index + 1}, ${tileName(t, g)}`}
          onClick={() => onMore(t.index)}
        >
          <Icon name="more" />
        </button>
      )}
    </div>
  );
}

/**
 * The game on the player: both teams, the score, the situation and both teams' chances. An MMA card has
 * the two in its bout, with the round and the clock between them.
 */
export function ScoreCard({ g, t }: { g: GameView; t: TileView }) {
  const hide = g.status === 'scheduled' || !!g.scorePending;
  const { away, home } = sidesNow(g);
  const slot = cardSlot(g);
  const about = !slot ? g.situationLabel : g.status === 'final' ? slot.sub : cardReason(g);
  const wp = wpPercents(g);
  const side = (team: GameView['home']) => (
    <div className="side">
      <TeamLogo team={team} size={40} />
      <small>{team.shortName || team.name}</small>
    </div>
  );
  return (
    <section className="m-phero" aria-label={slot ? matchup(g) : `${matchup(g)} score`}>
      {side(away)}
      <div className="mid">
        <span className={`big${slot ? ' bout' : ''}`}>
          {hide || slot ? (
            slot?.lead || '–'
          ) : (
            <>
              {g.awayScore} <i>–</i> {g.homeScore}
            </>
          )}
        </span>
        {about && !g.scorePending && (
          <span className={`m-pill ${t.redZone ? 'red' : 'paper'}`}>
            {t.redZone ? '▲ ' : ''}
            {about}
          </span>
        )}
      </div>
      {side(home)}
      {wp && <WinBar g={g} wp={wp} />}
    </section>
  );
}

/** The sound during the program's commercial. The break's own band, on the picture, has It's back. */
export function BreakNote({ t }: { t: TileView }) {
  if (!isCommercial(t) || !t.brk.muted) return null;
  return (
    <p className="m-brknote">
      <Icon name="muted" />
      Auto-muted · the sound comes back on its own
    </p>
  );
}

/** The director and the sound, one tap each. */
export function PlayerSwitches({
  directorOn,
  onDirector,
  heard,
  muted,
  onMute,
}: {
  directorOn: boolean;
  onDirector: (on: boolean) => void;
  /** What is heard: "PGM", "T3", or "None". */
  heard: string;
  muted: boolean;
  onMute: () => void;
}) {
  const sound = muted ? 'Muted' : heard;
  return (
    <div className="m-ptog" role="group" aria-label="Director and audio">
      <button
        type="button"
        className={`m-tg${directorOn ? ' on' : ''}`}
        aria-pressed={directorOn}
        onClick={() => onDirector(!directorOn)}
      >
        <Icon name="director" />
        <span>
          Director <b>{directorOn ? 'on' : 'off'}</b>
        </span>
      </button>
      <button
        type="button"
        className={`m-tg${muted ? '' : ' line'}`}
        aria-label={`Audio · ${sound}. ${muted ? 'Unmute' : 'Mute'} all streams`}
        onClick={onMute}
      >
        <Icon name={muted ? 'muted' : 'speaker'} />
        Audio · {sound}
      </button>
    </div>
  );
}
