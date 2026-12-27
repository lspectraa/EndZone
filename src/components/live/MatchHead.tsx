import type { GameDetail, GameView } from '../../types';
import { driveDir, liveDown, situationParts } from '../../lib/field';
import {
  boutKind,
  boutNow,
  cardProgress,
  cardSlot,
  CARD_TEXT,
  recordsNow,
  sidesNow,
  versus,
  winnerSide,
} from '../../lib/fightCard';
import { baseballWords, gameName, sportLabel, wpPercents } from '../../lib/format';
import { MATCHUP_TEXT, phaseOf, placeOf, startParts, startWord } from '../../lib/matchup';
import { themeFor } from '../../lib/sportTheme';
import { FieldIndicator } from '../FieldIndicator';
import { SituationBar } from '../SituationBar';
import { TeamLogo } from '../TeamLogo';
import { Score, statusWord, teamVars } from './bits';

/** Live, Upcoming, Final, or what the game is doing instead. Inside the hero, and in the phone's header. */
export function StatusPill({ game }: { game: GameView }) {
  return (
    <b className="mu-pill" data-phase={phaseOf(game)}>
      <span>
        {game.status === 'in_progress' ? <i aria-hidden="true" /> : null}
        {statusWord(game.status)}
      </span>
    </b>
  );
}

/** The down, the spot, the clock and the ball, over the field. The field's own label says the same. */
function SituationChips({ game }: { game: GameView }) {
  const { head, spot } = situationParts(game.situationLabel);
  const dir = driveDir(game.possession);
  const ball = game.possession === 'home' ? game.home : game.away;
  return (
    <p className="mu-sits" aria-hidden="true">
      <b data-k="down">
        <span>{head}</span>
      </b>
      {spot ? (
        <b>
          <span>At {spot}</span>
        </b>
      ) : null}
      {game.clockLabel ? (
        <b>
          <span>{game.clockLabel}</span>
        </b>
      ) : null}
      {dir != null ? (
        <b data-k="ball">
          <span>
            <i data-dir={dir > 0 ? 'right' : 'left'} />
            {ball.abbr} ball
          </span>
        </b>
      ) : null}
      {game.redZone ? (
        <b data-k="rz">
          <span>Red zone</span>
        </b>
      ) : null}
    </p>
  );
}

/** What is going on right now, when the feed says more than the score and the clock. */
function Situation({ game, phone }: { game: GameView; phone: boolean }) {
  if (game.scorePending) return null;
  if (game.fightCard) return <p className="mu-sit">{cardProgress(game)}</p>;
  if (game.status === 'in_progress' && !game.baseball) {
    if (themeFor(game.sport) === 'football') {
      if (liveDown(game.situationLabel))
        return (
          <div className="mu-field">
            <SituationChips game={game} />
            <FieldIndicator game={game} bare />
          </div>
        );
    } else if (game.detail || game.possession) {
      return <SituationBar game={game} mob={phone} clock={false} />;
    }
  }
  const words = baseballWords(game) ?? game.situationLabel.trim();
  return words ? <p className="mu-sit">{words}</p> : null;
}

function WinProbability({ game }: { game: GameView }) {
  const wp = game.scorePending ? null : wpPercents(game);
  if (!wp) return null;
  return (
    <div
      className="mu-wp"
      role="img"
      aria-label={`${MATCHUP_TEXT.chance} ${game.away.abbr} ${wp.away}%, ${game.home.abbr} ${wp.home}%`}
    >
      <span aria-hidden="true">
        {game.away.abbr} {wp.away}%
      </span>
      <span className="mu-bar" aria-hidden="true">
        <i style={{ width: `${wp.away}%` }} />
      </span>
      <span aria-hidden="true">
        {wp.home}% {game.home.abbr}
      </span>
    </div>
  );
}

/**
 * Between the two fighters, in place of a score (ez-038): the round and the clock, or how the main
 * event ended, over what kind of bout it is.
 */
function BoutState({ game }: { game: GameView }) {
  const bout = boutNow(game);
  const slot = cardSlot(game);
  if (!bout || !slot) return <span className="mu-state">{versus(game)}</span>;
  const over = game.status === 'final';
  const kind = over ? slot.sub : boutKind(bout);
  return (
    <p className="mu-bout">
      <b>{over ? statusWord(game.status) : slot.lead}</b>
      {kind ? <span className="mu-state">{kind}</span> : null}
    </p>
  );
}

/**
 * The top of the game page (ez-023, ez-032): the two teams with their records, and the start time or
 * the score between them. On the desktop the status and the place are over them. The phone has the
 * status in its header and the place under the teams. An MMA card has the bout it is at here, and its
 * main event before and after.
 */
export function MatchHead({
  game,
  detail,
  now,
  phone = false,
}: {
  game: GameView;
  detail: GameDetail | null;
  now: number;
  phone?: boolean;
}) {
  const phase = phaseOf(game);
  const hide = !!game.scorePending;
  const m = detail?.matchup ?? null;
  const start = game.status === 'scheduled' ? startParts(game, now) : null;
  const card = game.fightCard;
  const place = card ? card.venue : placeOf(detail);
  const sides = sidesNow(game);
  const fighters = recordsNow(game);
  const won = winnerSide(game);
  const side = (which: 'away' | 'home') => {
    const team = sides[which];
    const i = which === 'away' ? 0 : 1;
    const own = fighters?.[i];
    const record = own ? { overall: own, split: null } : m?.records[i];
    return (
      <div className="mu-team" data-side={which}>
        <TeamLogo team={team} size={phone ? 40 : 52} sticker />
        <div>
          <p className="mu-name">
            {team.rank ? <span className="mu-rank">{team.rank}</span> : null}
            {team.name}
          </p>
          {record || won === which ? (
            <p className="mu-rec">
              {record ? <b>{record.overall}</b> : null}
              {record?.split ? <small>{record.split}</small> : null}
              {won === which ? <b className="mu-won">{CARD_TEXT.winner}</b> : null}
            </p>
          ) : null}
        </div>
      </div>
    );
  };
  const day = start?.day ?? MATCHUP_TEXT.today;
  return (
    <div
      className={`mu-head${phone ? ' mob' : ''}`}
      // The desktop's hero is the card, with the buttons under this in it.
      data-card-tone={phone ? 'primary' : undefined}
      data-phase={phase}
      style={teamVars(game)}
    >
      {phone ? null : (
        <div className="mu-over">
          <p className="mu-kick">
            <StatusPill game={game} />
            <span>{card ? gameName(game) : sportLabel(game.sport)}</span>
          </p>
          {place ? <p className="mu-place">{place}</p> : null}
        </div>
      )}
      <div className="mu-vs">
        {side('away')}
        <div className="mu-mid">
          {phase === 'pregame' ? (
            start ? (
              <time dateTime={new Date(game.startsAt ?? 0).toISOString()}>
                <b>{start.time}</b>
                <small>{phone ? day : `${startWord(game.sport)} · ${day}`}</small>
              </time>
            ) : (
              <span className="mu-state">
                {game.status === 'postponed' ? statusWord(game.status) : versus(game)}
              </span>
            )
          ) : card ? (
            <BoutState game={game} />
          ) : (
            <>
              <p className="mu-score">
                <span className="sr-only">{game.away.name} </span>
                <Score n={game.awayScore} pending={hide} />
                <span aria-hidden="true" className="mu-dash">
                  –
                </span>
                <span className="sr-only">, {game.home.name} </span>
                <Score n={game.homeScore} pending={hide} />
              </p>
              <span className="mu-state">
                {game.status === 'in_progress' ? game.clockLabel : statusWord(game.status)}
              </span>
            </>
          )}
        </div>
        {side('home')}
      </div>
      {phase === 'live' ? (
        <>
          <Situation game={game} phone={phone} />
          <WinProbability game={game} />
        </>
      ) : null}
      {hide ? <p className="mu-text">{card ? CARD_TEXT.hidden : MATCHUP_TEXT.scoreHidden}</p> : null}
      {phone && place ? <p className="mu-place">{place}</p> : null}
    </div>
  );
}
