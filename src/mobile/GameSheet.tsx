import type { ReactNode } from 'react';
import type { Bridge } from '../bridge';
import { DirectorScore } from '../components/live/DirectorScore';
import { CardSection } from '../components/live/FightCard';
import { MatchHead, StatusPill } from '../components/live/MatchHead';
import { MatchCard } from '../components/live/MatchupSections';
import { StoryCard } from '../components/live/PageNumbers';
import { matchName, sportIdOf, starred, teamVars } from '../components/live/bits';
import { ADD_AT_START } from '../lib/addAtStart';
import { BRACKET_TEXT } from '../lib/bracket';
import { sceneOf } from '../lib/backdrop';
import { directorScoreFor } from '../lib/directorScore';
import type { FavoriteTeam } from '../lib/favorites';
import { cardParts } from '../lib/fightCard';
import { sportLabel } from '../lib/format';
import { hasNumbers, MATCHUP_TEXT, phaseOf, phoneCardsOf } from '../lib/matchup';
import type { StartOption } from '../lib/useAddAtStart';
import { useGameDetail } from '../lib/useGameDetail';
import type { GameDetail, GameView, NewsCard, TileView, UiSnapshot } from '../types';
import { PageBackdrop } from './chrome';
import { GameNumbersTabs } from './GameNumbersTabs';
import { isCommercial, statusLine } from './lib/view';
import { Icon, Sheet } from './parts';

/** Beside the status in the header: the clock, or what the picture is doing instead. */
function headLine(game: GameView, tile: TileView | undefined, now: number): string {
  const off = game.status === 'delayed' || (tile != null && isCommercial(tile));
  const state = off ? statusLine(game, tile, now) : game.status === 'in_progress' ? game.clockLabel : '';
  return [sportLabel(game.sport), state].filter(Boolean).join(' · ');
}

/**
 * The phone's game page (ez-023, ez-032), opened from any game on Live: the two teams, where it is
 * and what you can do with it, then the matchup before the start or the numbers once it is on. An MMA
 * card has its bouts instead of both, with a star for each fighter (ez-038).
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
  onBracket = null,
  dynamicBackground = false,
  still = false,
  atPlays = false,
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
  /** Watch, or what it says when there is nothing to watch yet: the button the game has in the lists. */
  action?: ReactNode;
  /** Add at game start (ez-020). Null: not offered for this game. */
  atStart?: StartOption | null;
  /** Why the game was not added when it started. */
  atStartNote?: string | null;
  /** Opens the bracket this playoff or bowl game leads to (ez-090). Null: there is none. */
  onBracket?: (() => void) | null;
  /** The Dynamic background setting: the game's own scene behind the cards, as on Live (ez-041). */
  dynamicBackground?: boolean;
  /** The phone's battery saver is on: that scene keeps still. */
  still?: boolean;
  /** Opened from a scoring play (ez-056): its numbers start on the scoring. */
  atPlays?: boolean;
  onClose: () => void;
}) {
  const sportId = sportIdOf(game);
  const detail = useGameDetail(bridge, game.id, snap.detailRev ?? 0) ?? held;
  const tile = snap.tiles.find((t) => t.gameId === game.id && t.source);
  const where = tile ? 'Stream ready' : (game.broadcasts?.[0] ?? 'No channel listed');
  const phase = phaseOf(game);
  const parts = phoneCardsOf(phase, detail?.matchup);
  // Its numbers would give away a score the stream has not reached.
  const numbers = phase !== 'pregame' && !game.scorePending;
  const counted = numbers && hasNumbers(detail);
  // On a card every fighter has a star in their own row.
  const onStar = game.fightCard ? undefined : onToggleTeam;
  const empty = game.fightCard
    ? null
    : phase === 'pregame'
      ? parts.length === 0
        ? MATCHUP_TEXT.noPregame
        : null
      : numbers && !counted
        ? MATCHUP_TEXT.noNumbers
        : null;
  return (
    <Sheet
      id="m-game"
      title={matchName(game)}
      kicker={
        <p className="mu-kick">
          <StatusPill game={game} />
          <span>{headLine(game, tile, snap.now)}</span>
        </p>
      }
      onClose={onClose}
      className="m-gsheet"
    >
      {dynamicBackground ? <PageBackdrop scene={sceneOf(game)} still={still} /> : null}
      <MatchHead game={game} detail={detail} now={snap.now} phone />
      <div className="m-gsheet-cols">
        <div className="m-card">
          <div className="m-gsheet-do">
            <div>
              <p className="m-gsheet-where">{where}</p>
              {atStart ? (
                <p id="m-game-start" className="m-gsheet-note">
                  {atStart.on ? ADD_AT_START.on : ADD_AT_START.off}
                </p>
              ) : null}
              {atStartNote ? <p className="m-gsheet-note">{atStartNote}</p> : null}
            </div>
            {action}
          </div>
          {atStart || onStar || onBracket ? (
            <div className="m-gsheet-chips">
              {onBracket ? (
                <button type="button" className="m-gchip" onClick={onBracket}>
                  {BRACKET_TEXT.open}
                </button>
              ) : null}
              {atStart ? (
                <button
                  type="button"
                  className="m-gchip"
                  aria-pressed={atStart.on}
                  aria-describedby="m-game-start"
                  onClick={atStart.toggle}
                >
                  <Icon name={atStart.on ? 'check' : 'plus'} />
                  {ADD_AT_START.label}
                </button>
              ) : null}
              {onStar
                ? [game.away, game.home].map((t) => {
                    const on = starred(favorites, sportId, t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className="m-gchip"
                        aria-pressed={on}
                        aria-label={`${on ? 'Unfavorite' : 'Favorite'} ${t.name}`}
                        onClick={() => onStar({ id: t.id, name: t.name, abbr: t.abbr, sport: sportId })}
                      >
                        <Icon name={on ? 'starOn' : 'star'} />
                        {t.abbr}
                      </button>
                    );
                  })
                : null}
            </div>
          ) : null}
        </div>
        <div className="m-gsheet-page" style={teamVars(game)}>
          {counted ? <GameNumbersTabs detail={detail} start={atPlays ? 'scoring' : 'box'} /> : null}
          {empty ? <p className="mu-none">{empty}</p> : null}
          {(game.fightCard ? cardParts(game.fightCard) : []).map((part) => (
            <CardSection
              key={part.segment}
              game={game}
              part={part}
              now={snap.now}
              favorites={favorites}
              onToggleTeam={onToggleTeam}
            />
          ))}
          {parts.map((part) => (
            <MatchCard key={part} part={part} m={detail?.matchup} game={game} phase={phase} />
          ))}
          <StoryCard gameId={game.id} headlines={headlines} />
          <DirectorScore view={directorScoreFor(snap.scores, game)} phase={phase} />
        </div>
      </div>
    </Sheet>
  );
}
