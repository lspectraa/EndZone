import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { LiveSearch } from '../../components/live/LiveSearch';
import { DaySummaryParts } from '../../components/moments/DaySummary';
import { MomentList } from '../../components/moments/MomentList';
import type { Bridge } from '../../bridge';
import { Floodlights } from '../../components/Floodlights';
import { statusWord } from '../../components/live/bits';
import { channelRows } from '../../components/live/ChannelGrid';
import { HeadlineRows } from '../../components/news/HeadlineRows';
import { CardSummary } from '../../components/live/FightCard';
import { MatchupSummary } from '../../components/live/MatchupSections';
import { SituationBar } from '../../components/SituationBar';
import { ChampTag, FavTag } from '../../components/live/GameTags';
import { numbersWord } from '../../lib/heroNumbers';
import { MarqueeArt } from '../../components/live/MarqueeArt';
import { BACK, useBackLayer } from '../../lib/backStack';
import { dayLists } from '../../lib/dayLists';
import { favoriteSides, type FavoriteTeam } from '../../lib/favorites';
import { hasManyDays } from '../../lib/groupGames';
import { bracketLine, bracketOf, BRACKET_TEXT, NO_BRACKETS } from '../../lib/bracket';
import { firstPlayoffs } from '../../lib/playoffs';
import type { StartAdds } from '../../lib/useAddAtStart';
import { clipStrip } from '../../lib/clips';
import { liveSummary } from '../../lib/hero';
import { cardSlot, recordsNow, sidesNow } from '../../lib/fightCard';
import { dateText, gameName, matchup, wpPercents } from '../../lib/format';
import { DAY_LIST_CAP, HERO_KICKERS } from '../../lib/liveConfig';
import {
  confChips,
  isFavoriteGame,
  LIVE_SEARCH,
  searchGames,
  slate,
  statusCounts,
  statusOf,
  withStatus,
  type LiveFilters,
} from '../../lib/liveFilters';
import {
  loadCollapsed,
  loadLiveView,
  loadPinned,
  PHONE_VIEW_DEFAULTS,
  saveCollapsed,
  saveLiveView,
  savePinned,
} from '../../lib/livePrefs';
import { ageClock } from '../../lib/pageClock';
import { gameReason, inRankOrder } from '../../lib/recommend';
import { startParts } from '../../lib/matchup';
import { summaryNote, SUMMARY_TEXT } from '../../lib/daySummary';
import { MOMENTS_SHOWN, MOMENTS_TEXT, NO_MOMENTS } from '../../lib/moments';
import { visibleTabs } from '../../lib/sportTabs';
import { themeFor } from '../../lib/sportTheme';
import { finalText, leagueTag } from '../../lib/thumb/copy';
import { PHONE_BOARD, PHONE_BOARD_MARKS } from '../../lib/thumb/sizes';
import { steady } from '../../lib/steady';
import { useGameDetail } from '../../lib/useGameDetail';
import { useLater } from '../../lib/useLater';
import { useSwept } from '../../lib/useSwept';
import { shallowEqual, useSameList } from '../../lib/useStable';
import type { GameDetail, GameView, LinearChannel, Settings, Sport, UiSnapshot } from '../../types';
import { LivePill, OnScreenBar, PageChrome, PageDock, SectionHead, SettingsButton, TopBar } from '../chrome';
import { PhoneGameSheet } from '../GameSheet';
import { DirectorQueue } from '../stage';
import { WinBar } from '../WinBar';
import { Icon } from '../parts';
import { LIVE_HEADLINES } from '../lib/boardSnap';
import { newLivePlace, type LivePlace } from '../lib/livePlace';
import { topEvent } from '../lib/scene';
import { breakClock, downLine, gameFor, isCommercial, selectable, tileName } from '../lib/view';
import { GameMore, MoreButton, WatchButton, type LiveActions, type LiveCtx } from './GameCard';
import {
  FilterSheet,
  GamesRail,
  PhoneAllGames,
  PhoneChannels,
  PhoneClips,
  PhoneDayLists,
  PhoneSomeGames,
  PhoneYourTeams,
  SportRail,
  type PhoneFollow,
} from './LiveBoard';

const Headlines = steady(HeadlineRows);
const Clips = steady(PhoneClips);
const Channels = steady(PhoneChannels);
const NO_CHANNELS: LinearChannel[] = [];
/** The hero's numbers, among the saved collapse choices. */
const NUMBERS = 'numbers';

/**
 * Live: the featured game, your teams, the headlines, the day's best games, and the rest under them. The app keeps
 * `snap` and the other props the same for as long as nothing here would change (`useBoardSnap`,
 * `steady`), so most seconds do not draw it (ez-039).
 */
export function Home({
  snap,
  settings,
  shown,
  sourceCount,
  finding,
  place,
  onMultiview,
  onSources,
  onSettings,
  onRetry,
  suppressNotice = false,
  onTile,
  onPlay,
  onAdd,
  onFind,
  onSwitchStream,
  onOpenNews,
  onAllNews,
  onPlayClip,
  onClipSettings,
  bridge = null,
  channels = NO_CHANNELS,
  slotScores = new Map(),
  onAddMany,
  room = Infinity,
  onFull,
  onToggleTeam,
  onWatchChannel,
  channelInGrid,
  onToggleChannel,
  onRemoveTile,
  onQueuePick,
  onDataSettings,
  onMoments,
  onBracket,
  onPlayoffs,
  startAdds = null,
  follow = null,
  still = false,
}: {
  snap: UiSnapshot;
  settings: Settings;
  shown: number[];
  sourceCount: number;
  /** Games and channels whose stream is being found. */
  finding: ReadonlySet<string>;
  /** Kept by the app while another screen covers this one. */
  place?: RefObject<LivePlace>;
  onMultiview: () => void;
  onSources: () => void;
  onSettings: () => void;
  onRetry: () => void;
  /** The can't-connect notice is dismissed; other notices still show. */
  suppressNotice?: boolean;
  /** The phone's battery saver is on: the dynamic background keeps still. */
  still?: boolean;
  /** Watch this tile on the Multiview tab. */
  onTile: (tile: number) => void;
  /** Find a stream for the game and watch it. */
  onPlay: (g: GameView) => void;
  /** Put a tile on screen and stay on Live. */
  onAdd: (tile: number) => void;
  /** Find a stream for the game, put it on screen and stay on Live. */
  onFind: (g: GameView) => void;
  /** Look for another stream of the game on this tile. */
  onSwitchStream?: (tile: number) => void;
  onOpenNews?: (id: string) => void;
  onAllNews?: () => void;
  onPlayClip?: (id: string) => void;
  /** Settings › News & clips. */
  onClipSettings?: () => void;
  bridge?: Bridge | null;
  /** Linear networks from a saved add-on (Channels). */
  channels?: LinearChannel[];
  /** Slot scores for the director's queue. */
  slotScores?: Map<number, number>;
  /** "N selected → Add to multiview". */
  onAddMany?: (games: GameView[]) => void;
  /** How many games a batch can add without one pick replacing another (`batchRoom`). */
  room?: number;
  /** A pick past `room` was refused. */
  onFull?: (room: number) => void;
  onToggleTeam?: (team: FavoriteTeam) => void;
  onWatchChannel?: (ch: LinearChannel) => void;
  /** This channel is on screen in the multiview (ez-030). */
  channelInGrid?: (ch: LinearChannel) => boolean;
  /** Put a channel on screen without leaving Live, or take it off. */
  onToggleChannel?: (ch: LinearChannel) => void;
  onRemoveTile?: (tile: number) => void;
  onQueuePick?: (tile: number) => void;
  /** The data banner's Open settings (Settings › Data). */
  onDataSettings?: () => void;
  /** Catch me up: the Moments timeline (ez-056). */
  onMoments?: () => void;
  /** Opens a playoff bracket (ez-090). `from` is the game whose page it was opened from. */
  onBracket?: (id: string, from?: string) => void;
  /** Opens a league's playoffs, from the rail of sports (ez-091). */
  onPlayoffs?: (sport: Sport) => void;
  /** Add at game start (ez-020): the choice for each game that has not started. */
  startAdds?: StartAdds | null;
  /** Watch a Recommended today list in the multiview (ez-027). */
  follow?: PhoneFollow | null;
}) {
  const pageRef = useRef<HTMLDivElement>(null);
  const ownPlace = useRef<LivePlace>(newLivePlace());
  const at = place ?? ownPlace;
  const [allGames, setAllGames] = useState(at.current.games);
  const openGames = (on: boolean) => {
    if (on) at.current.scroll.games = 0;
    at.current.games = on;
    setAllGames(on);
  };
  useBackLayer(allGames, () => openGames(false), BACK.allGames);
  /** What is under the window. Coming back to a page that was scrolled needs all of it at once. */
  const later = useLater(allGames || at.current.scroll.live > 0);
  // Each view goes back to where it was scrolled.
  useLayoutEffect(() => {
    const page = pageRef.current?.closest<HTMLElement>('.m-page');
    if (!page) return;
    const key = allGames ? 'games' : 'live';
    const { scroll } = at.current;
    page.scrollTop = scroll[key];
    const keep = () => (scroll[key] = page.scrollTop);
    page.addEventListener('scroll', keep, { passive: true });
    return () => page.removeEventListener('scroll', keep);
  }, [allGames, at]);

  const sum = liveSummary(snap.games);
  const ft = snap.tiles.find((t) => t.index === snap.featured);
  const fg = gameFor(snap, ft);
  const [query, setQuery] = useState('');
  const searching = query.trim().length > 0;
  // Search narrows the hero too: a featured stream that does not match stays off the card (ez-062).
  const found = searching ? searchGames(snap.games, query) : snap.games;
  const hero = topEvent(searching ? { ...snap, games: found, tiles: [] } : snap);
  const ds = suppressNotice ? null : snap.dataStatus;
  // ---- filters and the slate (shared rules with the desktop Live page: lib/liveFilters) ----
  const [view, setView] = useState(() => loadLiveView('cards', PHONE_VIEW_DEFAULTS));
  const [pinned, setPinned] = useState(loadPinned);
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [sheet, setSheet] = useState<string | null>(null);
  const [more, setMore] = useState<string | null>(null);
  const [filtering, setFiltering] = useState(false);
  const sheetGame = sheet ? snap.games.find((g) => g.id === sheet) : undefined;
  const sheetBracket = sheetGame && onBracket ? bracketOf(snap.brackets, sheetGame) : undefined;
  const moreGame = more ? snap.games.find((g) => g.id === more) : undefined;
  useBackLayer(sheetGame != null, () => setSheet(null), BACK.gameSheet);
  useBackLayer(moreGame != null, () => setMore(null), BACK.gameSheet);
  useBackLayer(filtering, () => setFiltering(false), BACK.gameSheet);
  // Its numbers are open for a game still to start, else a press away. The choice is kept (ez-067).
  const [numbers, setNumbers] = useState(() => loadCollapsed()[NUMBERS]);
  const numbersOpen = hero != null && !(numbers ?? hero.status !== 'scheduled');
  const toggleNumbers = () => {
    setNumbers(numbersOpen);
    saveCollapsed(NUMBERS, numbersOpen);
  };
  // The hero asks only for a game still to start; once it is on, the card is the score (ez-023).
  // The sheet has a summary of its own, so the hero waits while it is open.
  const heroNext = numbersOpen && hero.status === 'scheduled' ? hero.id : null;
  const heroDetail = useGameDetail(bridge, heroNext, snap.detailRev ?? 0, sheetGame != null || allGames);
  const favorites = settings.favoriteTeams;
  const now = snap.now;
  const tabs = visibleTabs(snap.games, now);
  const sport = tabs.includes(view.sport) ? view.sport : 'all';
  const active: LiveFilters = { sport, status: view.status, conf: view.conf };
  const board = slate(snap.games, active, favorites, now);
  const base = searchGames(board, query);
  const sportBoard = slate(snap.games, { ...active, conf: 'all', status: 'all' }, favorites, now);
  // The status list is All games' own (its rail). The sport and the conference apply to both views.
  const listed = withStatus(base, active.status);
  const todayLists = dayLists(base, now, DAY_LIST_CAP.phone, favorites);
  const strip = clipStrip({
    clips: snap.clips,
    mode: snap.mode,
    sources: settings.clipSources,
  });
  const narrowed = active.sport !== 'all' || active.conf !== 'all' || searching;
  const rows = useSameList(channelRows(channels, base, 'all', narrowed, pinned, pinnedOnly), shallowEqual);
  const filtered = narrowed || active.status !== 'all';
  const manyDays = (allGames || filtering) && hasManyDays(snap.games, now);
  const writeView = (next: typeof view) => {
    setView(next);
    saveLiveView(next);
  };
  const onChange = (next: LiveFilters) => writeView({ ...view, ...next });
  const onClear = () => {
    setQuery('');
    writeView({ ...view, sport: 'all', status: 'all', conf: 'all' });
  };
  // A pick that went on screen (or stopped being in play) leaves the selection.
  const chosen = snap.games.filter((g) => picked.includes(g.id) && selectable(g, { snap, shown }));
  // No more picks than free screens: a later pick would replace an earlier one (2026-12-12 E3).
  const full = chosen.length >= room;
  const toggle = (g: GameView) => {
    if (picked.includes(g.id)) setPicked((cur) => cur.filter((id) => id !== g.id));
    else if (full) onFull?.(room);
    else setPicked((cur) => [...cur, g.id]);
  };
  const { tiles, moments = NO_MOMENTS, daySummary, brackets = NO_BRACKETS } = snap;
  const isOpen = useCallback((g: GameView) => tiles.some((t) => t.gameId === g.id && t.source), [tiles]);
  // The cards read these while they draw, so they are new only when an answer can be.
  const atStart = useCallback((g: GameView) => startAdds?.option(g, isOpen(g)) ?? null, [startAdds, isOpen]);
  const selected = useMemo(() => new Set(picked), [picked]);
  const actions = useMemo<LiveActions>(
    () => ({
      onOpenTile: onTile,
      onPlay,
      onDetails: (g) => setSheet(g.id),
      onMore: (g) => setMore(g.id),
    }),
    [onTile, onPlay],
  );
  const ctx: LiveCtx = {
    snap,
    shown,
    finding,
    selected,
    favorites,
    atStart,
    a: actions,
  };
  const playing = tiles.filter((t) => t.source);
  const wallIds = useSameList(playing.flatMap((t) => (t.gameId ? [t.gameId] : [])));
  const someGames = inRankOrder(base);

  return (
    <div ref={pageRef} className="m-page-in m-home" data-view={allGames ? 'games' : 'live'}>
      {settings.dynamicBackground && <Floodlights />}
      <PageChrome>
        <TopBar>
          <LivePill count={sum.live} />
          <SettingsButton onClick={onSettings} />
        </TopBar>
        {!allGames && (
          <h1 className="m-landtitle" id="m-home-t">
            Live
          </h1>
        )}
        {allGames ? (
          <GamesRail
            filters={active}
            onChange={onChange}
            onBack={() => openGames(false)}
            onFilters={() => setFiltering(true)}
          />
        ) : (
          <SportRail
            tabs={tabs}
            filters={active}
            onChange={onChange}
            onFilters={() => setFiltering(true)}
            onBrackets={onPlayoffs && (() => onPlayoffs(firstPlayoffs(active.sport, brackets)))}
          />
        )}
        <LiveSearch query={query} onQuery={setQuery} className="m-live-search" />
      </PageChrome>
      {ds && (
        <div className={`m-status ${ds.severity}`} role="status">
          <b>{ds.title}</b>
          <span>{ds.message}</span>
          {(ds.actions.includes('retry_now') || ds.actions.includes('open_settings')) && (
            <span className="m-row2">
              {ds.actions.includes('open_settings') && (
                <button type="button" className="m-btn xs" onClick={() => (onDataSettings ?? onSettings)()}>
                  Open settings
                </button>
              )}
              {ds.actions.includes('retry_now') && (
                <button type="button" className="m-btn xs" onClick={onRetry}>
                  Retry now
                </button>
              )}
            </span>
          )}
        </div>
      )}
      {allGames ? (
        <PhoneAllGames
          games={listed}
          view={{ group: view.group, density: view.density, mineFirst: view.mineFirst }}
          sport={sport}
          expanded={expanded}
          filtered={filtered}
          manyDays={manyDays}
          c={ctx}
          onExpand={(key) =>
            setExpanded((cur) => {
              const n = new Set(cur);
              if (n.has(key)) n.delete(key);
              else n.add(key);
              return n;
            })
          }
          onClear={onClear}
        />
      ) : (
        <>
          <div className="m-lead">
            {hero && (
              <HeroTray
                g={hero}
                c={ctx}
                detail={heroDetail}
                numbers={{ open: numbersOpen, toggle: toggleNumbers }}
              />
            )}
            <div className="m-lead-b">
              {daySummary && (
                <section className="m-lsec" id="m-sec-summary" aria-labelledby="m-summary-h">
                  <SectionHead
                    id="m-summary-h"
                    title={SUMMARY_TEXT.title}
                    note={summaryNote(daySummary, snap.now)}
                    action={onMoments && { label: MOMENTS_TEXT.open, onClick: onMoments }}
                    actionButton
                  />
                  <DaySummaryParts summary={daySummary} />
                </section>
              )}
              {!searching &&
                brackets.map((b) => (
                  <section key={b.id} className="m-lsec" aria-labelledby={`m-bracket-${b.id}-h`}>
                    <SectionHead
                      id={`m-bracket-${b.id}-h`}
                      title={BRACKET_TEXT.entry(b.short)}
                      note={bracketLine(b)}
                      action={{
                        label: BRACKET_TEXT.entryOpen,
                        name: BRACKET_TEXT.entryName,
                        onClick: () => onBracket?.(b.id),
                      }}
                      actionButton
                    />
                  </section>
                ))}
              {(!searching || found.some((g) => isFavoriteGame(g, favorites))) && (
                <PhoneYourTeams games={found} c={ctx} />
              )}
              {settings.newsOnLive && (
                <Headlines
                  cards={snap.news}
                  count={LIVE_HEADLINES}
                  variant="phone"
                  now={ageClock(snap.news.slice(0, LIVE_HEADLINES), now)}
                  layout="list"
                  onOpen={(id) => onOpenNews?.(id)}
                  onAll={() => onAllNews?.()}
                />
              )}
              {todayLists.length > 0 ? (
                <PhoneDayLists
                  lists={later ? todayLists : favorites.length > 0 ? [] : todayLists.slice(0, 1)}
                  c={ctx}
                  follow={follow}
                  chips={{ sport: active.sport, conf: active.conf }}
                  onAllGames={() => openGames(true)}
                />
              ) : (
                <PhoneSomeGames games={someGames} c={ctx} onAllGames={() => openGames(true)} />
              )}
            </div>
          </div>
          {base.length === 0 && (
            <div className="m-lnote">
              <p>
                {searching
                  ? LIVE_SEARCH.empty
                  : narrowed
                    ? 'No games match these filters.'
                    : 'Nothing is on in the data feed right now.'}
              </p>
              {narrowed && (
                <button type="button" className="m-btn sm" onClick={onClear}>
                  {searching && active.sport === 'all' && active.conf === 'all'
                    ? LIVE_SEARCH.clear
                    : 'Clear filters'}
                </button>
              )}
            </div>
          )}
          {later && (
            <>
              {sourceCount === 0 && snap.mode !== 'demo' && (
                <div className="m-empty-card">
                  <b>No streams yet</b>
                  <p>EndZone ships with no sources. Add your own streams, add-ons or a tuner.</p>
                  <button type="button" className="m-btn sm" onClick={onSources}>
                    <Icon name="plug" />
                    Sources
                  </button>
                </div>
              )}
              {onMoments && moments.length > 0 && (
                <section className="m-lsec" id="m-sec-missed" aria-labelledby="m-missed-h">
                  <SectionHead
                    id="m-missed-h"
                    title={MOMENTS_TEXT.missed}
                    note={moments.length}
                    action={{ label: MOMENTS_TEXT.open, onClick: onMoments }}
                    actionButton
                  />
                  <MomentList moments={moments} limit={MOMENTS_SHOWN.phone} />
                </section>
              )}
              <Clips
                strip={strip}
                clips={snap.clips}
                games={snap.games}
                now={ageClock(snap.clips, now)}
                onPlay={(id) => onPlayClip?.(id)}
                onSettings={() => onClipSettings?.()}
                favorites={favorites}
                wallIds={wallIds}
              />
              {snap.scores.length > 0 && (
                <div className="m-lqueue">
                  <DirectorQueue
                    snap={snap}
                    rows={snap.scores}
                    shown={shown}
                    slotScores={slotScores}
                    onPick={(tile) => onQueuePick?.(tile)}
                  />
                </div>
              )}
              <Channels
                channels={channels}
                rows={rows}
                pinned={pinned}
                pinnedOnly={pinnedOnly}
                finding={finding}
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
                onDetails={(g) => setSheet(g.id)}
                onSources={onSources}
              />
            </>
          )}
        </>
      )}
      {chosen.length > 0 ? (
        <PageDock label="Selected games">
          <div className="m-mvbar pick">
            <span className="m-mvbar-t">
              <b>{chosen.length}</b>
              <span>selected</span>
            </span>
            <button type="button" className="m-linkb" onClick={() => setPicked([])}>
              Clear
            </button>
            <button
              type="button"
              className="m-mvbar-o"
              disabled={finding.size > 0}
              onClick={() => {
                onAddMany?.(chosen);
                setPicked([]);
              }}
            >
              Add to multiview
            </button>
          </div>
        </PageDock>
      ) : shown.length > 0 ? (
        <OnScreenBar count={shown.length} program={ft ? tileName(ft, fg) : null} onOpen={onMultiview} />
      ) : null}
      {filtering && (
        <FilterSheet
          tabs={tabs}
          filters={active}
          counts={statusCounts(base)}
          conferences={confChips(sportBoard, sport)}
          games={listed}
          manyDays={manyDays}
          view={{ group: view.group, density: view.density, mineFirst: view.mineFirst }}
          filtered={filtered}
          onChange={onChange}
          onView={(next) => writeView({ ...view, ...next, sport })}
          onClear={onClear}
          onClose={() => setFiltering(false)}
        />
      )}
      {moreGame && (
        <GameMore
          g={moreGame}
          c={ctx}
          full={full}
          onSwitch={(tile) => onSwitchStream?.(tile)}
          onAdd={onAdd}
          onRemove={(tile) => onRemoveTile?.(tile)}
          onFind={onFind}
          onSelect={toggle}
          onToggleTeam={onToggleTeam}
          onClose={() => setMore(null)}
        />
      )}
      {sheetGame ? (
        <PhoneGameSheet
          game={sheetGame}
          snap={snap}
          bridge={bridge}
          held={sheetGame.id === heroNext ? heroDetail : null}
          headlines={snap.news}
          favorites={favorites}
          onToggleTeam={onToggleTeam}
          action={
            // This page is the box score, and it has its own Add at game start.
            statusOf(sheetGame) === 'final' ? null : <WatchButton g={sheetGame} c={ctx} wide start={false} />
          }
          atStart={atStart(sheetGame)}
          atStartNote={isOpen(sheetGame) ? null : (startAdds?.note(sheetGame.id) ?? null)}
          onBracket={sheetBracket ? () => onBracket?.(sheetBracket.id, sheetGame.id) : null}
          dynamicBackground={settings.dynamicBackground}
          still={still}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </div>
  );
}

const WEEKDAY: Intl.DateTimeFormatOptions = { weekday: 'short' };

/** "NCAAF · Sat", or the league alone when the feed has no start time. */
function leagueDay(g: GameView): string {
  const day = g.startsAt == null ? null : dateText(WEEKDAY, g.startsAt);
  return [leagueTag(g, true), day].filter(Boolean).join(' · ');
}

/** The hero's numbers, for the button in its header that opens them. */
const NUMBERS_ID = 'm-hero-numbers';

/**
 * The featured game in its own tray (ez-067): the names and the score over its artwork, and its one
 * button. A tap on it opens the game page, like a card. Why it leads, the down, the records and the win
 * probability are a press away in the header; before a game starts they are open, with its matchup.
 */
function HeroTray({
  g,
  c,
  detail,
  numbers,
}: {
  g: GameView;
  c: LiveCtx;
  detail: GameDetail | null;
  numbers: { open: boolean; toggle: () => void };
}) {
  const { snap } = c;
  const phase = statusOf(g);
  const upcoming = g.status === 'scheduled';
  const start = upcoming ? startParts(g, snap.now) : null;
  const hide = !!g.scorePending;
  // The caption is about the featured tile's game, which is not always this one.
  const featured = snap.tiles.find((x) => x.index === snap.featured);
  const cap = featured?.gameId === g.id ? snap.caption : null;
  const t = snap.tiles.find((x) => x.gameId === g.id);
  const why = cap?.reasonLabel ?? (phase === 'live' ? gameReason(g) : '');
  const live = g.status === 'in_progress';
  const over = finalText(g);
  const state =
    t && isCommercial(t)
      ? `Break · ${breakClock(t, snap.now)}`
      : live
        ? `${statusWord(g.status)} · ${g.clockLabel}`
        : statusWord(g.status);
  /** An MMA card has its round and clock where the score goes (ez-038). */
  const slot = cardSlot(g);
  const fav = favoriteSides(g, c.favorites);
  const swept = useSwept(g.id);
  const word = numbersWord(g);
  const score = (mine: number, theirs: number) => (
    <b className={!hide && mine < theirs ? 'trail' : undefined}>{hide ? '–' : mine}</b>
  );
  return (
    <section className="m-lsec m-herosec" data-card-tone="primary" aria-labelledby="m-hero-h">
      <SectionHead
        id="m-hero-h"
        title={HERO_KICKERS[phase]}
        action={{
          label: word,
          name: `${word}: ${matchup(g)}`,
          open: numbers.open,
          controls: NUMBERS_ID,
          onClick: numbers.toggle,
        }}
        actionButton
      />
      <article
        key={g.id}
        className={`m-hero billboard sp-${themeFor(g.sport)}${fav !== 'none' ? ' is-fav' : ''}`}
        data-card-tone="primary"
        data-swept={swept ? '' : undefined}
        aria-label={`Featured: ${matchup(g)}`}
      >
        <div className="bb-stage">
          <div className="bb-art">
            <MarqueeArt
              game={g}
              art={PHONE_BOARD}
              marks={PHONE_BOARD_MARKS}
              favorites={c.favorites}
              chrome={false}
            />
          </div>
          <div className="bb-copy">
            <p className="m-hero-top">
              <span className="m-htag league">{leagueDay(g)}</span>
              {/* With a score, "Final" is beside it (ez-092). */}
              {over && !slot ? null : (
                <span className={`m-htag st${live ? ' live' : over ? ' is-over' : ''}`}>{state}</span>
              )}
              <FavTag sides={fav} short />
              {g.champLabel ? <ChampTag label={g.champLabel} /> : null}
            </p>
            <button type="button" className="bb-match" data-fit={fitOf(g)} onClick={() => c.a.onDetails(g)}>
              <span className="sr-only">Details for {matchup(g)}: </span>
              {g.fightCard ? (
                gameName(g)
              ) : (
                <>
                  <span className="bb-line">{g.away.name}</span>{' '}
                  <span className="bb-line">
                    <i>at</i> {g.home.name}
                  </span>
                </>
              )}
            </button>
            {start ? (
              <time className="bb-start" dateTime={new Date(g.startsAt ?? 0).toISOString()}>
                {start.time}
                {start.day ? <small>{start.day}</small> : null}
              </time>
            ) : upcoming ? null : slot ? (
              slot.lead ? (
                <p className="bb-bout" data-over={g.status === 'final' ? '' : undefined}>
                  {slot.lead}
                </p>
              ) : null
            ) : (
              <div className="bb-score">
                {score(g.awayScore, g.homeScore)}
                <span className="bb-dash">–</span>
                {score(g.homeScore, g.awayScore)}
                {over ? <span className="bb-over">{over}</span> : null}
              </div>
            )}
            {cap && <p className="sr-only">{cap.headline}</p>}
          </div>
        </div>
        {numbers.open ? <PhoneNumbers g={g} detail={detail} why={why} /> : null}
        <div className="m-cta">
          <WatchButton g={g} c={c} wide />
          <MoreButton g={g} c={c} />
        </div>
      </article>
    </section>
  );
}

/** Its two lines stay beside the home mark: a long name is set smaller (slashPhone.css). */
function fitOf(g: GameView): 'm' | 's' | undefined {
  const chars = Math.max(g.away.name.length, `at ${g.home.name}`.length);
  return chars > 20 ? 's' : chars > 15 ? 'm' : undefined;
}

/** Why the hero leads, the down, both records and the win probability; before a game its matchup. */
function PhoneNumbers({ g, detail, why }: { g: GameView; detail: GameDetail | null; why: string }) {
  const wp = wpPercents(g);
  const upcoming = g.status === 'scheduled';
  const down = downLine(g);
  const { away, home } = sidesNow(g);
  const records = recordsNow(g) ?? (upcoming ? detail?.matchup?.records.map((r) => r?.overall) : undefined);
  return (
    <div className="m-hero-more" id={NUMBERS_ID}>
      <div className="m-hero-tags">
        {why && <span className="m-pill paper">{why}</span>}
        {g.redZone && !/red zone/i.test(why) && <span className="m-pill red">Red zone</span>}
        {down ? (
          <span className="m-pill">{down}</span>
        ) : upcoming ? null : (
          <SituationBar game={g} mob clock={false} />
        )}
      </div>
      <p className="bb-names">
        {[away, home].map((team, i) => {
          const record = records?.[i];
          return (
            <span key={i === 0 ? 'away' : 'home'}>
              {team.name} {record ? <b className="bb-rec">{record}</b> : null}
            </span>
          );
        })}
      </p>
      {wp && <WinBar g={g} wp={wp} />}
      {!upcoming ? null : g.fightCard ? (
        <CardSummary game={g} phone />
      ) : (
        <MatchupSummary game={g} matchup={detail?.matchup} phone />
      )}
    </div>
  );
}
