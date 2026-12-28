import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Bridge } from '../../bridge';
import { FillNewsThumb, NewsThumb } from '../../components/news/NewsThumb';
import { BACK, useBackLayer } from '../../lib/backStack';
import { clipFilterEmpty, filterClips, gameOfClip, type ClipFilter } from '../../lib/clipFilters';
import { CLIP_TEXT, type ClipStrip } from '../../lib/clips';
import type { FavoriteTeam } from '../../lib/favorites';
import { sportLabel } from '../../lib/format';
import { SPORT_TAB_LABELS, SPORT_TAB_SHORT } from '../../lib/liveConfig';
import { teamText, useNewsArt } from '../../lib/newsArtStore';
import { categoryOf, newsCategory } from '../../lib/newsCategory';
import { ageFrom } from '../../lib/newsFormat';
import { ageClock } from '../../lib/pageClock';
import type { SportTab } from '../../lib/sportTabs';
import { steady } from '../../lib/steady';
import { listLooks, rowLooks } from '../../lib/thumb/looks';
import { PHONE_CARD_THUMB, PHONE_LEAD_CRESTS, PHONE_LEAD_THUMB } from '../../lib/thumb/newsSizes';
import { PHONE_CLIP } from '../../lib/thumb/sizes';
import { usePagedNews } from '../../lib/useNews';
import type { Clip, GameView, NewsFeedPref, NewsView } from '../../types';
import {
  Choices,
  FiltersButton,
  PageChrome,
  RailChip,
  RemoveChip,
  SectionHead,
  SettingsButton,
  TopBar,
} from '../chrome';
import {
  headlineText,
  leadSize,
  NEWS_LISTS,
  NEWS_PUBLISHERS,
  NEWS_START,
  newsLayout,
  newsSport,
  NO_NEWS_FILTERS,
  onNewsPage,
  type NewsPublisher,
  type PhoneNewsFilters,
} from '../lib/news';
import { Sheet } from '../parts';
import { ClipCard, PhoneClipFilters, PhoneClips } from './LiveBoard';
import { NewsRail } from './NewsRail';

const TABS = Object.keys(SPORT_TAB_LABELS) as SportTab[];
const PUBLISHERS = Object.keys(NEWS_PUBLISHERS) as NewsPublisher[];
const Rail = steady(NewsRail);
const Clips = steady(PhoneClips);
const AllClips = steady(ClipList);

/**
 * Phone News (ez-033): one rail picks the list. Top stories and My teams open on a big story, then
 * rows with the 140 px thumbnail, the clips, and the older stories by day. Sport, publisher and
 * team are in the Filters sheet; the counts and the feeds' health close the page.
 *
 * It is drawn every second for the ages. The stories and the clips get the time their own age last
 * changed, so they are not (ez-039).
 */
export function News({
  bridge,
  now,
  newsRev = 0,
  games,
  feeds = [],
  favorites = [],
  clips = [],
  strip = 'hidden',
  wallIds = [],
  filters: controlled,
  onFilters,
  onOpen,
  onFeeds,
  onFeedStatus,
  onPlayClip,
  onClipSettings,
  onFavorites,
  onSettings,
}: {
  bridge: Bridge;
  now: number;
  newsRev?: number;
  games: GameView[];
  feeds?: NewsFeedPref[];
  favorites?: FavoriteTeam[];
  clips?: readonly Clip[];
  /** Game ids currently open on the multiview wall. */
  wallIds?: readonly string[];
  /** What the clips section shows (`clipStrip`). `hidden`: no channel is on, so there is no list. */
  strip?: ClipStrip;
  filters?: PhoneNewsFilters;
  onFilters?: (next: PhoneNewsFilters) => void;
  onOpen: (id: string) => void;
  onFeeds: () => void;
  /** Opens the feed status sheet (MobileApp draws it above the nav, like the story sheet). */
  onFeedStatus?: () => void;
  onPlayClip?: (id: string) => void;
  /** Settings › News & clips. */
  onClipSettings?: () => void;
  /** Settings › Favorites. */
  onFavorites?: () => void;
  onSettings?: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [own, setOwn] = useState<PhoneNewsFilters>(NEWS_START);
  const [filtering, setFiltering] = useState(false);
  useBackLayer(filtering, () => setFiltering(false), BACK.gameSheet);
  const picked = controlled ?? own;
  // The clips list goes with its last channel.
  const filters =
    picked.list === 'clips' && strip === 'hidden' ? { ...picked, list: 'top' as const } : picked;
  const { list, sport, publisher, team } = filters;
  const setFilters = (patch: Partial<PhoneNewsFilters>) => {
    const next = { ...filters, ...patch };
    setOwn(next);
    onFilters?.(next);
  };
  // Another list, or a filter: it starts at its top.
  useLayoutEffect(() => {
    const page = root.current?.closest<HTMLElement>('.m-page');
    if (page) page.scrollTop = 0;
  }, [list, sport, publisher, team]);

  const { page, all, canMore, more, error, retry } = usePagedNews(
    bridge,
    {
      sport: newsSport(sport),
      source: publisher === 'user' ? 'user' : null,
      myTeams: list === 'mine',
      team: team !== 'any' ? team : null,
    },
    newsRev,
    publisher,
  );
  const items = useMemo(
    () => all.filter((item) => onNewsPage(item, { list, sport, publisher, team })),
    [all, list, sport, publisher, team],
  );
  /** When this day began. The days of the page need no more of the time. */
  const today = new Date(now).setHours(0, 0, 0, 0);
  const parted = list === 'top' && strip === 'list';
  const { lead, days, looks } = useMemo(() => {
    const layout = newsLayout(items, today, parted);
    // One list in reading order (ez-012 §8): no card shares a look with the card above it.
    const order = [...layout.lead, ...layout.days.flatMap((day) => day.items)];
    const picks = listLooks(order.map((item) => item.id));
    return { ...layout, looks: new Map(order.map((item, i) => [item.id, picks[i]])) };
  }, [items, today, parted]);

  const art = useNewsArt();
  const favs = favorites.slice(0, 4);
  const { named, teamsOf } = useMemo(() => {
    /** Team id → its name. A team the app can't name is left out: with live scores its id is a number. */
    const names = new Map<string, string>();
    for (const item of all) {
      for (const id of item.teams) {
        const name = names.has(id) ? null : teamText(art, id, item.sport);
        if (name) names.set(id, name);
      }
    }
    return {
      named: names,
      teamsOf: new Map(
        all.map((item) => [item.id, item.teams.flatMap((id) => teamText(art, id, item.sport) ?? [])]),
      ),
    };
  }, [all, art]);
  const teams = [...named].slice(0, 40);
  const teamName = (id: string) =>
    favs.find((t) => t.id === id)?.abbr ?? named.get(id) ?? teamText(art, id, null) ?? id;
  if (team !== 'any' && !favs.some((t) => t.id === team) && !teams.some(([id]) => id === team))
    teams.unshift([team, teamName(team)]);

  const updated = page?.updatedAt != null ? ageFrom(now, page.updatedAt) : null;
  const feedsOn = feeds.filter((feed) => feed.enabled).length;
  const on = [
    sport !== 'all' && { label: SPORT_TAB_SHORT[sport], off: { sport: NO_NEWS_FILTERS.sport } },
    publisher !== 'all' && {
      label: NEWS_PUBLISHERS[publisher],
      off: { publisher: NO_NEWS_FILTERS.publisher },
    },
    team !== 'any' && { label: teamName(team), off: { team: NO_NEWS_FILTERS.team } },
  ].filter((filter) => filter !== false);
  const stories = page?.counts.stories ?? items.length;
  const feedsOnCount = page?.counts.feedsOn ?? feedsOn;
  const mine = page?.counts.forYourTeams ?? items.filter((item) => item.yourTeam).length;
  const failing = page?.failing ?? 0;

  let empty: ReactNode = null;
  if (feeds.length > 0 && feedsOn === 0) {
    empty = (
      <>
        All feeds are off. Turn one on in Manage feeds.
        <button type="button" className="m-btn sm" onClick={onFeeds}>
          Manage feeds
        </button>
      </>
    );
  } else if (error) empty = null;
  else if (page == null) empty = 'Getting headlines…';
  else if (items.length === 0) {
    if (on.length > 0) {
      empty = (
        <>
          No stories match.
          <button type="button" className="m-btn sm" onClick={() => setFilters(NO_NEWS_FILTERS)}>
            Clear filters
          </button>
        </>
      );
    } else if (list === 'mine') {
      empty =
        favorites.length > 0 ? (
          'No stories for your teams yet.'
        ) : (
          <>
            Star a team, and its stories are listed here.
            {onFavorites && (
              <button type="button" className="m-btn sm" onClick={onFavorites}>
                Open Favorites
              </button>
            )}
          </>
        );
    } else empty = 'No stories yet.';
  }

  const story = (item: NewsView): StoryProps => ({
    item,
    now: ageClock([item], now),
    game: games.find((g) => g.id === item.gameId),
    look: looks.get(item.id),
    teams: teamsOf.get(item.id) ?? NO_NAMES,
    onOpen,
  });
  const clipsAt = ageClock(clips, now);
  return (
    <div ref={root} className="m-page-in m-news">
      <PageChrome>
        <TopBar>
          {list !== 'clips' && <FiltersButton on={on.length} onClick={() => setFiltering(true)} />}
          <SettingsButton onClick={() => onSettings?.()} />
        </TopBar>
        <h1 className="m-landtitle" id="m-news-t">
          News
        </h1>
        <Rail
          list={list}
          clips={strip !== 'hidden'}
          onList={(next) => setFilters({ list: next })}
          onFeeds={onFeeds}
        />
      </PageChrome>
      {list === 'clips' ? (
        <AllClips
          strip={strip}
          clips={clips}
          games={games}
          now={clipsAt}
          favorites={favorites}
          wallIds={wallIds}
          onPlay={(id) => onPlayClip?.(id)}
          onSettings={() => onClipSettings?.()}
        />
      ) : (
        <>
          {on.length > 0 && (
            <div className="m-news-on" role="group" aria-label="Filters that are on">
              {on.map(({ label, off }) => (
                <RemoveChip key={label} label={label} onClick={() => setFilters(off)} />
              ))}
            </div>
          )}
          {failing > 0 && (
            <p className="m-news-attn">
              <button type="button" onClick={onFeeds}>
                {failing} {failing === 1 ? 'feed needs attention' : 'feeds need attention'} ›
              </button>
            </p>
          )}
          {page?.stale && (
            <p role="status" className="m-news-stale">
              Can't reach the feeds right now · showing what was saved {updated ?? 'earlier'}
            </p>
          )}
          {error && (
            <p role="status" className="m-news-empty">
              Can't read the headlines. {error}
              <button type="button" className="m-btn sm" onClick={retry}>
                Try again
              </button>
            </p>
          )}
          {empty ? (
            <p role="status" className="m-news-empty">
              {empty}
            </p>
          ) : (
            lead.length > 0 && (
              <section className="m-daysec" aria-label={NEWS_LISTS[list]}>
                <ul className="m-news-list lead">
                  {lead.map((item, i) => (
                    <li key={item.id}>
                      {i === 0 ? (
                        <LeadStory {...story(item)} top={list === 'top'} />
                      ) : (
                        <StoryRow {...story(item)} />
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )
          )}
          {list === 'top' && strip === 'list' && (
            <Clips
              strip={strip}
              clips={clips}
              games={games}
              now={clipsAt}
              favorites={favorites}
              wallIds={wallIds}
              onPlay={(id) => onPlayClip?.(id)}
              onAll={() => setFilters({ list: 'clips' })}
              onSettings={() => onClipSettings?.()}
            />
          )}
          {!empty &&
            days.map((day) => (
              <section key={day.name} className="m-daysec" aria-label={day.name}>
                <SectionHead title={day.name} />
                <ul className="m-news-list">
                  {day.items.map((item) => (
                    <li key={item.id}>
                      <StoryRow {...story(item)} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          {canMore && items.length > 0 && !empty && (
            <button type="button" className="m-btn m-news-more" onClick={more}>
              Show more
            </button>
          )}
          <footer className="m-news-foot">
            <p className="m-news-counts">
              <span>
                <b>{stories}</b> {stories === 1 ? 'story' : 'stories'}
              </span>
              <span>
                <b>{feedsOnCount}</b> {feedsOnCount === 1 ? 'feed' : 'feeds'} on
              </span>
              <span>
                <b>{mine}</b> for your teams
              </span>
            </p>
            <div className="m-news-bar">
              <p>{updated ? `Updated ${updated}` : ''}</p>
              <button type="button" className="m-btn sm ghost" aria-haspopup="dialog" onClick={onFeedStatus}>
                Feed status
              </button>
            </div>
          </footer>
        </>
      )}
      {filtering && (
        <NewsFilterSheet
          filters={filters}
          favorites={favs}
          teams={teams}
          filtered={on.length > 0}
          onChange={setFilters}
          onClose={() => setFiltering(false)}
        />
      )}
    </div>
  );
}

/** Every clip, two side by side. */
function ClipList({
  strip,
  clips,
  games,
  now,
  favorites,
  wallIds,
  onPlay,
  onSettings,
}: {
  strip: ClipStrip;
  clips: readonly Clip[];
  games: readonly GameView[];
  now: number;
  favorites: readonly FavoriteTeam[];
  wallIds: readonly string[];
  onPlay: (id: string) => void;
  onSettings: () => void;
}) {
  const [filter, setFilter] = useState<ClipFilter>('all');
  if (strip !== 'list')
    return (
      <PhoneClips
        strip={strip}
        clips={clips}
        games={games}
        now={now}
        favorites={favorites}
        wallIds={wallIds}
        onPlay={onPlay}
        onSettings={onSettings}
      />
    );
  const shown = filterClips(clips, filter, games, favorites, new Set(wallIds));
  const looks = rowLooks(shown.map((clip) => clip.id));
  return (
    <section className="m-lsec" aria-labelledby="m-cliplist-h">
      <SectionHead
        id="m-cliplist-h"
        title={CLIP_TEXT.title}
        note={CLIP_TEXT.phoneNote}
        count={`${shown.length} ${shown.length === 1 ? 'clip' : 'clips'}`}
      />
      <PhoneClipFilters filter={filter} onFilter={setFilter} />
      {shown.length === 0 ? (
        <p className="m-empty">{clipFilterEmpty(filter)}</p>
      ) : (
        <ul className="m-clipgrid">
          {shown.map((clip, i) => (
            <ClipCard
              key={clip.id}
              clip={clip}
              game={gameOfClip(clip, games)}
              now={ageClock([clip], now)}
              look={looks[i]}
              width={PHONE_CLIP.grid}
              onPlay={onPlay}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Everything the stories can be narrowed by. The list itself is on the rail. */
function NewsFilterSheet({
  filters,
  favorites,
  teams,
  filtered,
  onChange,
  onClose,
}: {
  filters: PhoneNewsFilters;
  /** The first of the starred teams, each its own button. */
  favorites: readonly FavoriteTeam[];
  /** The teams of the stories on the page: id and name. */
  teams: readonly (readonly [string, string])[];
  filtered: boolean;
  onChange: (patch: Partial<PhoneNewsFilters>) => void;
  onClose: () => void;
}) {
  const { sport, publisher, team } = filters;
  return (
    <Sheet id="m-nfilters" title="Filters" kicker="News" onClose={onClose} className="m-insheet">
      <Choices
        label="Sport"
        options={TABS.map((id) => ({ id, label: SPORT_TAB_LABELS[id] }))}
        value={sport}
        onPick={(id) => onChange({ sport: id })}
      />
      <Choices
        label="Publisher"
        options={PUBLISHERS.map((id) => ({ id, label: NEWS_PUBLISHERS[id] }))}
        value={publisher}
        onPick={(id) => onChange({ publisher: id })}
      />
      {(favorites.length > 0 || teams.length > 0) && (
        <section className="m-fset">
          <h3 aria-hidden="true">Team</h3>
          <div className="m-fset-c" role="group" aria-label="Team">
            {favorites.map((fav) => (
              <RailChip
                key={`${fav.sport}:${fav.id}`}
                tone="amber"
                on={team === fav.id}
                name={fav.name || fav.abbr}
                onClick={() => onChange({ team: team === fav.id ? 'any' : fav.id })}
              >
                {fav.abbr}
              </RailChip>
            ))}
            <select
              className="m-news-any"
              aria-label="Any team"
              value={favorites.some((t) => t.id === team) ? 'any' : team}
              onChange={(e) => onChange({ team: e.target.value })}
            >
              <option value="any">Any team</option>
              {teams.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        </section>
      )}
      <div className="m-fset-end">
        <button
          type="button"
          className="m-btn sm ghost"
          disabled={!filtered}
          onClick={() => onChange(NO_NEWS_FILTERS)}
        >
          Clear filters
        </button>
        <button type="button" className="m-btn sm pri" onClick={onClose}>
          Done
        </button>
      </div>
    </Sheet>
  );
}

const NO_NAMES: readonly string[] = [];

interface StoryProps {
  item: NewsView;
  now: number;
  game?: GameView;
  look?: number;
  /** The names of the story's teams. */
  teams: readonly string[];
  onOpen: (id: string) => void;
}

/** The newest story, on its own art: the crests over the picture, the words under them. */
const LeadStory = memo(function LeadStory({
  item,
  now,
  game,
  look,
  teams,
  top,
  onOpen,
}: StoryProps & { top: boolean }) {
  const category = newsCategory(categoryOf(item.headline, item.sport));
  return (
    <button type="button" className="m-nlead" onClick={() => onOpen(item.id)}>
      <FillNewsThumb
        story={item}
        width={PHONE_LEAD_THUMB}
        look={look}
        crests={PHONE_LEAD_CRESTS}
        className="m-nlead-art"
      />
      <span className="m-nlead-b">
        <span className="m-ncard-chips">
          {top && <span className="top">Top story</span>}
          {/* The word the smaller pictures carry. "News" says nothing here. */}
          {category.key !== 'general' && (
            <span
              className="cat"
              aria-hidden="true"
              style={{ ['--cc' as string]: category.color } as CSSProperties}
            >
              {category.word}
            </span>
          )}
          <StoryTags item={item} game={game} />
        </span>
        <span className={`m-nlead-h ${leadSize(item.headline)}`}>{headlineText(item.headline)}</span>
        <StoryMeta item={item} now={now} />
        <StoryFoot item={item} teams={teams} />
      </span>
    </button>
  );
});

const StoryRow = memo(function StoryRow({ item, now, game, look, teams, onOpen }: StoryProps) {
  return (
    <button type="button" className="m-ncard" onClick={() => onOpen(item.id)}>
      <NewsThumb story={item} width={PHONE_CARD_THUMB} look={look} className="m-ncard-t" />
      <span className="m-ncard-b">
        <StoryMeta item={item} now={now} />
        <span className="m-ncard-chips">
          <StoryTags item={item} game={game} />
        </span>
        <span className="m-ncard-h">{headlineText(item.headline)}</span>
        <StoryFoot item={item} teams={teams} />
      </span>
    </button>
  );
});

/** "ESPN College Football · 12 min ago". A long publisher gives way to the time. */
function StoryMeta({ item, now }: Pick<StoryProps, 'item' | 'now'>) {
  return (
    <span className="m-ncard-m">
      <span>{item.source}</span>
      <span> · {ageFrom(now, item.at)}</span>
    </span>
  );
}

function StoryTags({ item, game }: Pick<StoryProps, 'item' | 'game'>) {
  return (
    <>
      {item.yourTeam && <span className="mine">YOUR TEAM</span>}
      {(item.onTile != null || game?.status === 'in_progress') && <span className="now">ON NOW</span>}
    </>
  );
}

/** The sport, the teams, and how many other publishers have the story. */
function StoryFoot({ item, teams }: Pick<StoryProps, 'item' | 'teams'>) {
  const extra = item.alsoIn.length;
  return (
    <span className="m-ncard-s">
      {item.sport && <span>{sportLabel(item.sport)}</span>}
      {teams.map((team) => (
        <span key={team}>{team}</span>
      ))}
      {extra > 0 && (
        <span>
          +{extra} {extra === 1 ? 'source' : 'sources'}
        </span>
      )}
    </span>
  );
}
