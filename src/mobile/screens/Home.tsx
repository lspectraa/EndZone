import { useRef, useState, type CSSProperties } from 'react';
import type { Bridge } from '../../bridge';
import { Backdrop } from '../../components/Backdrop';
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
import { DAY_LIST_CAP } from '../../lib/liveConfig';
import { confChips, slate, statusCounts, withStatus, type LiveFilters } from '../../lib/liveFilters';
import { loadLiveView, loadPinned, PHONE_VIEW_DEFAULTS, saveLiveView, savePinned } from '../../lib/livePrefs';
import { inRankOrder, topGame } from '../../lib/recommend';
import { startParts } from '../../lib/matchup';
import { visibleTabs } from '../../lib/sportTabs';
import { themeFor } from '../../lib/sportTheme';
import { PHONE_BOARD } from '../../lib/thumb/sizes';
import { useGameDetail } from '../../lib/useGameDetail';
import { StoryRotator } from '../StoryRotator';
import type { GameDetail, GameView, LinearChannel, Settings, UiSnapshot } from '../../types';
import { PhoneGameSheet } from '../GameSheet';
import { DirectorQueue } from '../stage';
import { Icon, PageHead } from '../parts';
import { gameFor, scoreLine, selectable, statusLine } from '../lib/view';
import { reveal } from '../lib/reveal';
import {
  GameAction,
  PhoneAllGames,
  PhoneChannels,
  PhoneClips,
  PhoneDayLists,
  PhoneFilterBar,
  PhoneYourTeams,
  type LiveCtx,
  type PhoneFollow,
} from './LiveBoard';

const ADAPTER: Record<Settings['dataAdapter'], string> = { demo: 'sample slate', espn: 'ESPN' };

/** Live: ticker, the featured game, what's on the multiview, and every game. */
export function Home({
  snap,
  settings,
  shown,
  sourceCount,
  finding,
  onWatch,
  onMultiview,
  onSources,
  onSettings,
  onRetry,
  suppressNotice = false,
  onTile,
  onAdd,
  onFind,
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
  onWatch: () => void;
  onMultiview: () => void;
  onSources: () => void;
  onSettings: () => void;
  onRetry: () => void;
  /** The can't-connect notice is dismissed; other notices still show. */
  suppressNotice?: boolean;
  onTile: (tile: number) => void;
  onAdd: (tile: number) => void;
  onFind: (g: GameView) => void;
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
  const sum = liveSummary(snap.games);
  const ft = snap.tiles.find((t) => t.index === snap.featured);
  // ADR-017: the featured tile leads while it plays a stream. With scores and no streams the
  // tiles only hold the first few games of the board, so the top game leads instead: one that is
  // on, else the best of today's. See docs/adrs/017-top-game-ranking.md.
  const today = inRankOrder(snap.games.filter((g) => showsOnBoard(g, snap.now)));
  const top = topGame(today);
  const hero =
    (ft?.source ? gameFor(snap, ft) : undefined) ??
    pickHero(today, [], top ? [top] : [])?.game ??
    today[0] ??
    snap.games[0];
  const live = snap.games.filter(
    (g) => g.status !== 'scheduled' && g.status !== 'final' && g.status !== 'postponed',
  );
  const ds = suppressNotice ? null : snap.dataStatus;
  // ---- filters and the slate (shared rules with the desktop Live page: lib/liveFilters) ----
  const [view, setView] = useState(() => loadLiveView('cards', PHONE_VIEW_DEFAULTS));
  const [pinned, setPinned] = useState(loadPinned);
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [sheet, setSheet] = useState<string | null>(null);
  const sheetGame = sheet ? snap.games.find((g) => g.id === sheet) : undefined;
  useBackLayer(sheetGame != null, () => setSheet(null), BACK.gameSheet);
  // The hero asks only for a game still to start; once it is on, the card is the score (ez-023).
  // The sheet has a summary of its own, so the hero waits while it is open.
  const heroNext = hero?.status === 'scheduled' ? hero.id : null;
  const heroDetail = useGameDetail(bridge, heroNext, snap.detailRev ?? 0, sheetGame != null);
  const favorites = settings.favoriteTeams;
  const now = snap.now;
  const tabs = visibleTabs(snap.games, now);
  const sport = tabs.includes(view.sport) ? view.sport : 'all';
  const active: LiveFilters = { sport, status: view.status, conf: view.conf };
  const base = slate(snap.games, active, favorites, now);
  const sportBoard = slate(snap.games, { ...active, conf: 'all', status: 'all' }, favorites, now);
  const counts = statusCounts(base);
  const listed = withStatus(base, active.status);
  const todayLists = dayLists(listed, now, DAY_LIST_CAP.phone);
  const strip = clipStrip({
    clips: snap.clips,
    mode: snap.mode,
    sources: settings.clipSources,
  });
  const narrowed = active.sport !== 'all' || active.conf !== 'all';
  const rows = channelRows(channels, base, active.status, narrowed, pinned, pinnedOnly);
  const filtered = active.sport !== 'all' || active.status !== 'all' || active.conf !== 'all';
  const writeView = (next: typeof view) => {
    setView(next);
    saveLiveView(next);
  };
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
    full,
    favorites,
    addsAtStart: (g) => atStart(g)?.on === true,
    a: {
      onAdd,
      onFind,
      onOpenTile: onTile,
      onDetails: (g) => setSheet(g.id),
      onToggleSelect: toggle,
      onToggleTeam: (team) => onToggleTeam?.(team),
    },
  };
  const jump = (id: string) => {
    const rm =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    reveal(document.getElementById(id), 'start', !rm);
  };
  return (
    <div ref={pageRef} className="m-page-in m-home">
      {settings.dynamicBackground && (
        <Backdrop
          page={pageRef}
          top={pageScene(
            hero,
            sportBoard,
            sport !== 'all',
            snap.tiles.filter((t) => t.source),
          )}
          locked={sport !== 'all'}
        />
      )}
      <div className="m-tab">
        <span className="m-wm" aria-label="EndZone">
          <Icon name="goal" />
          End<i>Zone</i>
        </span>
        <span className="m-sp" />
        <span className="m-chipn">
          <span className="m-dot" aria-hidden="true" /> {sum.live} live
        </span>
        <button type="button" className="m-ib" aria-label="Settings" onClick={onSettings}>
          <Icon name="gear" />
        </button>
      </div>
      {live.length > 0 && (
        <div className="m-ticker" aria-label="Live scores">
          <span className="lv">Live</span>
          <ul>
            {live.map((g) => {
              // A score the stream hasn't shown yet is hidden like every other Live surface does
              // (the engine sends 0 for it; Dec 6 audit, E9).
              const hide = !!g.scorePending;
              return (
                <li key={g.id}>
                  <TeamLogo team={g.away} size={16} />
                  {g.away.abbr} <span>{hide ? '–' : g.awayScore}</span>
                  <TeamLogo team={g.home} size={16} />
                  {g.home.abbr} <span>{hide ? '–' : g.homeScore}</span>
                  <em>{g.clockLabel}</em>
                </li>
              );
            })}
          </ul>
        </div>
      )}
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
      <PhoneFilterBar
        tabs={tabs}
        filters={active}
        counts={counts}
        conferences={confChips(sportBoard, sport)}
        today={todayLists.length > 0}
        clips={strip !== 'hidden'}
        onChange={(next) => writeView({ ...view, ...next })}
        onJump={jump}
      />
      <PageHead kicker="Scoreboard" stat={ADAPTER[settings.dataAdapter]} title="Live" id="m-home-t" />
      <p className="m-livesum">
        <b>{sum.live}</b>
        <span>
          {sum.line1}
          {sum.line2 ? <small>{sum.line2}</small> : null}
        </span>
      </p>
      {hero && <HeroCard g={hero} snap={snap} detail={heroDetail} />}
      <div className="m-cta">
        <button type="button" className="m-btn pri" onClick={onWatch} disabled={shown.length === 0}>
          <Icon name="watch" />
          Watch
        </button>
        <button type="button" className="m-btn" onClick={onMultiview}>
          <Icon name="grid" />
          Multiview · {shown.length}
        </button>
        {hero && (
          <button type="button" className="m-btn ghost m-cta-full" onClick={() => setSheet(hero.id)}>
            Catch me up
          </button>
        )}
      </div>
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
      {shown.length > 0 && (
        <section className="m-onmv" aria-labelledby="m-onmv-h">
          <h2 id="m-onmv-h" className="m-cardh">
            On the multiview <small>{shown.length} playing</small>
          </h2>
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
      <PhoneYourTeams games={snap.games} c={ctx} />
      <PhoneDayLists
        lists={todayLists}
        c={ctx}
        follow={follow}
        chips={{ sport: active.sport, conf: active.conf }}
      />
      <PhoneClips
        strip={strip}
        clips={snap.clips}
        games={snap.games}
        now={now}
        onPlay={(id) => onPlayClip?.(id)}
        onSettings={() => onClipSettings?.()}
      />
      <PhoneAllGames
        games={listed}
        view={{ group: view.group, density: view.density, mineFirst: view.mineFirst }}
        sport={sport}
        expanded={expanded}
        filtered={filtered}
        c={ctx}
        onView={(next) => writeView({ ...view, ...next, sport })}
        onExpand={(key) =>
          setExpanded((cur) => {
            const n = new Set(cur);
            if (n.has(key)) n.delete(key);
            else n.add(key);
            return n;
          })
        }
        onClear={() => writeView({ ...view, sport: 'all', status: 'all', conf: 'all' })}
        tray={
          chosen.length > 0 || shown.length === 0 ? null : (
            <div className="m-tray">
              <span>
                <b>{shown.length}</b> on screen
              </span>
              <span className="lgs" aria-hidden="true">
                {shown.slice(0, 4).map((i) => {
                  const t = snap.tiles.find((x) => x.index === i);
                  const g = snap.games.find((x) => x.id === t?.gameId);
                  return g ? <TeamLogo key={i} team={g.home} size={20} /> : null;
                })}
              </span>
              <button type="button" className="m-btn pri sm" onClick={onMultiview}>
                Open
              </button>
            </div>
          )
        }
      />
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
      {chosen.length > 0 && (
        <div className="m-tray pick" role="region" aria-label="Selected games">
          <span>
            <b>{chosen.length}</b> selected
          </span>
          <button type="button" className="m-btn sm ghost" onClick={() => setPicked([])}>
            Clear
          </button>
          <button
            type="button"
            className="m-btn pri sm"
            disabled={finding.size > 0}
            onClick={() => {
              onAddMany?.(chosen);
              setPicked([]);
            }}
          >
            Add to multiview
          </button>
        </div>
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
            sheetGame.status === 'final' && !isOpen(sheetGame) ? null : <GameAction g={sheetGame} c={ctx} />
          }
          atStart={atStart(sheetGame)}
          atStartNote={isOpen(sheetGame) ? null : (startAdds?.note(sheetGame.id) ?? null)}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </div>
  );
}

function HeroCard({ g, snap, detail }: { g: GameView; snap: UiSnapshot; detail: GameDetail | null }) {
  const wp = wpPercents(g);
  const upcoming = g.status === 'scheduled';
  const start = upcoming ? startParts(g, snap.now) : null;
  const hide = upcoming || !!g.scorePending;
  // The caption is about the featured tile's game, which is not always this one.
  const featured = snap.tiles.find((x) => x.index === snap.featured);
  const cap = featured?.gameId === g.id ? snap.caption : null;
  const t = snap.tiles.find((x) => x.gameId === g.id);
  const theme = themeFor(g.sport);
  const style = { ['--ca' as string]: g.away.color, ['--ch' as string]: g.home.color } as CSSProperties;
  return (
    <article
      className={`m-hero billboard sp-${theme}`}
      style={style}
      aria-label={`Featured: ${matchup(g)}`}
      {...sceneAttrs(sceneOf(g))}
    >
      <div className="bb-copy">
        <p className="bb-match" aria-hidden="true">
          <b>{g.away.abbr}</b>
          <span>at</span>
          <b>{g.home.abbr}</b>
        </p>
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
        <div className="m-hero-tags">
          {g.redZone && <span className="m-tag">Red zone</span>}
          {cap && <span className="m-tag paper">{cap.reasonLabel}</span>}
          <span className="m-hero-clk">{statusLine(g, t, snap.now)}</span>
        </div>
        {upcoming ? null : <SituationBar game={g} mob />}
        {cap && <p className="m-hero-cap">{cap.headline}</p>}
        {wp && (
          <div
            className="m-wp"
            aria-label={`Win probability ${g.away.abbr} ${wp.away}%, ${g.home.abbr} ${wp.home}%`}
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
        )}
      </div>
      {upcoming ? <MatchupSummary game={g} matchup={detail?.matchup} phone /> : null}
      <div className="bb-art">
        <MarqueeArt game={g} width={PHONE_BOARD.w} height={PHONE_BOARD.h} chrome={false} />
      </div>
    </article>
  );
}
