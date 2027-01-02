import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Bridge } from '../../bridge/types';
import type { GameDetail, GameView, LinearChannel, NewsCard, TileScore } from '../../types';
import { ADD_AT_START } from '../../lib/addAtStart';
import { sceneOf } from '../../lib/backdrop';
import { BACK } from '../../lib/backStack';
import { beforeStart, startsText } from '../../lib/beforeStart';
import { BRACKET_TEXT } from '../../lib/bracket';
import { directorScoreFor } from '../../lib/directorScore';
import type { FavoriteTeam } from '../../lib/favorites';
import { cardParts, type CardPart } from '../../lib/fightCard';
import {
  boardStats,
  cardsOf,
  hasLineScore,
  hasTimeline,
  MATCHUP_TEXT as TEXT,
  phaseOf,
  placeOf,
  timelineTitle,
  type MatchupPart,
} from '../../lib/matchup';
import type { StartOption } from '../../lib/useAddAtStart';
import { useGameDetail } from '../../lib/useGameDetail';
import { Backdrop } from '../Backdrop';
import { Dialog } from '../Dialog';
import { CloseIcon, PlayIcon, StarIcon } from '../icons';
import { matchName, teamVars } from './bits';
import { DirectorScore } from './DirectorScore';
import { CardSection } from './FightCard';
import { MatchHead } from './MatchHead';
import { LeaderRows, MatchCard, PageSection, StatBars } from './MatchupSections';
import { LineScore, StoryCard, Timeline } from './PageNumbers';

/** Draws the app's top bar on the page: the page's own controls in it, and Live closes the page. */
export type PageBar = (page: { controls: ReactNode; onHome: () => void }) => ReactNode;

/** The two ways back, in the top bar. */
const BACK_TEXT = { back: 'Back to Live', close: 'Close game page' } as const;

/** The scoring module, which a link from the Moments timeline opens the page at (ez-056). */
const PLAYS = 'plays';

/** This game's numbers: the line score and team stats on the left, leaders and scoring on the right. */
function numbersOf(game: GameView, detail: GameDetail | null): { left: ReactNode; right: ReactNode[] } {
  const stats = detail?.teamStats.length ? detail.teamStats : boardStats(game);
  const lined = detail != null && hasLineScore(detail);
  const sides = `${game.away.abbr} · ${game.home.abbr}`;
  const right: ReactNode[] = [];
  if (detail && detail.leaders.length > 0)
    right.push(
      <PageSection key="leaders" title={TEXT.gameLeaders} meta={sides}>
        <LeaderRows rows={detail.leaders} />
      </PageSection>,
    );
  if (detail && detail.timeline.kind !== 'none' && hasTimeline(detail))
    right.push(
      <PageSection
        key="timeline"
        title={timelineTitle(detail.timeline.kind)}
        meta={TEXT.inOrder}
        part={PLAYS}
      >
        <Timeline detail={detail} />
      </PageSection>,
    );
  const left =
    lined || stats.length > 0 ? (
      <PageSection
        key="box"
        title={lined && stats.length > 0 ? TEXT.boxAndStats : lined ? TEXT.boxScore : TEXT.teamStats}
        kicker={TEXT.numbers}
        tone="primary"
      >
        {lined ? <LineScore detail={detail} /> : null}
        {stats.length > 0 ? <StatBars rows={stats} /> : null}
      </PageSection>
    ) : null;
  return { left, right };
}

/**
 * The game page (ez-023, ez-032), opened from any game on Live: the whole window, with a centered
 * desk. Before the start it is the matchup; once the game is on or over, its numbers come first.
 * Watch waits for the scheduled start (ez-035). An MMA card has its bouts instead of both (ez-038).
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
  onBracket = null,
  scores = [],
  atStart = null,
  atStartNote = null,
  bridge = null,
  detailRev = 0,
  held = null,
  headlines = [],
  favorites = [],
  onToggleTeam,
  now = Date.now(),
  dynamicBackground = false,
  bar,
  atPlays = false,
  backText = BACK_TEXT.back,
  layer = BACK.gameSheet,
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
  /** Opens the bracket this playoff or bowl game leads to (ez-090). Null: there is none. */
  onBracket?: (() => void) | null;
  /** The snapshot's director rows. The page shows the game's place with its factors. */
  scores?: readonly TileScore[];
  /** Add at game start (ez-020). Null: not offered for this game. */
  atStart?: StartOption | null;
  /** Why the game was not added when it started. */
  atStartNote?: string | null;
  bridge?: Bridge | null;
  detailRev?: number;
  /** What the page behind already has for this game, until this one's own answer. */
  held?: GameDetail | null;
  headlines?: readonly NewsCard[];
  /** For the stars beside the fighters on a card. */
  favorites?: readonly FavoriteTeam[];
  onToggleTeam?: (team: FavoriteTeam) => void;
  now?: number;
  /** The Dynamic background setting: the game's own scene behind the cards, as on Live (ez-041). */
  dynamicBackground?: boolean;
  /** The app's top bar. Without one the page has a plain bar with its own controls. */
  bar?: PageBar;
  /** Opened from a scoring play (ez-056): the page starts at them, once they are there. */
  atPlays?: boolean;
  /** The way back, when it is not to Live. */
  backText?: string;
  /** Its place in the back stack, when it opens over something else than Live. */
  layer?: number;
}) {
  const desk = useRef<HTMLDivElement>(null);
  const detail = useGameDetail(bridge, game.id, detailRev) ?? held;
  const phase = phaseOf(game);
  const early = beforeStart(game, now);
  const place = game.fightCard ? game.fightCard.venue : placeOf(detail);
  // Where the focus starts: the first button that does something, or the way back when none does.
  // Fixed at the open, so a start time passing doesn't move it.
  const [focusFirst] = useState(() =>
    watching || !(pending || early) || atStart || (channel && onPin)
      ? '.gp-act button:not(:disabled)'
      : '.gp-back',
  );

  // The plays come with the summary, a moment after the page.
  const toPlays = useRef(atPlays);
  useEffect(() => {
    const plays = toPlays.current && desk.current?.querySelector<HTMLElement>(`[data-part="${PLAYS}"]`);
    if (!plays) return;
    toPlays.current = false;
    plays.scrollIntoView?.({ block: 'start' });
    plays.focus({ preventScroll: true });
  });

  const controls = (
    <>
      <button type="button" className="gp-back" onClick={onClose}>
        <span aria-hidden="true">←</span> {backText}
      </button>
      <button type="button" className="gp-x" aria-label={BACK_TEXT.close} onClick={onClose}>
        <CloseIcon />
      </button>
    </>
  );

  const matchup = detail?.matchup;
  const parts = cardsOf(phase, matchup);
  const card = (part: MatchupPart) => (
    <MatchCard key={part} part={part} m={matchup} game={game} phase={phase} />
  );
  const director = <DirectorScore key="director" view={directorScoreFor(scores, game)} phase={phase} />;
  const story = <StoryCard key="story" gameId={game.id} headlines={headlines} />;

  return (
    <Dialog
      labelledBy="game-sheet-t"
      onClose={onClose}
      surface="game-page"
      scrim={false}
      backLayer={layer}
      initialFocus={focusFirst}
    >
      {dynamicBackground ? <Backdrop page={desk} top={sceneOf(game)} /> : null}
      {bar ? (
        bar({ controls, onHome: onClose })
      ) : (
        <header className="top">
          <div className="ctrls">{controls}</div>
        </header>
      )}
      <div ref={desk} className="gp-scroll">
        <div className="gp-desk" style={teamVars(game)}>
          <h2 id="game-sheet-t" className="sr-only">
            {matchName(game)}
          </h2>
          <div className="gp-hero" data-card-tone="primary">
            <MatchHead game={game} detail={detail} now={now} />
            <div className="gp-act">
              {watching ? (
                <button type="button" className="fbtn pri" onClick={onGoWatch}>
                  <PlayIcon />
                  Watching
                </button>
              ) : (
                <button
                  type="button"
                  className="fbtn pri"
                  disabled={pending || early}
                  onClick={() => onPlay(game)}
                >
                  {pending || early ? null : <PlayIcon />}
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
                  {atStart.on ? null : <span aria-hidden="true">+</span>}
                  {ADD_AT_START.label}
                </button>
              ) : null}
              {onBracket ? (
                <button type="button" className="fbtn" onClick={onBracket}>
                  {BRACKET_TEXT.open}
                </button>
              ) : null}
              <p className="gp-chan">
                {channel?.name ?? game.broadcasts?.[0] ?? 'No channel listed'}
                {channel && onPin ? (
                  <button
                    type="button"
                    className="gp-pin"
                    aria-pressed={pinned}
                    aria-label={`${pinned ? 'Unpin' : 'Pin'} ${channel.name}`}
                    onClick={onPin}
                  >
                    <StarIcon filled />
                  </button>
                ) : null}
              </p>
              {atStart ? (
                <p id="game-sheet-start" className="gp-note">
                  {atStart.on ? ADD_AT_START.on : ADD_AT_START.off}
                </p>
              ) : null}
              {atStartNote ? <p className="gp-note">{atStartNote}</p> : null}
              {/* The hero says it already, for a screen reader. */}
              {place ? (
                <p className="gp-place" aria-hidden="true">
                  {place}
                </p>
              ) : null}
            </div>
          </div>
          {game.fightCard ? (
            <Bouts
              parts={cardParts(game.fightCard)}
              section={(part) => (
                <CardSection
                  key={part.segment}
                  game={game}
                  part={part}
                  now={now}
                  favorites={favorites}
                  onToggleTeam={onToggleTeam}
                />
              )}
              director={director}
              story={story}
            />
          ) : phase === 'pregame' ? (
            <Pregame parts={parts} card={card} director={director} story={story} />
          ) : (
            <Played
              // Its numbers would give away a score the stream has not reached.
              numbers={game.scorePending ? null : numbersOf(game, detail)}
              parts={parts}
              card={card}
              director={director}
              story={story}
            />
          )}
        </div>
      </div>
    </Dialog>
  );
}

interface BodyProps {
  /** The matchup's cards this game has, in order (`cardsOf`). */
  parts: readonly MatchupPart[];
  card: (part: MatchupPart) => ReactNode;
  director: ReactNode;
  story: ReactNode;
}

/** An MMA card: the main card on the left, the prelims beside it, and the rest under them. */
function Bouts({
  parts: [main, ...prelims],
  section,
  director,
  story,
}: Pick<BodyProps, 'director' | 'story'> & {
  /** In the order they are billed (`cardParts`). */
  parts: readonly CardPart[];
  section: (part: CardPart) => ReactNode;
}) {
  return (
    <div className="fc-page">
      <div className="gp-col">
        {main ? section(main) : null}
        {prelims.length > 0 ? director : null}
      </div>
      <div className="gp-col">
        {prelims.length > 0 ? prelims.map(section) : director}
        {story}
      </div>
    </div>
  );
}

const PREGAME_MAIN: readonly MatchupPart[] = ['form', 'stats', 'leaders'];

/** Before the start: results, season stats and leaders, and beside them the line and the rest. */
function Pregame({ parts, card, director, story }: BodyProps) {
  const main = parts.filter((p) => PREGAME_MAIN.includes(p));
  const side = parts.filter((p) => !PREGAME_MAIN.includes(p));
  // With no results or season numbers, the first of the others takes the wide column.
  const lead = main.length > 0 ? main : side.splice(0, 1);
  const wide = lead.filter((p) => p === 'form' || !PREGAME_MAIN.includes(p));
  const pair = lead.filter((p) => !wide.includes(p));
  return (
    <div className="gp-split">
      <div className="gp-col">
        {parts.length === 0 ? <p className="mu-none">{TEXT.noPregame}</p> : null}
        {wide.map(card)}
        {pair.length > 0 ? <div className="gp-even">{pair.map(card)}</div> : null}
        {story}
      </div>
      <div className="gp-col">
        {side.map(card)}
        {director}
      </div>
    </div>
  );
}

/** Once it is on, or over: this game's numbers, then what still applies from before it. */
function Played({
  numbers,
  parts,
  card,
  director,
  story,
}: BodyProps & { numbers: ReturnType<typeof numbersOf> | null }) {
  const rest = [...parts];
  /** The next card that is left, by the order asked for. */
  const take = (...order: MatchupPart[]): ReactNode => {
    const part = order.find((p) => rest.includes(p));
    if (!part) return null;
    rest.splice(rest.indexOf(part), 1);
    return card(part);
  };
  const { left, right } = numbers ?? { left: null, right: [] };
  const counted = left != null || right.length > 0;
  const quiet = numbers && !counted ? <p className="mu-none">{TEXT.noNumbers}</p> : null;
  // One side alone gets the first card from below beside it, not a hole.
  const beside = counted && (left == null || right.length === 0) ? take('form', 'line', 'stats') : null;
  const form = take('form');
  const line = take('line');
  const lead = form ?? line ?? take('stats', 'injuries', 'weather', 'series');
  return (
    <>
      {counted ? (
        <div className="gp-even">
          {left ? <div className="gp-col">{left}</div> : null}
          {right.length > 0 ? <div className="gp-col">{right}</div> : null}
          {beside ? <div className="gp-col">{beside}</div> : null}
        </div>
      ) : null}
      {quiet && lead ? quiet : null}
      {form && line ? (
        <div className="gp-after">
          {form}
          <div className="gp-pair">
            {line}
            {director}
          </div>
        </div>
      ) : (
        <div className="gp-split">
          {lead ?? quiet}
          {director}
        </div>
      )}
      {rest.length > 0 ? <div className="gp-rest">{rest.map(card)}</div> : null}
      {story}
    </>
  );
}
