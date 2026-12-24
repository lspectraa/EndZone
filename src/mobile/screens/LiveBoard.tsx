import { useRef, type ReactNode } from 'react';
import { TeamLogo } from '../../components/TeamLogo';
import { channelAbbr, matchName, sportIdOf, starred } from '../../components/live/bits';
import { MarqueeArt } from '../../components/live/MarqueeArt';
import type { ChannelRow } from '../../components/live/ChannelGrid';
import { ClipArt } from '../../components/clips/ClipArt';
import { ADD_AT_START } from '../../lib/addAtStart';
import { listAttrs } from '../../lib/backdrop';
import { CLIP_TEXT, clipLine, clipName, type ClipStrip } from '../../lib/clips';
import { dayListCount, type DayList } from '../../lib/dayLists';
import type { FavoriteTeam } from '../../lib/favorites';
import { FOLLOW_TEXT, sameScope, type ListScope } from '../../lib/followList';
import { kickoffLabel } from '../../lib/format';
import { capGroup, groupBy, groupControlLabel, type GroupMode } from '../../lib/groupGames';
import { GAME_LIST_CAP, RECOMMENDED_TODAY, SPORT_TAB_LABELS } from '../../lib/liveConfig';
import type { LiveFilters } from '../../lib/liveFilters';
import type { Density } from '../../lib/livePrefs';
import type { Recommended } from '../../lib/recommend';
import { rowLooks } from '../../lib/thumb/looks';
import { PHONE_ART } from '../../lib/thumb/sizes';
import type { ListFollow } from '../../lib/useFollowList';
import { useRowScroll } from '../../lib/useRowScroll';
import type { LeagueTab, SportTab } from '../../lib/sportTabs';
import type { Clip, GameView, LinearChannel, TileView, UiSnapshot } from '../../types';
import { Icon } from '../parts';
import { selectable, statusLine, unplayable, UNPLAYABLE_TEXT } from '../lib/view';

/** What a game on Live can do on the phone. */
export interface LiveActions {
  onAdd: (tile: number) => void;
  onFind: (g: GameView) => void;
  onOpenTile: (tile: number) => void;
  onDetails: (g: GameView) => void;
  onToggleSelect: (g: GameView) => void;
  onToggleTeam: (team: FavoriteTeam) => void;
}

/** The phone's own Live context: what is on screen and which games are being looked up. */
export interface LiveCtx {
  snap: UiSnapshot;
  shown: number[];
  finding: ReadonlySet<string>;
  selected: ReadonlySet<string>;
  /** The selection already fills every free screen, so no other game can be picked. */
  full?: boolean;
  favorites: readonly FavoriteTeam[];
  /** Marked Add at game start (ez-020). */
  addsAtStart?: (g: GameView) => boolean;
  a: LiveActions;
}

function tileOf(snap: UiSnapshot, g: GameView): TileView | undefined {
  return snap.tiles.find((t) => t.gameId === g.id && t.source);
}

function SelectBox({ g, c }: { g: GameView; c: LiveCtx }) {
  if (!selectable(g, c)) return null;
  const on = c.selected.has(g.id);
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-disabled={!on && c.full ? true : undefined}
      className="m-sel"
      aria-label={`Select ${matchName(g)}`}
      onClick={() => c.a.onToggleSelect(g)}
    >
      <span aria-hidden="true">{on ? <Icon name="check" /> : null}</span>
    </button>
  );
}

/** On screen · Add · Find · can't play here. The same rule as the game rows had. */
export function GameAction({ g, c }: { g: GameView; c: LiveCtx }) {
  const tile = tileOf(c.snap, g);
  const on = tile ? c.shown.includes(tile.index) : false;
  const why = tile ? unplayable(tile) : null;
  const name = `${g.away.abbr}–${g.home.abbr}`;
  if (tile && on) {
    return (
      <button
        type="button"
        className="m-gact on"
        onClick={() => c.a.onOpenTile(tile.index)}
        aria-label={`Tile ${tile.index + 1}, on screen. Watch`}
      >
        <Icon name="check" />
        <small>T{tile.index + 1}</small>
      </button>
    );
  }
  if (tile && why) {
    return (
      <span className="m-gact off" title={UNPLAYABLE_TEXT[why]}>
        <small>{why === 'desktop_only' ? 'Desktop' : 'mpv'}</small>
        <span className="sr-only">{UNPLAYABLE_TEXT[why]}</span>
      </span>
    );
  }
  if (tile) {
    return (
      <button
        type="button"
        className="m-gact"
        onClick={() => c.a.onAdd(tile.index)}
        aria-label={`Put ${name} on screen`}
      >
        <Icon name="plus" />
        <small>Add</small>
      </button>
    );
  }
  const pending = c.finding.has(g.id);
  return (
    <button
      type="button"
      className="m-gact"
      disabled={pending || g.status === 'final'}
      onClick={() => c.a.onFind(g)}
      aria-label={`Find a stream for ${name}`}
    >
      <Icon name="plug" />
      <small>{pending ? '…' : 'Find'}</small>
    </button>
  );
}

function StarBtn({ team, g, c }: { team: GameView['home']; g: GameView; c: LiveCtx }) {
  const sportId = sportIdOf(g);
  const on = starred(c.favorites, sportId, team.id);
  return (
    <button
      type="button"
      className={`m-star${on ? ' on' : ''}`}
      aria-pressed={on}
      aria-label={`${on ? 'Unfavorite' : 'Favorite'} ${team.name}`}
      onClick={() => c.a.onToggleTeam({ id: team.id, name: team.name, abbr: team.abbr, sport: sportId })}
    >
      <Icon name={on ? 'starOn' : 'star'} />
    </button>
  );
}

// ---------------------------------------------------------------------------------------------
// Filter bar: sport tabs, status and league/conference chips, jump links (portrait only; S10).
// ---------------------------------------------------------------------------------------------

const JUMP_TODAY = 'm-sec-today';
const JUMP_CLIPS = 'm-sec-clips';
const JUMPS: { id: string; label: string }[] = [
  { id: 'm-sec-worth', label: 'Worth a look' },
  { id: 'm-sec-teams', label: 'Your teams' },
  { id: JUMP_TODAY, label: RECOMMENDED_TODAY.title },
  { id: JUMP_CLIPS, label: CLIP_TEXT.title },
  { id: 'm-sec-games', label: 'All games' },
  { id: 'm-sec-channels', label: 'Channels' },
];

function confLabel(id: string): string {
  if (id === 'all') return 'All';
  if (id === 'top25') return 'Top 25';
  if (id === 'mine') return '★ My teams';
  return id;
}

export function PhoneFilterBar({
  tabs,
  filters,
  counts,
  conferences,
  today = false,
  clips = false,
  onChange,
  onJump,
}: {
  tabs: readonly SportTab[];
  filters: LiveFilters;
  counts: { all: number; live: number; later: number; final: number };
  conferences: readonly string[];
  /** Recommended today is on the page, so its jump link has somewhere to go. */
  today?: boolean;
  /** The Clips section is on the page. */
  clips?: boolean;
  onChange: (next: LiveFilters) => void;
  onJump: (id: string) => void;
}) {
  const status: { id: LiveFilters['status']; name: string }[] = [
    { id: 'all', name: `All ${counts.all}` },
    { id: 'live', name: `Live ${counts.live}` },
    { id: 'later', name: `Later ${counts.later}` },
    { id: 'final', name: `Final ${counts.final}` },
  ];
  return (
    <>
      <section className="m-fbar" aria-label="Filters for this page">
        {tabs.length > 1 && (
          <div className="m-fbar-row tabs" role="group" aria-label="Sport">
            {tabs.map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={filters.sport === tab}
                onClick={() => onChange({ ...filters, sport: tab, conf: 'all' })}
              >
                {SPORT_TAB_LABELS[tab]}
              </button>
            ))}
          </div>
        )}
        <div className="m-fbar-row">
          <span role="group" aria-label="Status">
            {status.map((row) => (
              <button
                key={row.id}
                type="button"
                aria-pressed={filters.status === row.id}
                onClick={() => onChange({ ...filters, status: row.id })}
              >
                {row.name}
              </button>
            ))}
          </span>
          <span className="m-fbar-sep" aria-hidden="true" />
          <span role="group" aria-label="League or conference">
            {conferences.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={filters.conf === id}
                onClick={() => onChange({ ...filters, conf: id })}
              >
                {confLabel(id)}
              </button>
            ))}
          </span>
        </div>
      </section>
      {/* Under the sticky chips, so the bar stays two rows high while it is stuck. */}
      <nav className="m-fbar-jump" aria-label="Jump to a section">
        {JUMPS.filter((j) => (today || j.id !== JUMP_TODAY) && (clips || j.id !== JUMP_CLIPS)).map((j) => (
          <button key={j.id} type="button" onClick={() => onJump(j.id)}>
            {j.label}
          </button>
        ))}
      </nav>
    </>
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
  onPin,
  onPinnedOnly,
  onWatch,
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
  onDetails: (g: GameView) => void;
  onSources: () => void;
}) {
  return (
    <section className="m-lsec" id="m-sec-channels" aria-labelledby="m-ch-h">
      <h2 id="m-ch-h" className="m-cardh">
        Channels{' '}
        {channels.length > 0 && (
          <small>
            {channels.length} {channels.length === 1 ? 'channel' : 'channels'}
          </small>
        )}
      </h2>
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
            <button type="button" aria-pressed={!pinnedOnly} onClick={() => onPinnedOnly(false)}>
              All
            </button>
            <button type="button" aria-pressed={pinnedOnly} onClick={() => onPinnedOnly(true)}>
              Pinned {pinned.length}
            </button>
          </div>
          {rows.length === 0 && <p className="m-empty">No channel matches these filters.</p>}
          <ul className="m-chlist">
            {rows.map((row) => {
              const ch = row.channel;
              const pin = pinned.includes(row.key);
              const pending = finding.has(row.key);
              const game = row.now ?? row.next;
              return (
                <li key={row.key} className={pin ? 'pin' : undefined}>
                  <TeamLogo
                    team={{ abbr: channelAbbr(ch.name), color: 'var(--surf-3)', logo: ch.logo }}
                    size={32}
                  />
                  <span className="t">
                    <b>{ch.name}</b>
                    {game ? (
                      <button type="button" className="m-chgame" onClick={() => onDetails(game)}>
                        {game.status === 'scheduled' ? 'Next' : 'Live'} {matchName(game)}
                      </button>
                    ) : (
                      <small>{row.status === 'none' ? 'Nothing listed today' : 'Schedule not known'}</small>
                    )}
                  </span>
                  <button
                    type="button"
                    className={`m-ib${pin ? ' on' : ''}`}
                    aria-pressed={pin}
                    aria-label={`${pin ? 'Unpin' : 'Pin'} ${ch.name}`}
                    onClick={() => onPin(row.key)}
                  >
                    <Icon name="pin" />
                  </button>
                  <button
                    type="button"
                    className="m-btn xs pri"
                    disabled={finding.size > 0}
                    aria-label={pending ? `Finding ${ch.name}` : `Watch ${ch.name}`}
                    onClick={() => onWatch(ch)}
                  >
                    {pending ? '…' : 'Watch'}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Worth a look · Your teams · Recommended today
// ---------------------------------------------------------------------------------------------

function MiniTeams({ g }: { g: GameView }) {
  const held = !!g.scorePending || g.status === 'scheduled';
  const ln = (t: GameView['home'], n: number, o: number) => (
    <span className={`ln${!held && n < o ? ' trail' : ''}`}>
      <TeamLogo team={t} size={22} />
      <b>{t.abbr}</b>
      <s>{held ? '–' : n}</s>
    </span>
  );
  return (
    <span className="m-wteams">
      {ln(g.away, g.awayScore, g.homeScore)}
      {ln(g.home, g.homeScore, g.awayScore)}
    </span>
  );
}

export function PhoneWorth({ picks, c }: { picks: readonly Recommended[]; c: LiveCtx }) {
  if (picks.length === 0) return null;
  return (
    <section className="m-lsec" id="m-sec-worth" aria-labelledby="m-worth-h">
      <h2 id="m-worth-h" className="m-cardh">
        Worth a look <small>close games and ranked matchups</small>
      </h2>
      <ul className="m-worth">
        {picks.map(({ game: g, reason }) => (
          <li key={g.id} className={c.selected.has(g.id) ? 'picked' : undefined}>
            <div className="m-worth-h">
              {reason ? <span className="m-tag am">{reason}</span> : <span />}
              <SelectBox g={g} c={c} />
            </div>
            <button type="button" className="m-worth-b" onClick={() => c.a.onDetails(g)}>
              <MiniTeams g={g} />
              <small>
                {g.scorePending ? '' : g.clockLabel}
                {!g.scorePending && g.situationLabel ? ` · ${g.situationLabel}` : ''}
              </small>
              <span className="sr-only">Details for {matchName(g)}</span>
            </button>
            <GameAction g={g} c={c} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function gameForTeam(team: FavoriteTeam, games: readonly GameView[]): GameView | undefined {
  return games.find((g) => {
    if (team.sport && sportIdOf(g) !== team.sport) return false;
    return g.away.id === team.id || g.home.id === team.id;
  });
}

/**
 * A sideways row of TV cards. Touch replaces controller focus on the phone (no focus navigation
 * runs there), so the row and its cards carry no `data-focus-*` stops.
 */
function PhoneCardRow({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  useRowScroll(ref);
  return (
    <ul ref={ref} className="m-gcards m-row">
      {children}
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
    <section className="m-lsec" id="m-sec-teams" aria-labelledby="m-teams-h">
      <h2 id="m-teams-h" className="m-cardh">
        Your teams <small>starred</small>
      </h2>
      {c.favorites.length === 0 ? (
        <p className="m-empty">Star a team on a game card to follow it here.</p>
      ) : null}
      {cards.length > 0 ? (
        <PhoneCardRow>
          {cards.map((g, i) => (
            <PhoneGameCard key={g.id} g={g} c={c} col={i} look={looks[i] ?? 0} />
          ))}
        </PhoneCardRow>
      ) : null}
    </section>
  );
}

export interface PhoneFollow {
  list: ListFollow;
  onWatch: (scope: ListScope) => void;
  onGoWatch: () => void;
}

/** Under a list's title: watch it in the multiview, or go to it and stop while it is followed. */
function FollowRow({
  scope,
  title,
  list,
  onWatch,
  onGoWatch,
}: PhoneFollow & { scope: ListScope; title: string }) {
  const on = list.followed != null && sameScope(list.followed.scope, scope);
  return (
    <div className="m-gsec-a">
      {on ? (
        <>
          <button
            type="button"
            className="m-btn sm pri"
            aria-label={`${FOLLOW_TEXT.watching} ${title}, go to the multiview`}
            onClick={onGoWatch}
          >
            {FOLLOW_TEXT.watching}
          </button>
          <button
            type="button"
            className="m-btn sm"
            aria-label={`${FOLLOW_TEXT.stop} following ${title}`}
            onClick={list.stop}
          >
            {FOLLOW_TEXT.stop}
          </button>
        </>
      ) : (
        <button
          type="button"
          className="m-btn sm"
          aria-label={`${FOLLOW_TEXT.watch}: ${title}`}
          onClick={() => onWatch(scope)}
        >
          {FOLLOW_TEXT.watch}
        </button>
      )}
    </div>
  );
}

/** Recommended today (ez-021): one sideways row of cards for each part of the day. */
export function PhoneDayLists({
  lists,
  c,
  follow = null,
  chips = { sport: 'all', conf: 'all' },
}: {
  lists: readonly DayList[];
  c: LiveCtx;
  /** Watch a list in the multiview (ez-027). */
  follow?: PhoneFollow | null;
  /** The page's sport and conference chips. */
  chips?: Pick<ListScope, 'sport' | 'conf'>;
}) {
  if (lists.length === 0) return null;
  return (
    <section className="m-lsec" id="m-sec-today" aria-labelledby="m-today-h">
      <h2 id="m-today-h" className="m-cardh">
        {RECOMMENDED_TODAY.title} <small>{RECOMMENDED_TODAY.phoneNote}</small>
      </h2>
      {lists.map((list) => {
        const looks = rowLooks(list.games.map((g) => g.id));
        return (
          <section key={list.id} className="m-gsec" aria-label={list.title}>
            <h3 className="m-gsec-h">
              {list.title} <small>{dayListCount(list)}</small>
            </h3>
            {follow && <FollowRow scope={{ list: list.id, ...chips }} title={list.title} {...follow} />}
            <PhoneCardRow>
              {list.games.map((g, i) => (
                <PhoneGameCard key={g.id} g={g} c={c} col={i} look={looks[i] ?? 0} />
              ))}
            </PhoneCardRow>
          </section>
        );
      })}
    </section>
  );
}

/** Clips (ez-022): one sideways row of cards. A tap opens the player sheet. */
export function PhoneClips({
  strip,
  clips,
  games,
  now,
  onPlay,
  onSettings,
}: {
  strip: ClipStrip;
  clips: readonly Clip[];
  games: readonly GameView[];
  now: number;
  onPlay: (id: string) => void;
  /** Settings › News & clips. */
  onSettings: () => void;
}) {
  if (strip === 'hidden') return null;
  const looks = rowLooks(clips.map((c) => c.id));
  return (
    <section className="m-lsec" id="m-sec-clips" aria-labelledby="m-clips-h">
      <h2 id="m-clips-h" className="m-cardh">
        {CLIP_TEXT.title} {strip === 'list' ? <small>{CLIP_TEXT.phoneNote}</small> : null}
      </h2>
      {strip === 'list' ? (
        <PhoneCardRow>
          {clips.map((clip, i) => (
            <li key={clip.id} className="m-tv">
              <button
                type="button"
                className="m-clip"
                aria-label={clipName(clip)}
                onClick={() => onPlay(clip.id)}
              >
                <ClipArt
                  clip={clip}
                  game={games.find((g) => g.id === clip.gameId)}
                  width={PHONE_ART.w}
                  look={looks[i]}
                />
                <span className="clip-title">{clip.title}</span>
                <small className="clip-sub">{clipLine(clip, now)}</small>
              </button>
            </li>
          ))}
        </PhoneCardRow>
      ) : (
        <div className="m-lnote">
          <p>{strip === 'no_key' ? CLIP_TEXT.noKey : CLIP_TEXT.empty}</p>
          {strip === 'no_key' ? (
            <button type="button" className="m-btn sm" onClick={onSettings}>
              {CLIP_TEXT.settings}
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// All games: Group by, Cards or Rows, Your teams first, capped groups
// ---------------------------------------------------------------------------------------------

export interface PhoneGamesView {
  group: GroupMode;
  density: Density;
  mineFirst: boolean;
}

export function PhoneAllGames({
  games,
  view,
  sport,
  expanded,
  filtered,
  offSeason = [],
  c,
  onView,
  onExpand,
  onClear,
  tray,
}: {
  games: readonly GameView[];
  view: PhoneGamesView;
  sport: SportTab;
  expanded: ReadonlySet<string>;
  filtered: boolean;
  /** Followed leagues with no games today, as a plain strip in League mode. */
  offSeason?: readonly LeagueTab[];
  c: LiveCtx;
  onView: (next: PhoneGamesView) => void;
  onExpand: (key: string) => void;
  onClear: () => void;
  /** The "N on screen · Open" tray, sticky at the bottom of this section. */
  tray?: ReactNode;
}) {
  // As on the desktop: without conferences in the games, that choice would only repeat League.
  const conferences = groupControlLabel(games) === 'Conference';
  const group: GroupMode = view.group === 'conf' && !conferences ? 'league' : view.group;
  const groups = groupBy(games, group, {
    mineFirst: view.mineFirst,
    sport,
    favorites: c.favorites,
    now: c.snap.now,
    offSeason,
  });
  const playing = c.snap.tiles.filter((t) => t.source);
  const cap = view.density === 'rows' ? GAME_LIST_CAP.phoneRows : GAME_LIST_CAP.phoneCards;
  const modes: { id: GroupMode; label: string }[] = [
    { id: 'league', label: 'League' },
    { id: 'status', label: 'Status' },
    ...(conferences ? [{ id: 'conf' as const, label: 'Conference' }] : []),
    { id: 'time', label: 'Start time' },
  ];
  return (
    <section className="m-games m-lsec" id="m-sec-games" aria-labelledby="m-games-t">
      <h2 className="m-cardh" id="m-games-t">
        All games <small>{games.length}</small>
      </h2>
      <div className="m-gtool">
        <div className="m-chips" role="group" aria-label="Group by">
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-pressed={group === m.id}
              onClick={() => onView({ ...view, group: m.id })}
            >
              {m.label}
            </button>
          ))}
        </div>
        <div className="m-chips">
          <button
            type="button"
            aria-pressed={view.mineFirst}
            onClick={() => onView({ ...view, mineFirst: !view.mineFirst })}
          >
            Your teams first
          </button>
          <span role="group" aria-label="Density">
            <button
              type="button"
              aria-pressed={view.density === 'cards'}
              onClick={() => onView({ ...view, density: 'cards' })}
            >
              Cards
            </button>
            <button
              type="button"
              aria-pressed={view.density === 'rows'}
              onClick={() => onView({ ...view, density: 'rows' })}
            >
              Rows
            </button>
          </span>
          {filtered && (
            <button type="button" onClick={onClear}>
              Clear filters
            </button>
          )}
        </div>
      </div>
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
        const looks = rowLooks(shown.map((g) => g.id));
        const cards = view.density === 'cards';
        return (
          <section key={grp.key} className="m-gsec" aria-label={grp.title} {...listAttrs(grp.games, playing)}>
            <h3 className="m-gsec-h">
              {grp.title} <small>{grp.games.length}</small>
            </h3>
            {cards ? (
              <PhoneCardRow>
                {shown.map((g, i) => (
                  <PhoneGameCard key={g.id} g={g} c={c} col={i} look={looks[i] ?? 0} />
                ))}
              </PhoneCardRow>
            ) : (
              <ul>
                {shown.map((g) => (
                  <PhoneGameRow key={g.id} g={g} c={c} />
                ))}
              </ul>
            )}
            {rest > 0 && (
              <button type="button" className="m-btn sm ghost m-gmore" onClick={() => onExpand(grp.key)}>
                Show {rest} more · {grp.title}
              </button>
            )}
            {open && grp.games.length > cap && (
              <button type="button" className="m-btn sm ghost m-gmore" onClick={() => onExpand(grp.key)}>
                Show fewer
              </button>
            )}
          </section>
        );
      })}
      {tray}
    </section>
  );
}

function PhoneGameRow({ g, c }: { g: GameView; c: LiveCtx }) {
  const tile = tileOf(c.snap, g);
  const on = tile ? c.shown.includes(tile.index) : false;
  const hide = g.status === 'scheduled' || !!g.scorePending;
  const team = (tm: GameView['home'], s: number, o: number) => (
    <span className={`tm${!hide && s < o ? ' trail' : ''}`}>
      <TeamLogo team={tm} size={24} />
      {tm.rank ? <sup>{tm.rank}</sup> : null}
      <b>{tm.abbr}</b>
      <s>{hide ? '' : s}</s>
    </span>
  );
  const tag = g.redZone ? 'Red zone' : g.breakState === 'break' ? 'Break' : null;
  return (
    <li className={`m-grow${on ? ' on' : ''}${c.selected.has(g.id) ? ' picked' : ''}`}>
      <SelectBox g={g} c={c} />
      <button type="button" className="m-grow-teams" onClick={() => c.a.onDetails(g)}>
        {team(g.away, g.awayScore, g.homeScore)}
        {team(g.home, g.homeScore, g.awayScore)}
        <span className="sr-only">
          Details for {g.away.abbr}–{g.home.abbr}
        </span>
      </button>
      <span className="m-grow-st">
        <b>{g.status === 'scheduled' ? kickoffLabel(g.startsAt) : statusLine(g, tile, c.snap.now)}</b>
        {tag && <span className={`m-tag${tag === 'Break' ? ' ghost' : ''}`}>{tag}</span>}
        {c.addsAtStart?.(g) && <span className="m-tag am">{ADD_AT_START.tag}</span>}
      </span>
      <GameAction g={g} c={c} />
    </li>
  );
}

function PhoneGameCard({ g, c, col, look }: { g: GameView; c: LiveCtx; col: number; look: number }) {
  const tile = tileOf(c.snap, g);
  const on = tile ? c.shown.includes(tile.index) : false;
  return (
    <li
      className={`m-tv${on ? ' on' : ''}${c.selected.has(g.id) ? ' picked' : ''}`}
      data-col={col}
      data-look={look}
    >
      <MarqueeArt game={g} look={look} width={PHONE_ART.w} height={PHONE_ART.h} now={c.snap.now} />
      <p className="m-tv-names">
        <span>
          {g.away.rank ? <sup>{g.away.rank}</sup> : null}
          <span>{g.away.name}</span>
        </span>
        <span>
          {g.home.rank ? <sup>{g.home.rank}</sup> : null}
          <span>{g.home.name}</span>
        </span>
      </p>
      {c.addsAtStart?.(g) && <span className="m-tag am m-tv-start">{ADD_AT_START.tag}</span>}
      <div className="m-tv-f">
        <SelectBox g={g} c={c} />
        <StarBtn team={g.away} g={g} c={c} />
        <StarBtn team={g.home} g={g} c={c} />
        <button
          type="button"
          className="m-btn xs ghost"
          aria-label={`Details for ${g.away.abbr}–${g.home.abbr}`}
          onClick={() => c.a.onDetails(g)}
        >
          Details
        </button>
        <GameAction g={g} c={c} />
      </div>
    </li>
  );
}
