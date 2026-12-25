import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { Bridge } from '../../bridge';
import { Backdrop } from '../../components/Backdrop';
import { statusWord } from '../../components/live/bits';
import { channelRows } from '../../components/live/ChannelGrid';
import { HeadlineRows } from '../../components/news/HeadlineRows';
import { MatchupSummary } from '../../components/live/MatchupSections';
import { SituationBar } from '../../components/SituationBar';
import { TeamLogo } from '../../components/TeamLogo';
import { MarqueeArt } from '../../components/live/MarqueeArt';
import { pageScene, sceneAttrs, sceneOf } from '../../lib/backdrop';
import { BACK, useBackLayer } from '../../lib/backStack';
import { showsOnBoard } from '../../lib/boards';
import { dayLists } from '../../lib/dayLists';
import type { FavoriteTeam } from '../../lib/favorites';
import type { StartAdds } from '../../lib/useAddAtStart';
import { clipStrip } from '../../lib/clips';
import { liveSummary, pickHero } from '../../lib/hero';
import { matchup, wpPercents } from '../../lib/format';
import { DAY_LIST_CAP, HERO_KICKERS } from '../../lib/liveConfig';
import {
  confChips,
  slate,
  statusCounts,
  statusOf,
  withStatus,
  type LiveFilters,
} from '../../lib/liveFilters';
import { loadLiveView, loadPinned, PHONE_VIEW_DEFAULTS, saveLiveView, savePinned } from '../../lib/livePrefs';
import { gameReason, inRankOrder, topGame } from '../../lib/recommend';
import { startParts } from '../../lib/matchup';
import { visibleTabs } from '../../lib/sportTabs';
import { themeFor } from '../../lib/sportTheme';
import { leagueTag } from '../../lib/thumb/copy';
import { PHONE_BOARD } from '../../lib/thumb/sizes';
import { useGameDetail } from '../../lib/useGameDetail';
import { StoryRotator } from '../StoryRotator';
import type { GameDetail, GameView, LinearChannel, Settings, UiSnapshot } from '../../types';
import { LivePill, OnScreenBar, PageChrome, PageDock, SectionHead, SettingsButton, TopBar } from '../chrome';
import { PhoneGameSheet } from '../GameSheet';
import { DirectorQueue } from '../stage';
import { Icon } from '../parts';
import { newLivePlace, type LivePlace } from '../lib/livePlace';
import {
  breakClock,
  downLine,
  gameFor,
  isCommercial,
  scoreLine,
  selectable,
  statusLine,
  tileName,
} from '../lib/view';
import { GameMore, MoreButton, WatchButton, type LiveCtx } from './GameCard';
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

/** Live: the featured game, the day's best games, and the rest of the page under them. */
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
  channels = [],
  slotScores = new Map(),
  onAddMany,
  room = Infinity,
  onFull,
  onToggleTeam,
  onWatchChannel,
  channelInGrid,
  onToggleChannel,
  onShow,
  onRemoveTile,
  onQueuePick,
  onDataSettings,
  startAdds = null,
  follow = null,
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
  /** Watch this tile full screen. */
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
  /** On the multiview: make this tile the program and open Multiview. */
  onShow?: (tile: number) => void;
  onRemoveTile?: (tile: number) => void;
  onQueuePick?: (tile: number) => void;
  /** The data banner's Open settings (Settings › Data). */
  onDataSettings?: () => void;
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
  // ADR-017: the featured tile leads while it plays a stream. With scores and no streams the
  // tiles only hold the first few games of the board, so the top game leads instead: one that is
  // on, else the best of today's. See docs/adrs/017-top-game-ranking.md.
  const today = inRankOrder(snap.games.filter((g) => showsOnBoard(g, snap.now)));
  const top = topGame(today);
  const hero =
    (ft?.source ? fg : undefined) ?? pickHero(today, [], top ? [top] : [])?.game ?? today[0] ?? snap.games[0];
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
  const moreGame = more ? snap.games.find((g) => g.id === more) : undefined;
  useBackLayer(sheetGame != null, () => setSheet(null), BACK.gameSheet);
  useBackLayer(moreGame != null, () => setMore(null), BACK.gameSheet);
  useBackLayer(filtering, () => setFiltering(false), BACK.gameSheet);
  // The hero asks only for a game still to start; once it is on, the card is the score (ez-023).
  // The sheet has a summary of its own, so the hero waits while it is open.
  const heroNext = hero?.status === 'scheduled' ? hero.id : null;
  const heroDetail = useGameDetail(bridge, heroNext, snap.detailRev ?? 0, sheetGame != null || allGames);
  const favorites = settings.favoriteTeams;
  const now = snap.now;
  const tabs = visibleTabs(snap.games, now);
  const sport = tabs.includes(view.sport) ? view.sport : 'all';
  const active: LiveFilters = { sport, status: view.status, conf: view.conf };
  const base = slate(snap.games, active, favorites, now);
  const sportBoard = slate(snap.games, { ...active, conf: 'all', status: 'all' }, favorites, now);
  // The status list is All games' own (its rail). The sport and the conference apply to both views.
  const listed = withStatus(base, active.status);
  const todayLists = dayLists(base, now, DAY_LIST_CAP.phone);
  const strip = clipStrip({
    clips: snap.clips,
    mode: snap.mode,
    sources: settings.clipSources,
  });
  const narrowed = active.sport !== 'all' || active.conf !== 'all';
  const rows = channelRows(channels, base, 'all', narrowed, pinned, pinnedOnly);
  const filtered = narrowed || active.status !== 'all';
  const writeView = (next: typeof view) => {
    setView(next);
    saveLiveView(next);
  };
  const onChange = (next: LiveFilters) => writeView({ ...view, ...next });
  const onClear = () => writeView({ ...view, sport: 'all', status: 'all', conf: 'all' });
  // A pick that went on screen (or stopped being in play) leaves the tray.
  const chosen = snap.games.filter((g) => picked.includes(g.id) && selectable(g, { snap, shown }));
  // No more picks than free screens: a later pick would replace an earlier one (2026-12-12 E3).
  const full = chosen.length >= room;
  const toggle = (g: GameView) => {
    if (picked.includes(g.id)) setPicked((cur) => cur.filter((id) => id !== g.id));
    else if (full) onFull?.(room);
    else setPicked((cur) => [...cur, g.id]);
  };
  const isOpen = (g: GameView) => snap.tiles.some((t) => t.gameId === g.id && t.source);
  const atStart = (g: GameView) => startAdds?.option(g, isOpen(g)) ?? null;
  const ctx: LiveCtx = {
    snap,
    shown,
    finding,
    selected: new Set(picked),
    favorites,
    atStart,
    a: {
      onOpenTile: onTile,
      onPlay,
      onDetails: (g) => setSheet(g.id),
      onMore: (g) => setMore(g.id),
    },
  };
  const playing = snap.tiles.filter((t) => t.source);
  const someGames = inRankOrder(base);

  return (
    <div ref={pageRef} className="m-page-in m-home" data-view={allGames ? 'games' : 'live'}>
      {settings.dynamicBackground && (
        <Backdrop
          page={pageRef}
          top={pageScene(allGames ? null : hero, allGames ? listed : sportBoard, sport !== 'all', playing)}
          locked={sport !== 'all'}
        />
      )}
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
          <SportRail tabs={tabs} filters={active} onChange={onChange} onFilters={() => setFiltering(true)} />
        )}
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
              <HeroCard
                g={hero}
                c={ctx}
                detail={heroDetail}
                onScreen={shown.length}
                onMultiview={onMultiview}
              />
            )}
            {todayLists.length > 0 ? (
              <PhoneDayLists
                lists={todayLists}
                c={ctx}
                follow={follow}
                chips={{ sport: active.sport, conf: active.conf }}
                onAllGames={() => openGames(true)}
              />
            ) : (
              <PhoneSomeGames games={someGames} c={ctx} onAllGames={() => openGames(true)} />
            )}
          </div>
          {base.length === 0 && (
            <div className="m-lnote">
              <p>
                {narrowed
                  ? 'No games match these filters.'
                  : 'Nothing is on in the data feed. Open the multiview for streams already up.'}
              </p>
              {narrowed && (
                <button type="button" className="m-btn sm" onClick={onClear}>
                  Clear filters
                </button>
              )}
            </div>
          )}
          <PhoneYourTeams games={snap.games} c={ctx} />
          {settings.newsOnLive && (
            <HeadlineRows
              cards={snap.news}
              count={3}
              variant="phone"
              now={snap.now}
              layout="list"
              onOpen={(id) => onOpenNews?.(id)}
              onAll={() => onAllNews?.()}
            />
          )}
          {/* No score yet, no story: a game that has not started is not "Tied". Its card has the start. */}
          {hero && hero.status !== 'scheduled' && hero.status !== 'postponed' && <StoryRotator game={hero} />}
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
          <PhoneClips
            strip={strip}
            clips={snap.clips}
            games={snap.games}
            now={now}
            onPlay={(id) => onPlayClip?.(id)}
            onSettings={() => onClipSettings?.()}
          />
          {shown.length > 0 && (
            <section className="m-onmv" aria-labelledby="m-onmv-h">
              <SectionHead id="m-onmv-h" title="On the multiview" note={`${shown.length} playing`} />
              <ul className="m-hsc">
                {shown.map((i) => {
                  const t = snap.tiles.find((x) => x.index === i);
                  if (!t) return null;
                  const g = gameFor(snap, t);
                  const name = g ? scoreLine(g) : (t.source?.label ?? `Tile ${i + 1}`);
                  return (
                    <li key={i} className={`m-mini${t.featured ? ' pgm' : ''}`}>
                      <button type="button" className="m-mini-b" onClick={() => onTile(i)}>
                        <span className="n">
                          {i + 1}
                          {t.featured ? <em>PGM</em> : null}
                          {t.audible ? <em className="am">Audio</em> : null}
                        </span>
                        {g ? (
                          <span className="lgs" aria-hidden="true">
                            <TeamLogo team={g.away} size={22} />
                            <TeamLogo team={g.home} size={22} />
                          </span>
                        ) : null}
                        <b>{name}</b>
                        <small>{statusLine(g, t, snap.now)}</small>
                      </button>
                      <span className="m-mini-a">
                        <button
                          type="button"
                          className="m-btn xs"
                          aria-label={`Show tile ${i + 1}, ${name}`}
                          onClick={() => (onShow ?? onTile)(i)}
                        >
                          Show
                        </button>
                        <button
                          type="button"
                          className="m-btn xs ghost"
                          aria-label={`Remove tile ${i + 1}, ${name}`}
                          onClick={() => onRemoveTile?.(i)}
                        >
                          Remove
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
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
          <PhoneChannels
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
          onClose={() => setSheet(null)}
        />
      ) : null}
    </div>
  );
}

/** "NCAAF · Sat", or the league alone when the feed has no start time. */
function leagueDay(g: GameView): string {
  const day =
    g.startsAt == null
      ? null
      : new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(new Date(g.startsAt));
  return [leagueTag(g, true), day].filter(Boolean).join(' · ');
}

/**
 * The featured game: both names over its artwork, the crests and the score, why it leads, the two-team
 * win probability, and its one button. A tap on it opens the game page, like a card.
 */
function HeroCard({
  g,
  c,
  detail,
  onScreen,
  onMultiview,
}: {
  g: GameView;
  c: LiveCtx;
  detail: GameDetail | null;
  onScreen: number;
  onMultiview: () => void;
}) {
  const { snap } = c;
  const wp = wpPercents(g);
  const phase = statusOf(g);
  const upcoming = g.status === 'scheduled';
  const start = upcoming ? startParts(g, snap.now) : null;
  const hide = upcoming || !!g.scorePending;
  // The caption is about the featured tile's game, which is not always this one.
  const featured = snap.tiles.find((x) => x.index === snap.featured);
  const cap = featured?.gameId === g.id ? snap.caption : null;
  const t = snap.tiles.find((x) => x.gameId === g.id);
  const why = cap?.reasonLabel ?? (phase === 'live' ? gameReason(g) : '');
  const down = downLine(g);
  const live = g.status === 'in_progress';
  const state =
    t && isCommercial(t)
      ? `Break · ${breakClock(t, snap.now)}`
      : live
        ? `${statusWord(g.status)} · ${g.clockLabel}`
        : statusWord(g.status);
  const kicker = HERO_KICKERS[phase];
  const style = { ['--ca' as string]: g.away.color, ['--ch' as string]: g.home.color } as CSSProperties;
  return (
    <>
      <p className="m-kick" aria-hidden="true">
        {kicker}
      </p>
      <article
        className={`m-hero billboard sp-${themeFor(g.sport)}`}
        style={style}
        aria-label={`Featured: ${matchup(g)}`}
        {...sceneAttrs(sceneOf(g))}
      >
        <div className="bb-art">
          <MarqueeArt game={g} width={PHONE_BOARD.w} height={PHONE_BOARD.h} chrome={false} />
        </div>
        <div className="bb-copy">
          <p className="m-hero-top">
            <span className="m-kick in" aria-hidden="true">
              {kicker}
            </span>
            <span className="m-htag league">{leagueDay(g)}</span>
            <span className={`m-htag st${live ? ' live' : ''}`}>{state}</span>
          </p>
          <button type="button" className="bb-match" onClick={() => c.a.onDetails(g)}>
            <span className="sr-only">
              Details for {g.away.abbr}–{g.home.abbr}:{' '}
            </span>
            {g.away.name} <i>at</i> {g.home.name}
          </button>
          <div className="m-hero-mid">
            <TeamLogo team={g.away} size={40} sticker />
            {start ? (
              <time className="bb-start" dateTime={new Date(g.startsAt ?? 0).toISOString()}>
                {start.day ? <small>{start.day}</small> : null}
                {start.time}
              </time>
            ) : upcoming ? null : (
              <div className="bb-score">
                <b>{hide ? '–' : g.awayScore}</b>
                <span className="bb-dash">–</span>
                <b>{hide ? '–' : g.homeScore}</b>
              </div>
            )}
            <TeamLogo team={g.home} size={40} sticker />
          </div>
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
            {[g.away, g.home].map((team, i) => {
              const record = upcoming ? detail?.matchup?.records[i]?.overall : null;
              return (
                <span key={team.id}>
                  {team.name}
                  {record ? <b className="bb-rec"> {record}</b> : null}
                </span>
              );
            })}
          </p>
          {cap && <p className="sr-only">{cap.headline}</p>}
          {wp && <WinBar g={g} wp={wp} />}
          {upcoming ? <MatchupSummary game={g} matchup={detail?.matchup} phone /> : null}
        </div>
        <div className="m-cta">
          <WatchButton g={g} c={c} wide />
          <button type="button" className="m-watch wide alt" onClick={onMultiview}>
            <span className="m-watch-l">MV · {onScreen}</span>
            <span className="sr-only"> on screen. Open Multiview</span>
          </button>
          <MoreButton g={g} c={c} />
        </div>
      </article>
    </>
  );
}

/** Both teams' chances as one bar, each side in its team's colour. */
export function WinBar({ g, wp }: { g: GameView; wp: { away: number; home: number } }) {
  return (
    <div
      className="m-wp"
      role="img"
      aria-label={`Win probability ${g.away.abbr} ${wp.away}%, ${g.home.abbr} ${wp.home}%`}
      style={{ ['--ca' as string]: g.away.color, ['--ch' as string]: g.home.color } as CSSProperties}
    >
      <span>
        {g.away.abbr} {wp.away}%
      </span>
      <i>
        <b style={{ width: `${wp.away}%` }} />
      </i>
      <span>
        {wp.home}% {g.home.abbr}
      </span>
    </div>
  );
}
