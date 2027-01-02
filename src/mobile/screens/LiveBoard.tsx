import { memo, useRef, useState, type ReactNode } from 'react';
import { ChannelCard } from '../../components/live/ChannelCard';
import { sportIdOf } from '../../components/live/bits';
import type { ChannelRow } from '../../components/live/ChannelGrid';
import { ClipArt } from '../../components/clips/ClipArt';
import {
  CLIP_FILTERS,
  clipFilterEmpty,
  filterClips,
  gameOfClip,
  type ClipFilter,
} from '../../lib/clipFilters';
import { CLIP_TEXT, clipLine, clipName, type ClipStrip } from '../../lib/clips';
import { dayListCount, type DayList } from '../../lib/dayLists';
import type { FavoriteTeam } from '../../lib/favorites';
import { starTeams } from '../../lib/fightCard';
import { FOLLOW_TEXT, sameScope, type ListScope } from '../../lib/followList';
import { capGroup, groupBy, groupControlLabel, shownGroup, type GroupMode } from '../../lib/groupGames';
import { GAME_LIST_CAP, RECOMMENDED_TODAY, SPORT_TAB_LABELS, SPORT_TAB_SHORT } from '../../lib/liveConfig';
import type { LiveFilters } from '../../lib/liveFilters';
import type { Density } from '../../lib/livePrefs';
import { ageClock } from '../../lib/pageClock';
import { rowLooks } from '../../lib/thumb/looks';
import { PHONE_CLIP } from '../../lib/thumb/sizes';
import type { ListFollow } from '../../lib/useFollowList';
import { useFitNames } from '../../lib/useFitNames';
import { useRowScroll } from '../../lib/useRowScroll';
import { PLAYOFF_TEXT } from '../../lib/playoffs';
import type { LeagueTab, SportTab } from '../../lib/sportTabs';
import type { Clip, GameView, LinearChannel } from '../../types';
import { ChipGroup, ChipRail, Choices, RailChip, RemoveChip, SectionHead } from '../chrome';
import { Icon, Sheet, Switch } from '../parts';
import { PhoneGameCard, PhoneGameRow, type LiveCtx } from './GameCard';

// ---------------------------------------------------------------------------------------------
// Filters: one rail of chips on each view, and everything else in one sheet (ez-033)
// ---------------------------------------------------------------------------------------------

/** The rail of All games. "All live" is every game, the ones that are on first (the locked design). */
const RAIL_LISTS = {
  all: 'All live',
  live: 'Live only',
  later: 'Upcoming',
  final: 'Final',
} as const satisfies Record<LiveFilters['status'], string>;

/** The same four in the Filters sheet, each with its count. */
const SHEET_LISTS = {
  all: 'All',
  live: 'Live',
  later: 'Upcoming',
  final: 'Final',
} as const satisfies Record<LiveFilters['status'], string>;

function confLabel(id: string): string {
  if (id === 'all') return 'All';
  if (id === 'top25') return 'Top 25';
  if (id === 'mine') return '★ My teams';
  return id;
}

/** Live's rail: the sports, then a conference that is picked, then the rest of the filters. */
export function SportRail({
  tabs,
  filters,
  onChange,
  onFilters,
  onBrackets,
}: {
  tabs: readonly SportTab[];
  filters: LiveFilters;
  onChange: (next: LiveFilters) => void;
  onFilters: () => void;
  /** Opens the playoffs of a league, real or projected (ez-091). */
  onBrackets?: () => void;
}) {
  return (
    <ChipRail label="Filters for this page">
      {/* First, so it is in view without scrolling the rail. */}
      {onBrackets && (
        <RailChip name={PLAYOFF_TEXT.buttonName} menu onClick={onBrackets}>
          {PLAYOFF_TEXT.button}
        </RailChip>
      )}
      {tabs.length > 1 && (
        <ChipGroup label="Sport" on={`${filters.sport} ${tabs.join(' ')}`}>
          {tabs.map((tab) => (
            <RailChip
              key={tab}
              tone="amber"
              on={filters.sport === tab}
              onClick={() => onChange({ ...filters, sport: tab, conf: 'all' })}
            >
              {SPORT_TAB_SHORT[tab]}
            </RailChip>
          ))}
        </ChipGroup>
      )}
      <PickedConf filters={filters} onChange={onChange} />
      <FiltersChip onClick={onFilters} />
    </ChipRail>
  );
}

/** All games' rail: back to Live, which games, then the filters that are on. */
export function GamesRail({
  filters,
  onChange,
  onBack,
  onFilters,
}: {
  filters: LiveFilters;
  onChange: (next: LiveFilters) => void;
  onBack: () => void;
  onFilters: () => void;
}) {
  const lists: LiveFilters['status'][] = filters.status === 'live' ? ['all', 'live'] : ['all'];
  return (
    <ChipRail label="Filters for this page">
      <RailChip name="Back to Live" onClick={onBack}>
        <span aria-hidden="true">‹</span> Live
      </RailChip>
      <ChipGroup label="Status" on={`${filters.status} ${lists.length}`} tone="paper">
        {[...lists, 'final' as const, 'later' as const].map((id) => (
          <RailChip key={id} on={filters.status === id} onClick={() => onChange({ ...filters, status: id })}>
            {RAIL_LISTS[id]}
          </RailChip>
        ))}
      </ChipGroup>
      {filters.sport !== 'all' && (
        <RemoveChip
          label={SPORT_TAB_SHORT[filters.sport]}
          onClick={() => onChange({ ...filters, sport: 'all', conf: 'all' })}
        />
      )}
      <PickedConf filters={filters} onChange={onChange} />
      <FiltersChip onClick={onFilters} />
    </ChipRail>
  );
}

function PickedConf({ filters, onChange }: { filters: LiveFilters; onChange: (next: LiveFilters) => void }) {
  if (filters.conf === 'all') return null;
  return <RemoveChip label={confLabel(filters.conf)} onClick={() => onChange({ ...filters, conf: 'all' })} />;
}

function FiltersChip({ onClick }: { onClick: () => void }) {
  return (
    <RailChip menu onClick={onClick}>
      <Icon name="sliders" /> Filters
    </RailChip>
  );
}

export interface PhoneGamesView {
  group: GroupMode;
  density: Density;
  mineFirst: boolean;
}

/** Everything the page can be narrowed by, and how All games is laid out. */
export function FilterSheet({
  tabs,
  filters,
  counts,
  conferences,
  games,
  manyDays,
  view,
  filtered,
  onChange,
  onView,
  onClear,
  onClose,
}: {
  tabs: readonly SportTab[];
  filters: LiveFilters;
  counts: { all: number; live: number; later: number; final: number };
  conferences: readonly string[];
  /** The games on the page. Without a conference in them, grouping by one is not offered. */
  games: readonly GameView[];
  /** The board has games on more than one day, whatever the filters show: offers Day (ez-070). */
  manyDays: boolean;
  view: PhoneGamesView;
  filtered: boolean;
  onChange: (next: LiveFilters) => void;
  onView: (next: PhoneGamesView) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const conf = groupControlLabel(games) === 'Conference';
  const modes: { id: GroupMode; label: string }[] = [
    { id: 'league', label: 'League' },
    { id: 'status', label: 'Status' },
    ...(conf ? [{ id: 'conf' as const, label: 'Conference' }] : []),
    ...(manyDays ? [{ id: 'day' as const, label: 'Day' }] : []),
    { id: 'time', label: 'Start time' },
  ];
  return (
    <Sheet id="m-filters" title="Filters" kicker="Live" onClose={onClose} className="m-insheet">
      {tabs.length > 1 && (
        <Choices
          label="Sport"
          options={tabs.map((id) => ({ id, label: SPORT_TAB_LABELS[id] }))}
          value={filters.sport}
          onPick={(sport) => onChange({ ...filters, sport, conf: 'all' })}
        />
      )}
      <Choices
        label="League or conference"
        options={conferences.map((id) => ({ id, label: confLabel(id) }))}
        value={filters.conf}
        onPick={(id) => onChange({ ...filters, conf: id })}
      />
      <Choices
        label="Games in All games"
        options={(['all', 'live', 'later', 'final'] as const).map((id) => ({
          id,
          label: `${SHEET_LISTS[id]} ${counts[id]}`,
        }))}
        value={filters.status}
        onPick={(status) => onChange({ ...filters, status })}
      />
      <Choices
        label="Group by"
        options={modes}
        value={shownGroup(games, view.group, manyDays)}
        onPick={(group) => onView({ ...view, group })}
      />
      <Choices
        label="Density"
        options={[
          { id: 'cards', label: 'Cards' },
          { id: 'rows', label: 'Rows' },
        ]}
        value={view.density}
        onPick={(density) => onView({ ...view, density })}
      />
      <div className="m-fset">
        <Switch
          label="Your teams first"
          sub="Games of the teams you follow lead All games"
          checked={view.mineFirst}
          onChange={(mineFirst) => onView({ ...view, mineFirst })}
        />
      </div>
      <div className="m-fset-end">
        <button type="button" className="m-btn sm ghost" disabled={!filtered} onClick={onClear}>
          Clear filters
        </button>
        <button type="button" className="m-btn sm pri" onClick={onClose}>
          Done
        </button>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------------------------
// Channels (linear networks from a saved add-on)
// ---------------------------------------------------------------------------------------------

export function PhoneChannels({
  channels,
  rows,
  pinned,
  pinnedOnly,
  finding,
  inGrid,
  onPin,
  onPinnedOnly,
  onWatch,
  onMultiview,
  onDetails,
  onSources,
}: {
  channels: readonly LinearChannel[];
  rows: readonly ChannelRow[];
  pinned: readonly string[];
  pinnedOnly: boolean;
  finding: ReadonlySet<string>;
  onPin: (key: string) => void;
  onPinnedOnly: (on: boolean) => void;
  onWatch: (ch: LinearChannel) => void;
  /** On screen in the multiview (ez-030). */
  inGrid?: (ch: LinearChannel) => boolean;
  /** Put it on screen without leaving Live, or take it off. */
  onMultiview?: (ch: LinearChannel) => void;
  onDetails: (g: GameView) => void;
  onSources: () => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useFitNames(list, rows.map((row) => row.channel.name).join('\n'));
  return (
    <section className="m-lsec" id="m-sec-channels" data-card-tone="primary" aria-labelledby="m-ch-h">
      <SectionHead
        id="m-ch-h"
        title="Channels"
        note={
          channels.length > 0
            ? `${channels.length} ${channels.length === 1 ? 'channel' : 'channels'}`
            : undefined
        }
      />
      {channels.length === 0 ? (
        <div className="m-lnote">
          <p>Save an add-on in Settings › Sources. Its channels are listed here.</p>
          <button type="button" className="m-btn sm" onClick={onSources}>
            <Icon name="plug" />
            Sources
          </button>
        </div>
      ) : (
        <>
          <div className="m-chips" role="group" aria-label="Which channels">
            <RailChip tone="amber" on={!pinnedOnly} onClick={() => onPinnedOnly(false)}>
              All
            </RailChip>
            <RailChip tone="amber" on={pinnedOnly} onClick={() => onPinnedOnly(true)}>
              Pinned {pinned.length}
            </RailChip>
          </div>
          {rows.length === 0 && <p className="m-empty">No channel matches these filters.</p>}
          <ul ref={list} className="m-chlist" role="list">
            {rows.map((row) => {
              const ch = row.channel;
              return (
                <ChannelCard
                  key={row.key}
                  phone
                  row={row}
                  pinned={pinned.includes(row.key)}
                  inGrid={inGrid?.(ch) ?? false}
                  pending={finding.has(row.key)}
                  busy={finding.size > 0}
                  onPin={() => onPin(row.key)}
                  onWatch={() => onWatch(ch)}
                  onMultiview={onMultiview && (() => onMultiview(ch))}
                  onOpen={onDetails}
                />
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Recommended today · Your teams · Clips
// ---------------------------------------------------------------------------------------------

function gameForTeam(team: FavoriteTeam, games: readonly GameView[]): GameView | undefined {
  return games.find((g) => {
    if (team.sport && sportIdOf(g) !== team.sport) return false;
    return starTeams(g).some((t) => t.id === team.id);
  });
}

/**
 * A sideways row of cards. Touch replaces controller focus on the phone (no focus navigation
 * runs there), so the row and its cards carry no `data-focus-*` stops.
 */
export function CardRow({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  useRowScroll(ref);
  return (
    <ul ref={ref} className="m-gcards m-row">
      {children}
    </ul>
  );
}

/** Two cards side by side, three in landscape. */
function CardGrid({ games, c }: { games: readonly GameView[]; c: LiveCtx }) {
  const looks = rowLooks(games.map((g) => g.id));
  return (
    <ul className="m-cardgrid">
      {games.map((g, i) => (
        <PhoneGameCard key={g.id} g={g} c={c} look={looks[i] ?? 0} />
      ))}
    </ul>
  );
}

export function PhoneYourTeams({ games, c }: { games: readonly GameView[]; c: LiveCtx }) {
  const cards: GameView[] = [];
  const seen = new Set<string>();
  for (const team of c.favorites) {
    const g = gameForTeam(team, games);
    if (!g || seen.has(g.id)) continue;
    seen.add(g.id);
    cards.push(g);
  }
  const looks = rowLooks(cards.map((g) => g.id));
  return (
    <section className="m-lsec" id="m-sec-teams" data-card-tone="primary" aria-labelledby="m-teams-h">
      <SectionHead id="m-teams-h" title="Your teams" note="starred" />
      {c.favorites.length === 0 ? (
        <p className="m-empty">Favorite a team in a game’s … menu to follow it here.</p>
      ) : null}
      {cards.length > 0 ? (
        <CardRow>
          {cards.map((g, i) => (
            <PhoneGameCard key={g.id} g={g} c={c} look={looks[i] ?? 0} />
          ))}
        </CardRow>
      ) : null}
    </section>
  );
}

export interface PhoneFollow {
  list: ListFollow;
  onWatch: (scope: ListScope) => void;
  onGoWatch: () => void;
}

/** Beside a list's title: watch it in the multiview, or go to it and stop while it is followed. */
function FollowLinks({
  scope,
  title,
  list,
  onWatch,
  onGoWatch,
}: PhoneFollow & { scope: ListScope; title: string }) {
  const on = list.followed != null && sameScope(list.followed.scope, scope);
  return (
    <span className="m-gsec-a">
      {on ? (
        <>
          <button
            type="button"
            className="m-btn xs pri"
            aria-label={`${FOLLOW_TEXT.watching} ${title}, go to the multiview`}
            onClick={onGoWatch}
          >
            {FOLLOW_TEXT.watching}
          </button>
          <button
            type="button"
            className="m-btn xs ghost"
            aria-label={`${FOLLOW_TEXT.stop} following ${title}`}
            onClick={list.stop}
          >
            {FOLLOW_TEXT.stop}
          </button>
        </>
      ) : (
        <button
          type="button"
          className="m-btn xs"
          aria-label={`${FOLLOW_TEXT.watch}: ${title}`}
          onClick={() => onWatch(scope)}
        >
          {FOLLOW_TEXT.watch}
        </button>
      )}
    </span>
  );
}

/** Recommended today (ez-021): a grid of cards for each part of the day, right under the hero. */
export function PhoneDayLists({
  lists,
  c,
  follow = null,
  chips = { sport: 'all', conf: 'all' },
  onAllGames,
}: {
  lists: readonly DayList[];
  c: LiveCtx;
  /** Watch a list in the multiview (ez-027). */
  follow?: PhoneFollow | null;
  /** The page's sport and conference chips. */
  chips?: Pick<ListScope, 'sport' | 'conf'>;
  onAllGames?: () => void;
}) {
  if (lists.length === 0) return null;
  return (
    <section className="m-lsec m-today" id="m-sec-today" aria-labelledby="m-today-h">
      <SectionHead
        id="m-today-h"
        title={RECOMMENDED_TODAY.title}
        note={RECOMMENDED_TODAY.phoneNote}
        action={onAllGames ? { label: 'All games', onClick: onAllGames } : null}
        actionButton
      />
      {lists.map((list) => (
        <section key={list.id} className="m-gsec" aria-label={list.title}>
          <div className="m-gsec-h">
            <h3>
              {list.title} <small>{dayListCount(list)}</small>
            </h3>
            {follow && <FollowLinks scope={{ list: list.id, ...chips }} title={list.title} {...follow} />}
          </div>
          <CardGrid games={list.games} c={c} />
        </section>
      ))}
    </section>
  );
}

/** In its place when nothing is on or still to come today: the first few of all the games. */
export function PhoneSomeGames({
  games,
  c,
  onAllGames,
}: {
  games: readonly GameView[];
  c: LiveCtx;
  onAllGames: () => void;
}) {
  if (games.length === 0) return null;
  return (
    <section className="m-lsec m-today" id="m-sec-games" aria-labelledby="m-some-h">
      <SectionHead
        id="m-some-h"
        title="All games"
        note={games.length}
        action={{ label: 'See all', name: 'See all games', onClick: onAllGames }}
      />
      <CardGrid games={games.slice(0, GAME_LIST_CAP.phoneCards)} c={c} />
    </section>
  );
}

/** One clip: its art, its title and its line. The same card on Live and on News. */
export const ClipCard = memo(function ClipCard({
  clip,
  game,
  now,
  look,
  width = PHONE_CLIP.w,
  onPlay,
}: {
  clip: Clip;
  /** The game it is from (`gameOfClip`). */
  game?: GameView;
  now: number;
  look?: number;
  /** The width its art is drawn for. */
  width?: number;
  onPlay: (id: string) => void;
}) {
  return (
    <li className="m-clipcard">
      <button type="button" className="m-clip" aria-label={clipName(clip)} onClick={() => onPlay(clip.id)}>
        <ClipArt clip={clip} game={game} width={width} look={look} />
        <span className="clip-title">{clip.title}</span>
        <small className="clip-sub">{clipLine(clip, now)}</small>
      </button>
    </li>
  );
});

/** All / My teams / On the wall, shared by the Live row and the News clips list. */
export function PhoneClipFilters({
  filter,
  onFilter,
}: {
  filter: ClipFilter;
  onFilter: (next: ClipFilter) => void;
}) {
  return (
    <div className="m-clipfilters" role="group" aria-label={CLIP_TEXT.filters}>
      {CLIP_FILTERS.map((row) => (
        <button
          key={row.id}
          type="button"
          className="m-fchip"
          aria-pressed={filter === row.id}
          onClick={() => onFilter(row.id)}
        >
          {row.label}
        </button>
      ))}
    </div>
  );
}

/** Clips (ez-022): one sideways row of cards. A tap opens the player sheet. */
export function PhoneClips({
  strip,
  clips,
  games,
  now,
  onPlay,
  onAll,
  onSettings,
  favorites = [],
  wallIds = [],
}: {
  strip: ClipStrip;
  clips: readonly Clip[];
  games: readonly GameView[];
  now: number;
  onPlay: (id: string) => void;
  /** The list of all of them (News › Clips). Omitted where this is it. */
  onAll?: () => void;
  /** Settings › News & clips. */
  onSettings: () => void;
  favorites?: readonly FavoriteTeam[];
  /** Game ids currently open on the multiview wall. */
  wallIds?: readonly string[];
}) {
  const [filter, setFilter] = useState<ClipFilter>('all');
  if (strip === 'hidden') return null;
  const wall = new Set(wallIds);
  const shown = strip === 'list' ? filterClips(clips, filter, games, favorites, wall) : [];
  const looks = rowLooks(shown.map((c) => c.id));
  return (
    <section className="m-lsec" id="m-sec-clips" aria-labelledby="m-clips-h">
      <SectionHead
        id="m-clips-h"
        title={CLIP_TEXT.title}
        note={strip === 'list' ? CLIP_TEXT.phoneNote : undefined}
        action={
          strip === 'list' && onAll ? { label: 'See all', name: 'See all clips', onClick: onAll } : null
        }
      />
      {strip === 'list' ? (
        <>
          <PhoneClipFilters filter={filter} onFilter={setFilter} />
          {shown.length === 0 ? (
            <p className="m-empty">{clipFilterEmpty(filter)}</p>
          ) : (
            <CardRow>
              {shown.map((clip, i) => (
                <ClipCard
                  key={clip.id}
                  clip={clip}
                  game={gameOfClip(clip, games)}
                  now={ageClock([clip], now)}
                  look={looks[i]}
                  onPlay={onPlay}
                />
              ))}
            </CardRow>
          )}
        </>
      ) : (
        <div className="m-lnote">
          <p>{CLIP_TEXT.empty}</p>
          <button type="button" className="m-btn sm" onClick={onSettings}>
            {CLIP_TEXT.settings}
          </button>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// All games: its own view of the Live tab, in capped groups
// ---------------------------------------------------------------------------------------------

export function PhoneAllGames({
  games,
  view,
  sport,
  expanded,
  filtered,
  manyDays,
  offSeason = [],
  c,
  onExpand,
  onClear,
}: {
  games: readonly GameView[];
  view: PhoneGamesView;
  sport: SportTab;
  expanded: ReadonlySet<string>;
  filtered: boolean;
  /** As in `FilterSheet`. */
  manyDays: boolean;
  /** Followed leagues with no games today, as a plain strip in League mode. */
  offSeason?: readonly LeagueTab[];
  c: LiveCtx;
  onExpand: (key: string) => void;
  onClear: () => void;
}) {
  const groups = groupBy(games, shownGroup(games, view.group, manyDays), {
    mineFirst: view.mineFirst,
    sport,
    favorites: c.favorites,
    now: c.snap.now,
    offSeason,
  });
  const cards = view.density === 'cards';
  const cap = cards ? GAME_LIST_CAP.phoneCards : GAME_LIST_CAP.phoneRows;
  return (
    <section className="m-games" id="m-sec-games" aria-labelledby="m-games-t">
      <h1 className="sr-only" id="m-games-t">
        All games
      </h1>
      {games.length === 0 &&
        (filtered ? (
          <div className="m-lnote">
            <p>No games match these filters.</p>
            <button type="button" className="m-btn sm" onClick={onClear}>
              Clear filters
            </button>
          </div>
        ) : (
          <p className="m-empty">
            Nothing is on in the data feed. Open the multiview for streams already up.
          </p>
        ))}
      {groups.map((grp) => {
        if (grp.off) {
          return (
            <section key={grp.key} className="m-gsec m-off" aria-label={`${grp.title}: off-season`}>
              <p className="offsz">
                <b className="lg-slab">{grp.title}</b>
                <span>{[grp.sub, 'off-season', 'no games today'].filter(Boolean).join(' · ')}</span>
              </p>
            </section>
          );
        }
        const open = expanded.has(grp.key);
        const { shown, rest } = GAME_LIST_CAP.enabled
          ? capGroup(grp.games, cap, open)
          : { shown: grp.games, rest: 0 };
        const more = rest > 0 ? `Show ${rest} more` : open && grp.games.length > cap ? 'Show fewer' : null;
        return (
          <section key={grp.key} className="m-gsec" aria-label={grp.title}>
            <div className="m-gsec-h">
              <h2>{grp.title}</h2>
              <span className="m-gsec-a">
                {more && (
                  <button
                    type="button"
                    className="m-linkb"
                    aria-expanded={open}
                    aria-label={`${more} · ${grp.title}`}
                    onClick={() => onExpand(grp.key)}
                  >
                    {more}
                  </button>
                )}
                <small>{grp.games.length}</small>
              </span>
            </div>
            {cards ? (
              <CardGrid games={shown} c={c} />
            ) : (
              <ul className="m-growlist">
                {shown.map((g) => (
                  <PhoneGameRow key={g.id} g={g} c={c} />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </section>
  );
}
