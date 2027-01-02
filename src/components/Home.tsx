import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Bridge } from '../bridge/types';
import type {
  BracketView,
  Clip,
  DaySummary,
  EngineMode,
  GameView,
  LinearChannel,
  Moment,
  NewsCard,
  TileScore,
  Sport,
} from '../types';
import { beforeStart } from '../lib/beforeStart';
import { bracketLine, bracketOf, BRACKET_TEXT, NO_BRACKETS } from '../lib/bracket';
import { firstPlayoffs } from '../lib/playoffs';
import { channelKey } from '../lib/channels';
import { summaryNote, SUMMARY_SECTION, SUMMARY_TEXT } from '../lib/daySummary';
import type { FavoriteTeam } from '../lib/favorites';
import { CLIP_TEXT, type ClipStrip } from '../lib/clips';
import { liveSummary, pickHero, upcomingHero } from '../lib/hero';
import { HERO_NUMBERS_ID, numbersWord } from '../lib/heroNumbers';
import { dayListCount, dayLists } from '../lib/dayLists';
import { hasManyDays } from '../lib/groupGames';
import {
  DAY_LIST_CAP,
  LIVE_SECTION_ORDER,
  LIVE_SECTIONS_FIRST,
  MISSED_COLLAPSED_BY_DEFAULT,
  RECOMMENDED_TODAY,
  type LiveSectionId,
} from '../lib/liveConfig';
import {
  confChips,
  heroPool,
  isFavoriteGame,
  LIVE_SEARCH,
  searchGames,
  slate,
  statusCounts,
  statusOf,
  withStatus,
  type LiveFilters,
} from '../lib/liveFilters';
import {
  loadCollapsed,
  loadLiveView,
  loadPinned,
  saveCollapsed,
  saveLiveView,
  savePinned,
} from '../lib/livePrefs';
import { phaseOf, stadiumPlace } from '../lib/matchup';
import { MOMENTS_SHOWN, momentsNote, MOMENTS_TEXT, NO_MOMENTS } from '../lib/moments';
import { inRankOrder, topGame } from '../lib/recommend';
import { matchup } from '../lib/format';
import { leagueChips, visibleTabs } from '../lib/sportTabs';
import type { ListScope } from '../lib/followList';
import type { StartAdds } from '../lib/useAddAtStart';
import type { ListFollow } from '../lib/useFollowList';
import { steady } from '../lib/steady';
import { useGameDetail } from '../lib/useGameDetail';
import { useLater } from '../lib/useLater';
import { shallowEqual, useSameList, useStable } from '../lib/useStable';
import { ClipCards } from './clips/ClipCards';
import { Floodlights } from './Floodlights';
import { DaySummaryParts } from './moments/DaySummary';
import { MomentList, type MomentActions } from './moments/MomentList';
import { HeadlineRows } from './news/HeadlineRows';
import { Hero } from './Hero';
import { ItemMenuHost } from './ItemMenu';
import { TeamLogo } from './TeamLogo';
import { ChannelGrid, channelRows } from './live/ChannelGrid';
import { DayLists } from './live/DayLists';
import { FilterBar } from './live/FilterBar';
import { FollowActions } from './live/FollowActions';
import { GameSheet, type PageBar } from './live/GameSheet';
import { GamesList, type GamesView } from './live/GamesList';
import { HeroNumbers } from './live/HeroNumbers';
import { LiveHead } from './live/LiveHead';
import { LiveSearch } from './live/LiveSearch';
import { OnMultiview } from './live/OnMultiview';
import { enterAt } from '../lib/enterAt';
import { Section } from './live/Section';
import { YourTeams } from './live/YourTeams';
import { matchName, type OpenTile } from './live/bits';
import { PAD_TRIGGER, padSkip } from '../lib/input/focusNav';

export type { OpenTile };

/** The hero's numbers, among the saved collapse choices. */
const NUMBERS = 'numbers';
/** Cards in a row of the board, at the window it is drawn for (ez-067). */
const TODAY_ROW = 4;
const NO_TILES: readonly OpenTile[] = [];
const NO_TEAMS: readonly FavoriteTeam[] = [];
const Channels = steady(ChannelGrid);
const Headlines = steady(HeadlineRows);
const Clips = steady(ClipCards);

function filtersOf(view: ReturnType<typeof loadLiveView>): LiveFilters {
  return { sport: view.sport, status: view.status, conf: view.conf };
}

/**
 * The hero game whose summary the panel under it shows. A soccer or baseball game that is on keeps
 * the scoreboard's short list there, as before ez-023; its full numbers are on its page. The feed has
 * no summary of an MMA card.
 */
function heroAsks(game: GameView | undefined): string | undefined {
  if (!game || game.fightCard) return undefined;
  const short = game.sport === 'soccer' || game.sport === 'baseball';
  return short && phaseOf(game) !== 'pregame' ? undefined : game.id;
}

/**
 * The Live page: one slate for the hero, the channels and the games. The app keeps its props the same
 * for as long as nothing on it changes, so most seconds do not draw it (ez-039).
 */
export function Home({
  games,
  now = Date.now(),
  open = NO_TILES,
  mode = 'demo',
  favorites = NO_TEAMS,
  pendingId = null,
  channels = [],
  onPlay,
  onWatch,
  onWatchChannel,
  channelInGrid,
  onToggleChannel,
  onToggleTeam,
  onSheetChange,
  pageBar,
  scores = [],
  news = [],
  newsAt,
  newsOnLive = true,
  onOpenNews,
  onAllNews,
  clips = [],
  clipStrip = 'hidden',
  onPlayClip,
  onClipSettings,
  moments = NO_MOMENTS,
  momentActions = null,
  onMoments,
  daySummary = null,
  brackets = NO_BRACKETS,
  onBracket,
  onPlayoffs,
  bridge = null,
  detailRev = 0,
  triggers = null,
  startAdds = null,
  follow = null,
  onFollow,
  dynamicBackground = true,
}: {
  games: GameView[];
  /** The page's clock (`pageClock`). Omitted: the wall clock. */
  now?: number;
  /** Tiles that already have a stream. */
  open?: readonly OpenTile[];
  mode?: EngineMode;
  favorites?: readonly FavoriteTeam[];
  /** The one game or channel whose stream is being looked up. */
  pendingId?: string | null;
  /** Linear networks from a saved add-on. */
  channels?: LinearChannel[];
  onPlay: (games: GameView[]) => void;
  onWatch: () => void;
  onWatchChannel?: (channel: LinearChannel) => void;
  /** This channel plays on a multiview tile (ez-030). */
  channelInGrid?: (channel: LinearChannel) => boolean;
  /** Add a channel to the multiview without leaving Live, or take it off. */
  onToggleChannel?: (channel: LinearChannel) => void;
  onToggleTeam?: (team: FavoriteTeam) => void;
  /** True while the game sheet is open, so the shell can ignore shortcut keys. */
  onSheetChange?: (open: boolean) => void;
  /** The app's top bar, for the game page, which covers the one above Live. */
  pageBar?: PageBar;
  /** Director rows from the snapshot. The game sheet shows a score from them. */
  scores?: TileScore[];
  /** Snapshot headlines. The lane shows three; an empty hero shows six. */
  news?: NewsCard[];
  /** Snapshot clock for headline ages. Game filters keep their own clock. */
  newsAt?: number;
  /** Settings › Headlines on Live. Off hides the lane and the empty-hero grid. */
  newsOnLive?: boolean;
  onOpenNews?: (id: string) => void;
  onAllNews?: () => void;
  /** Highlight clips, newest first (ez-022). The page's game filters don't narrow them. */
  clips?: readonly Clip[];
  clipStrip?: ClipStrip;
  onPlayClip?: (id: string) => void;
  /** Settings › News & clips. */
  onClipSettings?: () => void;
  /** Today's big plays (ez-056). The page's game filters don't narrow them. */
  moments?: readonly Moment[];
  momentActions?: MomentActions | null;
  /** Catch me up: the whole list. */
  onMoments?: () => void;
  /** The day in short, first under the top event once the last game is over (ez-065). */
  daySummary?: DaySummary | null;
  /** The playoff brackets on the boards (ez-090). */
  brackets?: readonly BracketView[];
  /** Opens one. `from` is the game whose page it was opened from. */
  onBracket?: (id: string, from?: string) => void;
  /** Opens a league's playoffs, from the row of sports (ez-091). */
  onPlayoffs?: (sport: Sport) => void;
  bridge?: Bridge | null;
  detailRev?: number;
  /**
   * While a controller is the input: the glyphs of the triggers that press the picks bar's
   * buttons (LT adds, RT clears; `data-pad-trigger`), shown on them.
   */
  triggers?: { add: string; clear: string } | null;
  /** Add at game start (ez-020): the choice for each game that has not started. */
  startAdds?: StartAdds | null;
  /** Watch a Recommended today list in the multiview (ez-027). */
  follow?: ListFollow | null;
  onFollow?: (scope: ListScope) => void;
  /** Settings › Dynamic background: the floodlight beams (ez-067). Off leaves the app's plain one. */
  dynamicBackground?: boolean;
}) {
  const [view, setView] = useState(loadLiveView);
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const [pinned, setPinned] = useState(loadPinned);
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [sheet, setSheet] = useState<GameView | null>(null);
  const [query, setQuery] = useState('');
  const barRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const [barStuck, setBarStuck] = useState(false);
  const barStuckRef = useRef(false);
  const filters = filtersOf(view);
  const later = useLater();

  useEffect(() => {
    onSheetChange?.(sheet != null);
    // Leaving Live with a page open closes it too: Watching and the page's own tabs do that.
    return () => onSheetChange?.(false);
  }, [sheet, onSheetChange]);

  useLayoutEffect(() => {
    const bar = barRef.current;
    const main = mainRef.current;
    if (!bar || !main) return;
    const apply = () => main.style.setProperty('--fbar-h', `${bar.offsetHeight}px`);
    const sync = () => {
      apply();
      const laidOut = bar.offsetHeight > 0 && main.clientHeight > 0;
      const stuck = laidOut && bar.getBoundingClientRect().top <= main.getBoundingClientRect().top + 1;
      if (stuck === barStuckRef.current) return;
      barStuckRef.current = stuck;
      setBarStuck(stuck);
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(sync);
    watch.observe(bar);
    watch.observe(main);
    main.addEventListener('scroll', sync, { passive: true });
    return () => {
      watch.disconnect();
      main.removeEventListener('scroll', sync);
    };
  }, [channels.length, games.length]);

  const tabs = visibleTabs(games, now);
  const chips = leagueChips(games, now, (g) => statusOf(g) === 'live');
  const sport = tabs.includes(filters.sport) ? filters.sport : 'all';
  const active: LiveFilters = { ...filters, sport };
  const board = slate(games, active, favorites, now);
  const base = searchGames(board, query);
  const counts = statusCounts(base);
  const listed = withStatus(base, active.status);
  const pool = searchGames(heroPool(games, active, favorites, now), query);
  const playing = useMemo(() => open.filter((t) => t.sourceId || t.label), [open]);
  const wallIds = useMemo(() => playing.flatMap((t) => (t.gameId ? [t.gameId] : [])), [playing]);
  const liveGames = withStatus(pool, 'live');
  // ADR-017: the core's order picks the lead. See docs/adrs/017-top-game-ranking.md.
  const top = topGame(liveGames);
  // With nothing on, the best game coming up leads with its matchup (ez-023).
  const hero =
    pickHero(inRankOrder(liveGames), playing, top ? [top] : []) ?? upcomingHero(inRankOrder(pool), playing);
  // The strip has the score; the numbers are a press away. Before the start the matchup leads (ez-023),
  // so it is open then. A saved choice wins.
  const numbersOpen = hero != null && !(collapsed[NUMBERS] ?? hero.game.status !== 'scheduled');
  const toggleNumbers = () => {
    setCollapsed((cur) => ({ ...cur, [NUMBERS]: numbersOpen }));
    saveCollapsed(NUMBERS, numbersOpen);
  };
  // The banner reads the stadium from the summary, so the hero asks even while the tray is closed.
  // Soccer and baseball still keep the board's short list in the tray (`heroAsks`). The sheet is a
  // game page with a summary of its own; the hero stops asking while it is open.
  const asks = hero && !hero.game.fightCard ? hero.game.id : undefined;
  const detail = useGameDetail(bridge, asks ?? null, detailRev, sheet != null);
  const todayLists = dayLists(listed, now, DAY_LIST_CAP.desktop, favorites);
  const summary = liveSummary(base);
  const soon = base.filter((g) => g.status === 'scheduled').length;
  const extra = [summary.line2, soon > 0 ? `${soon} upcoming` : null]
    .filter((b): b is string => !!b)
    .join(' · ');
  const searching = query.trim().length > 0;
  const shownGames = searchGames(games, query);
  const narrowed = active.sport !== 'all' || active.conf !== 'all' || searching;
  // Off-season strips are the unfiltered league list. Live / Final hide them too.
  const gamesFiltered = narrowed || active.status !== 'all';
  const rows = useSameList(
    channelRows(channels, base, active.status, narrowed, pinned, pinnedOnly),
    shallowEqual,
  );
  const selected = new Set(picked);
  const chosen = games.filter((g) => selected.has(g.id) && !beforeStart(g, now));
  const play1 = useStable((game: GameView) => onPlay([game]));
  const toggle = useCallback(
    (game: GameView) =>
      setPicked((cur) => (cur.includes(game.id) ? cur.filter((id) => id !== game.id) : [...cur, game.id])),
    [],
  );

  const writeView = (next: ReturnType<typeof loadLiveView>) => {
    setView(next);
    saveLiveView(next);
  };
  const gamesView: GamesView = { group: view.group, density: view.density, mineFirst: view.mineFirst };
  const isCollapsed = (id: LiveSectionId | typeof SUMMARY_SECTION) =>
    collapsed[id] ?? (id === 'missed' && MISSED_COLLAPSED_BY_DEFAULT.desktop);
  const toggleSection = (id: LiveSectionId | typeof SUMMARY_SECTION) => {
    const next = !isCollapsed(id);
    setCollapsed((cur) => ({ ...cur, [id]: next }));
    saveCollapsed(id, next);
  };
  const jump = (id: string) => {
    const rm =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: rm ? 'auto' : 'smooth' });
  };
  const sheetChannel = sheet
    ? (channels.find((ch) => (sheet.broadcasts ?? []).some((name) => name === ch.name)) ?? null)
    : null;

  // The sheet opens on a game and then follows it on the board: its score, status and start option.
  const sheetNow = sheet ? (games.find((g) => g.id === sheet.id) ?? sheet) : null;
  const sheetOpen = sheet != null && playing.some((t) => t.gameId === sheet.id);
  const sheetBracket = sheetNow && onBracket ? bracketOf(brackets, sheetNow) : undefined;

  const sportBoard = slate(games, { ...active, conf: 'all', status: 'all' }, favorites, now);
  const order = later ? LIVE_SECTION_ORDER : LIVE_SECTION_ORDER.slice(0, LIVE_SECTIONS_FIRST);
  /** After the hero, each section comes in a little after the one before. */
  const turn = (id: LiveSectionId) => order.indexOf(id) + 1;
  // One part of the day: its button is in the section's header (`DayLists`).
  const oneList = todayLists.length === 1 ? todayLists[0] : undefined;
  // Its count is said here too, once there are more cards than the row has room for.
  const todayNote =
    oneList && oneList.games.length > TODAY_ROW
      ? `${RECOMMENDED_TODAY.note} ${dayListCount(oneList)}`
      : RECOMMENDED_TODAY.note;
  const sections: Record<LiveSectionId, ReactNode> = {
    multiview:
      playing.length === 0 ? null : (
        <Section
          key="multiview"
          id="sec-multiview"
          headingId="home-mv-t"
          title="On the multiview"
          tone="primary"
          collapsed={isCollapsed('multiview')}
          onToggle={() => toggleSection('multiview')}
          index={turn('multiview')}
        >
          <OnMultiview games={games} playing={playing} onWatch={onWatch} />
        </Section>
      ),
    channels: (
      <Section
        key="channels"
        id="sec-channels"
        headingId="home-ch-t"
        title="Channels"
        tone="primary"
        note={
          channels.length === 0
            ? undefined
            : `${channels.length} ${channels.length === 1 ? 'channel' : 'channels'}`
        }
        collapsed={isCollapsed('channels')}
        onToggle={() => toggleSection('channels')}
        index={turn('channels')}
      >
        {channels.length === 0 ? (
          <p className="card-note">Save an add-on in Settings › Sources. Its channels are listed here.</p>
        ) : (
          <Channels
            rows={rows}
            pinned={pinned}
            pinnedOnly={pinnedOnly}
            pendingId={pendingId}
            finalEmpty={active.status === 'final'}
            onPin={(key) =>
              setPinned((cur) => {
                const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
                savePinned(next);
                return next;
              })
            }
            onPinnedOnly={setPinnedOnly}
            inGrid={channelInGrid}
            onWatch={(ch) => onWatchChannel?.(ch)}
            onMultiview={onToggleChannel}
            onOpen={setSheet}
          />
        )}
      </Section>
    ),
    headlines:
      hero && newsOnLive ? (
        <section
          key="headlines"
          className="live-sec"
          aria-labelledby="home-hl-t"
          style={enterAt(turn('headlines'))}
        >
          <div className="live-sec-h">
            <div className="live-sec-t">
              <h2 id="home-hl-t">Headlines</h2>
            </div>
            <div className="live-sec-a">
              <button type="button" className="fbtn sm" onClick={() => onMoments?.()}>
                {MOMENTS_TEXT.open}
              </button>
              <button type="button" className="fbtn sm" onClick={() => onAllNews?.()}>
                All news <span aria-hidden="true">›</span>
              </button>
            </div>
          </div>
          <Headlines
            cards={news}
            count={3}
            variant="lane"
            now={newsAt ?? now}
            header={false}
            onOpen={(id) => onOpenNews?.(id)}
            onAll={() => onAllNews?.()}
          />
        </section>
      ) : null,
    teams:
      searching && favorites.length > 0 && !shownGames.some((g) => isFavoriteGame(g, favorites)) ? null : (
        <Section
          key="teams"
          id="sec-teams"
          headingId="home-fav-t"
          title="Your teams"
          tone="primary"
          note="starred"
          collapsed={isCollapsed('teams')}
          onToggle={() => toggleSection('teams')}
          index={turn('teams')}
        >
          <YourTeams
            favorites={favorites}
            games={shownGames}
            tiles={playing}
            pendingId={pendingId}
            selected={selected}
            now={now}
            onPlay={play1}
            onGoWatch={onWatch}
            onToggleSelect={toggle}
            onToggleTeam={onToggleTeam}
            onOpen={setSheet}
            startAdds={startAdds}
          />
        </Section>
      ),
    today:
      todayLists.length === 0 ? null : (
        <Section
          key="today"
          id="sec-today"
          headingId="home-today-t"
          title={RECOMMENDED_TODAY.title}
          note={todayNote}
          actions={
            oneList && follow && onFollow ? (
              <FollowActions
                scope={{ list: oneList.id, sport: active.sport, conf: active.conf }}
                title={oneList.title}
                follow={follow}
                onWatch={onFollow}
                onGoWatch={onWatch}
              />
            ) : null
          }
          collapsed={isCollapsed('today')}
          onToggle={() => toggleSection('today')}
          index={turn('today')}
        >
          <DayLists
            lists={todayLists}
            favorites={favorites}
            tiles={playing}
            pendingId={pendingId}
            selected={selected}
            now={now}
            onPlay={play1}
            onGoWatch={onWatch}
            onToggleSelect={toggle}
            onToggleTeam={onToggleTeam}
            onOpen={setSheet}
            startAdds={startAdds}
            follow={follow}
            sport={active.sport}
            conf={active.conf}
            onFollow={onFollow}
          />
        </Section>
      ),
    clips:
      clipStrip === 'hidden' ? null : (
        <Section
          key="clips"
          id="sec-clips"
          headingId="home-clips-t"
          title={CLIP_TEXT.title}
          note={clipStrip === 'list' ? CLIP_TEXT.note : undefined}
          collapsed={isCollapsed('clips')}
          onToggle={() => toggleSection('clips')}
          index={turn('clips')}
        >
          <Clips
            strip={clipStrip}
            clips={clips}
            games={games}
            now={newsAt ?? now}
            onPlay={(id) => onPlayClip?.(id)}
            onSettings={() => onClipSettings?.()}
            favorites={favorites}
            wallIds={wallIds}
          />
        </Section>
      ),
    missed:
      moments.length === 0 || !momentActions ? null : (
        <Section
          key="missed"
          id="sec-missed"
          headingId="home-missed-t"
          title={MOMENTS_TEXT.missed}
          note={momentsNote(moments, newsAt ?? now)}
          actions={
            <button type="button" className="fbtn sm" onClick={() => onMoments?.()}>
              {MOMENTS_TEXT.all} <span aria-hidden="true">›</span>
            </button>
          }
          collapsed={isCollapsed('missed')}
          onToggle={() => toggleSection('missed')}
          index={turn('missed')}
        >
          <MomentList moments={moments} limit={MOMENTS_SHOWN.live} actions={momentActions} />
        </Section>
      ),
    games: (
      <Section
        key="games"
        id="sec-games"
        headingId="home-all-t"
        title="All games"
        collapsed={isCollapsed('games')}
        onToggle={() => toggleSection('games')}
        index={turn('games')}
      >
        <GamesList
          games={listed}
          view={gamesView}
          favorites={favorites}
          sport={sport}
          now={now}
          tiles={playing}
          selected={selected}
          pendingId={pendingId}
          expanded={expanded}
          onView={(next) => writeView({ ...view, ...next, sport })}
          onToggleExpand={(key) =>
            setExpanded((cur) => {
              const n = new Set(cur);
              if (n.has(key)) n.delete(key);
              else n.add(key);
              return n;
            })
          }
          onPlay={play1}
          onToggleSelect={toggle}
          onGoWatch={onWatch}
          onToggleTeam={onToggleTeam}
          onOpen={setSheet}
          startAdds={startAdds}
          manyDays={hasManyDays(games, now)}
          filtered={gamesFiltered}
          onClear={() => {
            setQuery('');
            writeView({ ...view, sport: 'all', status: 'all', conf: 'all' });
          }}
        />
      </Section>
    ),
  };

  // The cards' menus (right-click, the ContextMenu key, hold A) open over the page.
  const page = (
    <main id="stage" ref={mainRef} className="home fl-home" aria-label="Scoreboard">
      <LiveHead
        live={summary.live}
        later={counts.later}
        onMultiview={playing.length}
        extra={extra}
        mode={mode}
      />
      <FilterBar
        barRef={barRef}
        stuck={barStuck}
        chips={chips}
        filters={active}
        counts={counts}
        conferences={confChips(sportBoard, sport)}
        today={todayLists.length > 0}
        clips={clipStrip !== 'hidden'}
        teams={sections.teams != null}
        whole={later}
        search={<LiveSearch query={query} onQuery={setQuery} />}
        bracket={brackets.map((b) => (
          <button key={b.id} type="button" className="fbar-bracket" onClick={() => onBracket?.(b.id)}>
            <b>{BRACKET_TEXT.entry(b.short)}</b> {bracketLine(b)} <span aria-hidden="true">›</span>
          </button>
        ))}
        onBrackets={onPlayoffs && (() => onPlayoffs(firstPlayoffs(active.sport, brackets)))}
        onChange={(next) => writeView({ ...view, ...next })}
        onJump={jump}
      />
      {searching && base.length === 0 ? (
        <p className="empty-note" role="status">
          {LIVE_SEARCH.empty}
          <button type="button" className="fbtn sm" onClick={() => setQuery('')}>
            {LIVE_SEARCH.clear}
          </button>
        </p>
      ) : null}
      {hero ? (
        <div className="st-top" data-card-tone="primary" style={enterAt(0)}>
          <div className="hero-card">
            <Hero
              pick={hero}
              pending={pendingId === hero.game.id}
              selected={selected.has(hero.game.id)}
              onPlay={play1}
              onWatch={onWatch}
              onToggleSelect={toggle}
              favorites={favorites}
              onToggleTeam={onToggleTeam}
              onOpen={setSheet}
              records={detail?.matchup?.records}
              place={hero.game.fightCard?.venue ?? stadiumPlace(detail)}
              atStart={startAdds?.option(hero.game, hero.tile != null) ?? null}
              now={now}
            />
            <div
              className="hero-more-clip"
              data-open={numbersOpen ? '' : undefined}
              aria-hidden={!numbersOpen}
              inert={!numbersOpen}
            >
              <HeroNumbers
                game={hero.game}
                detail={heroAsks(hero.game) ? detail : null}
                headlines={news}
                onOpen={() => setSheet(hero.game)}
              />
            </div>
            <button
              type="button"
              className="hero-tab"
              aria-expanded={numbersOpen}
              aria-controls={HERO_NUMBERS_ID}
              onClick={toggleNumbers}
            >
              <span>{numbersWord(hero.game)}</span>
              <span className="hero-tab-grip" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            </button>
          </div>
        </div>
      ) : (
        newsOnLive && (
          <Headlines
            cards={news}
            count={6}
            variant="lane"
            layout="grid"
            now={newsAt ?? now}
            onOpen={(id) => onOpenNews?.(id)}
            onAll={() => onAllNews?.()}
          />
        )
      )}
      {daySummary ? (
        <Section
          id="sec-summary"
          headingId="home-summary-t"
          title={SUMMARY_TEXT.title}
          tone="primary"
          note={summaryNote(daySummary, newsAt ?? now)}
          actions={
            <button type="button" className="fbtn sm" onClick={() => onMoments?.()}>
              {MOMENTS_TEXT.all} <span aria-hidden="true">›</span>
            </button>
          }
          collapsed={isCollapsed(SUMMARY_SECTION)}
          onToggle={() => toggleSection(SUMMARY_SECTION)}
          index={0}
        >
          <DaySummaryParts summary={daySummary} actions={momentActions} />
        </Section>
      ) : null}
      {order.map((id) => sections[id])}
      {chosen.length > 0 && (
        // A controller presses it with the triggers, never with the D-pad (`padSkip`).
        <div className="tray home-pick" role="region" aria-label="Selected games" {...padSkip}>
          <p>{chosen.length} selected</p>
          <ul>
            {chosen.map((g) => (
              <li key={g.id}>
                <button type="button" onClick={() => toggle(g)} aria-label={`Remove ${matchName(g)}`}>
                  <TeamLogo team={g.away} size={18} />
                  {matchup(g)}
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="fbtn sm pri"
            disabled={pendingId != null}
            onClick={() => onPlay(chosen)}
            {...{ [PAD_TRIGGER]: 'volumeDown' }}
            data-pad-label="Add to multiview"
          >
            {triggers && (
              <kbd className="pad-trig" aria-hidden="true">
                {triggers.add}
              </kbd>
            )}
            Add to multiview
          </button>
          <button
            type="button"
            className="fbtn sm"
            onClick={() => setPicked([])}
            {...{ [PAD_TRIGGER]: 'volumeUp' }}
            data-pad-label="Clear"
          >
            {triggers && (
              <kbd className="pad-trig" aria-hidden="true">
                {triggers.clear}
              </kbd>
            )}
            Clear
          </button>
        </div>
      )}
      {sheetNow ? (
        <GameSheet
          key={sheetNow.id}
          game={sheetNow}
          watching={sheetOpen}
          pending={pendingId === sheetNow.id}
          channel={sheetChannel}
          pinned={sheetChannel != null && pinned.includes(channelKey(sheetChannel))}
          scores={scores}
          atStart={startAdds?.option(sheetNow, sheetOpen) ?? null}
          atStartNote={sheetOpen ? null : (startAdds?.note(sheetNow.id) ?? null)}
          bridge={bridge}
          detailRev={detailRev}
          held={sheetNow.id === hero?.game.id ? detail : null}
          headlines={news}
          favorites={favorites}
          onToggleTeam={onToggleTeam}
          now={now}
          bar={pageBar}
          dynamicBackground={dynamicBackground}
          onClose={() => setSheet(null)}
          onPlay={play1}
          onGoWatch={onWatch}
          onBracket={sheetBracket ? () => onBracket?.(sheetBracket.id, sheetNow.id) : null}
          onPin={
            sheetChannel
              ? () =>
                  setPinned((cur) => {
                    const key = channelKey(sheetChannel);
                    const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
                    savePinned(next);
                    return next;
                  })
              : null
          }
        />
      ) : null}
    </main>
  );
  return (
    <>
      {dynamicBackground && <Floodlights />}
      <ItemMenuHost>{page}</ItemMenuHost>
    </>
  );
}
