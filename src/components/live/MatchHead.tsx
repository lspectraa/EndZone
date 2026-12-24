import type { GameDetail, GameView } from '../../types';
import { liveDown } from '../../lib/field';
import { baseballWords, wpPercents } from '../../lib/format';
import { MATCHUP_TEXT, phaseOf, startParts } from '../../lib/matchup';
import { themeFor } from '../../lib/sportTheme';
import { SituationBar } from '../SituationBar';
import { TeamLogo } from '../TeamLogo';
import { stadiumPlace } from './GameNumbers';
import { Score, statusWord, teamVars } from './bits';

/** The bar draws this game's situation, with its clock. */
function hasBar(game: GameView): boolean {
  if (game.status !== 'in_progress' || game.scorePending || game.baseball) return false;
  if (themeFor(game.sport) === 'football') return liveDown(game.situationLabel) != null;
  return !!(game.detail || game.possession);
}

/** What is going on right now, when the feed says more than the clock. */
function Situation({ game, phone }: { game: GameView; phone: boolean }) {
  if (hasBar(game)) return <SituationBar game={game} mob={phone} />;
  const words = game.scorePending ? null : (baseballWords(game) ?? game.situationLabel.trim());
  return words ? <p className="mu-sit">{words}</p> : null;
}

function WinProbability({ game }: { game: GameView }) {
  const wp = game.scorePending ? null : wpPercents(game);
  if (!wp) return null;
  return (
    <div
      className="mu-wp"
      role="img"
      aria-label={`Win probability ${game.away.abbr} ${wp.away}%, ${game.home.abbr} ${wp.home}%`}
    >
      <span aria-hidden="true">
        {game.away.abbr} <b>{wp.away}%</b>
      </span>
      <span className="mu-bar" aria-hidden="true">
        <i style={{ width: `${wp.away}%` }} />
      </span>
      <span aria-hidden="true">
        <b>{wp.home}%</b> {game.home.abbr}
      </span>
      <small aria-hidden="true">{MATCHUP_TEXT.chance}</small>
    </div>
  );
}

/**
 * The top of the game page (ez-023): the two teams with their records, the start time or the score
 * between them, then the place. On the desktop and the phone.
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
  const place = [m?.note, stadiumPlace(detail)].filter(Boolean).join(' · ');
  const side = (which: 'away' | 'home') => {
    const team = game[which];
    const record = m?.records[which === 'away' ? 0 : 1];
    return (
      <div className="mu-team" data-side={which}>
        <TeamLogo team={team} size={phone ? 44 : 64} sticker />
        <p className="mu-name">
          {team.rank ? <sup>{team.rank}</sup> : null}
          {team.name}
        </p>
        {record ? (
          <p className="mu-rec">
            <b>{record.overall}</b>
            {record.split ? <small>{record.split}</small> : null}
          </p>
        ) : null}
      </div>
    );
  };
  return (
    <div className={`mu-head${phone ? ' mob' : ''}`} data-phase={phase} style={teamVars(game)}>
      <div className="mu-vs">
        {side('away')}
        <div className="mu-mid">
          {phase === 'pregame' ? (
            start ? (
              <time dateTime={new Date(game.startsAt ?? 0).toISOString()}>
                {start.day ? <small>{start.day}</small> : null}
                <b>{start.time}</b>
              </time>
            ) : (
              <span className="mu-state">{game.status === 'postponed' ? statusWord(game.status) : 'at'}</span>
            )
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
              {hasBar(game) ? null : (
                <span className="mu-state">
                  {game.status === 'in_progress' ? game.clockLabel : statusWord(game.status)}
                </span>
              )}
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
      {hide ? <p className="mu-text">{MATCHUP_TEXT.scoreHidden}</p> : null}
      {place ? <p className="mu-place">{place}</p> : null}
    </div>
  );
}
