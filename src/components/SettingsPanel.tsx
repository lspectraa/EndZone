import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { Bridge } from '../bridge';
import { cleanSportPath } from '../bridge';
import type {
  DisplayMode,
  EspnSportPath,
  ExtraBoardSport,
  GameView,
  RosterTeam,
  Settings,
  Team,
  TileView,
} from '../types';
import { boardFor } from '../lib/boards';
import { TV_TILE_CAPS, tileCap, tvActive, zoomFor } from '../lib/tvMode';
import {
  favoriteGroups,
  favoriteKey,
  teamsForFavorites,
  visibleFavoriteTeams,
  type FavoriteTeam,
} from '../lib/favorites';
import { Dialog } from './Dialog';
import { BACK } from '../lib/backStack';
import { Heading, KickerLine } from './Heading';
import { TeamLogo } from './TeamLogo';
import {
  AUTO_LAYOUT_SETTLE_METER,
  BIG_MOMENT_HOLD_METER,
  COMMERCIAL_CHECK_METER,
  DEFAULT_DELAY_METER,
  HIGHLIGHT_METER,
  WATERMARK_METER,
  MARGIN_METER,
  PLAYS_POLL_METER,
  SCOREBOARD_POLL_METER,
  STICKINESS_METER,
  formatKnob,
  formatSeconds,
  timingMs,
  type TimingSpec,
} from '../lib/settingsControls';
import { BigSwitch, Knob, Meter, PictureCards } from './settings/controls';
import { Box, SectionHead, type SectionId } from './settings/parts';
import { sourcesSummary } from '../lib/sourcesText';
import { SourcesSection } from './settings/SourcesSection';
import { RefreshIcon } from './icons';
import { isAndroidPlatform, isSimulateUpdateEnabled, updatesShown } from '../updater/platform';
import { UPDATE_TEXT } from '../updater/text';
import type { AppUpdateState } from '../updater/useAppUpdate';
import { KEY } from '../lib/keyShortcuts';

interface Props {
  bridge: Bridge;
  settings: Settings;
  games?: GameView[];
  tiles?: TileView[];
  reducedMotion?: boolean;
  /** Section shown first (defaults to Data). */
  initialTab?: SectionId;
  /** Where the back button returns to (the phone UI returns to its Settings list). */
  closeLabel?: string;
  onChange: (s: Settings) => void;
  onClose: () => void;
  /** Opens Manage feeds (the news list lives there, not in this panel). */
  onManageFeeds?: () => void;
  onNudgeDelay?: (tile: number, deltaMs: number) => void;
  onFollowPicture?: (tile: number, follow: boolean) => void;
  /** Update check state (`useAppUpdate`); Settings › Updates shows when it is given. */
  appUpdate?: AppUpdateState;
  /**
   * The desktop shell's display info (ez-002); Settings › Controller & TV shows when it is given
   * (the desktop app and its browser preview, not the phone).
   */
  display?: DisplayMode | null;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const SECTIONS: [SectionId, string, string][] = [
  ['data', '01', 'Data'],
  ['src', '02', 'Sources'],
  ['fav', '03', 'Favorites'],
  ['dir', '04', 'Director'],
  ['bb', '05', 'Baseball'],
  ['brk', '06', 'Breaks & display'],
  ['delay', '07', 'Stream delay'],
  ['news', '08', 'News & clips'],
  ['time', '09', 'Timing'],
  ['tv', '10', 'Controller & TV'],
  ['upd', '11', 'Updates'],
];

const BOARD_SPORTS: [ExtraBoardSport, string][] = [
  ['pro_football', 'Pro football'],
  ['hockey', 'Hockey'],
  ['college_basketball', 'College basketball'],
  ['pro_basketball', 'Pro basketball'],
  ['soccer', 'Soccer'],
  ['baseball', 'Baseball'],
];

/**
 * Extra scoreboards for the ESPN adapter: a sport and a path the user types. Rows are drafts
 * until every typed path is valid; a row with no path yet is kept here and not saved.
 */
function ExtraBoards({ saved, onSave }: { saved: EspnSportPath[]; onSave: (rows: EspnSportPath[]) => void }) {
  const [rows, setRows] = useState<EspnSportPath[]>(() => saved.map((r) => ({ ...r })));
  const [errs, setErrs] = useState<(string | null)[]>([]);
  const commit = (next: EspnSportPath[]) => {
    setRows(next);
    const clean: EspnSportPath[] = [];
    const found = next.map((r) => {
      if (!r.path.trim()) return null;
      const v = cleanSportPath(r.path);
      if ('error' in v) return v.error;
      clean.push({ sport: r.sport, path: v.path });
      return null;
    });
    setErrs(found);
    if (found.some(Boolean)) return;
    const same =
      clean.length === saved.length &&
      clean.every((r, i) => r.sport === saved[i]?.sport && r.path === saved[i]?.path);
    if (!same) onSave(clean);
  };
  const edit = (i: number, patch: Partial<EspnSportPath>) =>
    rows.map((r, k) => (k === i ? { ...r, ...patch } : r));
  return (
    <Box span title="Extra scoreboards" aside="college football is built in · written as “sport/league”">
      {rows.length > 0 && (
        <ul className="list board-list">
          {rows.map((r, i) => {
            const n = i + 1;
            const errId = `set-board-err-${i}`;
            return (
              <li key={i}>
                <div className="inrow">
                  <select
                    className="inp sel"
                    aria-label={`Sport for scoreboard ${n}`}
                    value={r.sport}
                    onChange={(e) => commit(edit(i, { sport: e.target.value }))}
                  >
                    {BOARD_SPORTS.map(([v, text]) => (
                      <option key={v} value={v}>
                        {text}
                      </option>
                    ))}
                  </select>
                  <input
                    className="inp"
                    type="text"
                    aria-label={`Scoreboard path ${n}`}
                    placeholder="sport/league"
                    spellCheck={false}
                    autoComplete="off"
                    value={r.path}
                    aria-invalid={errs[i] ? true : undefined}
                    aria-describedby={errs[i] ? errId : undefined}
                    onChange={(e) => setRows(edit(i, { path: e.target.value }))}
                    onBlur={() => commit(rows)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commit(rows);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="rm-btn"
                    aria-label={`Remove scoreboard ${n}`}
                    onClick={() => {
                      setErrs((x) => x.filter((_, k) => k !== i));
                      commit(rows.filter((_, k) => k !== i));
                    }}
                  >
                    Remove
                  </button>
                </div>
                {errs[i] && (
                  <p className="err" id={errId} role="alert">
                    {errs[i]}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <button
        type="button"
        className="fbtn sm"
        onClick={() => setRows([...rows, { sport: 'baseball', path: '' }])}
      >
        <span aria-hidden="true">+ </span>Add scoreboard
      </button>
      <p className="hint">
        Favorited sports are polled on their own. EndZone ships none of these paths; type one only for a board
        that list does not cover.
      </p>
    </Box>
  );
}

/** Team buttons grouped by sport; each shows the team's logo (or its monogram). */
function FavoriteTeams({
  games,
  roster,
  saved,
  onToggle,
}: {
  games: GameView[];
  roster: RosterTeam[];
  saved: FavoriteTeam[];
  onToggle: (team: FavoriteTeam, on: boolean) => void;
}) {
  const [query, setQuery] = useState('');
  const groups = teamsForFavorites(games, roster);
  const marks = new Map<string, Pick<Team, 'abbr' | 'color' | 'logo'>>();
  const onSlate = new Set<string>();
  for (const g of games) {
    const sport = boardFor(g.sport).favoriteId;
    for (const t of [g.away, g.home]) {
      const key = favoriteKey(sport, t.id);
      marks.set(key, t);
      onSlate.add(key);
    }
  }
  for (const team of roster) {
    const key = favoriteKey(boardFor(team.sport).favoriteId, team.id);
    if (!marks.has(key)) {
      marks.set(key, { abbr: team.abbr || team.name, color: team.color, logo: team.logo });
    }
  }
  for (const team of saved) {
    const label =
      groups.find((g) => g.sportId === team.sport)?.label ??
      (team.sport ? team.sport.replaceAll('_', ' ') : 'Saved');
    let group = groups.find((g) => g.sportId === (team.sport || 'saved'));
    if (!group) {
      group = { sportId: team.sport || 'saved', label, teams: [] };
      groups.push(group);
    }
    if (!group.teams.some((t) => favoriteKey(t.sport, t.id) === favoriteKey(team.sport, team.id))) {
      group.teams.unshift(team);
    }
  }
  const shown = groups
    .map((group) => ({
      ...group,
      teams: visibleFavoriteTeams(group.teams, saved, onSlate, query),
    }))
    .filter((group) => group.teams.length > 0);
  const hidden = groups.reduce((n, group) => {
    const visible = visibleFavoriteTeams(group.teams, saved, onSlate, query).length;
    return n + Math.max(0, group.teams.length - visible);
  }, 0);
  return (
    <>
      <div className="inrow">
        <input
          className="inp"
          type="search"
          aria-label="Find a team"
          placeholder="Find a team"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {hidden > 0 && !query.trim() && shown.length > 0 && (
        <p className="hint">Search to add a team that is not playing today.</p>
      )}
      {shown.length === 0 ? (
        <p className="hint">
          {query.trim()
            ? 'No teams match.'
            : hidden > 0
              ? 'Search to add a team that is not playing today.'
              : 'Teams show up here once a score feed has loaded.'}
        </p>
      ) : (
        shown.map((group) => (
          <div key={group.sportId} className="tgroup" role="group" aria-label={group.label}>
            <span className="tgroup-l" aria-hidden="true">
              {group.label}
            </span>
            <div className="teamgrid">
              {group.teams.map((team) => {
                const key = favoriteKey(team.sport, team.id);
                const on = saved.some((t) => favoriteKey(t.sport, t.id) === key);
                const mark = marks.get(key) ?? { abbr: team.abbr || team.name, color: 'var(--surf-3)' };
                return (
                  <button
                    key={key}
                    type="button"
                    className="tbtn"
                    aria-pressed={on}
                    onClick={() => onToggle(team, on)}
                  >
                    <TeamLogo team={mark} size={46} />
                    {team.abbr || team.name}
                    {team.abbr ? <span className="sr-only">, {team.name}</span> : null}
                  </button>
                );
              })}
            </div>
          </div>
        ))
      )}
    </>
  );
}

/**
 * One timing meter: the shot-clock slider in seconds over a setting stored in ms. The value moves
 * at once; the saved (clamped) value follows from the shell.
 */
function TimingMeter({
  spec,
  stored,
  onSave,
}: {
  spec: TimingSpec;
  stored: number | undefined;
  onSave: (patch: Partial<Settings>) => void;
}) {
  const ms = timingMs(spec, stored);
  const [shown, setShown] = useState(ms / 1000);
  useEffect(() => setShown(ms / 1000), [ms]);
  return (
    <Meter
      spec={spec}
      value={shown}
      onChange={(v) => {
        setShown(v);
        onSave({ [spec.key]: Math.round(v * 1000) });
      }}
    />
  );
}

/** One tile's delay: tile radios, the knob and the follow-picture switch. */
function StreamDelay({
  tiles,
  games,
  onNudgeDelay,
  onFollowPicture,
}: {
  tiles: TileView[];
  games: GameView[];
  onNudgeDelay?: Props['onNudgeDelay'];
  onFollowPicture?: Props['onFollowPicture'];
}) {
  const live = tiles.filter((t) => t.source);
  const [sel, setSel] = useState<number | null>(
    () => (live.find((t) => t.featured) ?? live[0])?.index ?? null,
  );
  const tile = live.find((t) => t.index === sel) ?? live[0];
  // Optimistic readout: the next snapshot confirms (or corrects) it.
  const [shown, setShown] = useState<{ tile: number; ms: number; follow: boolean } | null>(null);
  useEffect(() => setShown(null), [tile?.index, tile?.delayMs, tile?.delayLocked]);
  const radios = useRef<(HTMLButtonElement | null)[]>([]);

  if (!tile) {
    return (
      <p className="hint">
        No tile has a stream yet. Save one in Sources, then put it on a tile from Live; its delay shows up
        here.
      </p>
    );
  }
  const label = (t: TileView) => {
    const g = games.find((x) => x.id === t.gameId);
    return `T${t.index + 1} · ${g ? `${g.away.abbr}–${g.home.abbr}` : (t.source?.label ?? 'stream')}`;
  };
  const dataOnly = tile.detection === 'data_only';
  const mine = shown && shown.tile === tile.index ? shown : null;
  const delayMs = mine?.ms ?? tile.delayMs;
  const following = !dataOnly && (mine ? mine.follow : tile.delayLocked !== true);
  const onRadioKey = (e: KeyboardEvent, i: number) => {
    const step = /^Arrow(Right|Down)$/.test(e.key) ? 1 : /^Arrow(Left|Up)$/.test(e.key) ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const n = (i + step + live.length) % live.length;
    radios.current[n]?.focus();
    setSel(live[n]?.index ?? null);
  };
  return (
    <>
      <div className="lbl" id="set-tile-l">
        Tile
      </div>
      <div className="tsel chips" role="radiogroup" aria-labelledby="set-tile-l">
        {live.map((t, i) => (
          <button
            key={t.index}
            ref={(el) => {
              radios.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={t.index === tile.index}
            tabIndex={t.index === tile.index ? 0 : -1}
            onClick={() => setSel(t.index)}
            onKeyDown={(e) => onRadioKey(e, i)}
          >
            {label(t)}
          </button>
        ))}
      </div>
      <div className="knobwrap">
        <Knob
          tileLabel={`tile ${tile.index + 1}`}
          delayMs={delayMs}
          disabled={following}
          onNudge={(d) => {
            setShown({ tile: tile.index, ms: delayMs + d, follow: false });
            onNudgeDelay?.(tile.index, d);
          }}
        />
        <div>
          <p className="desc">
            Stepped dial, 0.5 s detents; the arc shows 0–60 s and longer delays read m:ss (up to 10 min). ←/→
            nudge 0.5 s, PgUp/PgDn 5 s, Home resets to 0.
          </p>
          <BigSwitch
            label="Follow picture (auto)"
            description={
              dataOnly
                ? 'No frame access on this tile: set the delay by hand.'
                : following
                  ? 'Break detection lines the delay up from the on-screen clock. Turn off to set it by hand.'
                  : `Delay held at ${formatKnob(delayMs)}. Turn on to line it up from the picture again.`
            }
            checked={following}
            disabled={dataOnly}
            onChange={(on) => {
              setShown({ tile: tile.index, ms: delayMs, follow: on });
              onFollowPicture?.(tile.index, on);
            }}
          />
        </div>
      </div>
    </>
  );
}

export function SettingsPanel({
  bridge,
  settings: s,
  games = [],
  tiles = [],
  reducedMotion = false,
  initialTab = 'data',
  closeLabel = 'Live',
  onChange,
  onClose,
  onManageFeeds,
  onNudgeDelay,
  onFollowPicture,
  appUpdate,
  display,
}: Props) {
  const sections = SECTIONS.filter(
    ([id]) =>
      (id !== 'upd' || (appUpdate != null && updatesShown())) && (id !== 'tv' || display !== undefined),
  );
  const total = sections.length;
  /** The optional sections take the next number after the ones shown. */
  const numberOf = (id: SectionId) => String(sections.findIndex(([s]) => s === id) + 1).padStart(2, '0');
  const gameMode = display?.gameMode.detected === true;
  const tvOn = tvActive(s.tvMode, gameMode);
  const [tab, setTab] = useState<SectionId>(initialTab);
  const [cfbdKey, setCfbdKey] = useState('');
  const [ytKey, setYtKey] = useState('');
  const [playlist, setPlaylist] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [srcSummary, setSrcSummary] = useState('');
  const [roster, setRoster] = useState<RosterTeam[]>([]);
  useEffect(() => {
    if (tab !== 'fav') return;
    let live = true;
    const load = () => {
      void bridge
        .teamCatalog()
        .then((rows) => {
          if (live) setRoster(rows);
        })
        .catch(() => undefined);
    };
    load();
    const id = window.setInterval(load, 5_000);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [bridge, tab]);
  useEffect(() => {
    let live = true;
    void bridge
      .listSources()
      .then((st) => live && setSrcSummary(sourcesSummary(st.entries ?? [])))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [bridge]);
  // The meters move at once; the saved value follows from the shell.
  const [margin, setMargin] = useState(s.directorMargin);
  const [sticky, setSticky] = useState(s.directorStickiness);
  const [highlight, setHighlight] = useState(s.highlightDiscount);
  const [wmConf, setWmConf] = useState(s.watermarkConfidence);
  useEffect(() => setMargin(s.directorMargin), [s.directorMargin]);
  useEffect(() => setSticky(s.directorStickiness), [s.directorStickiness]);
  useEffect(() => setHighlight(s.highlightDiscount), [s.highlightDiscount]);
  useEffect(() => setWmConf(s.watermarkConfidence), [s.watermarkConfidence]);
  // Entrance motion plays once per open, never under reduced motion.
  const [enter] = useState(!reducedMotion);
  const [panelKey, setPanelKey] = useState(0);
  const tabRefs = useRef<Partial<Record<SectionId, HTMLButtonElement | null>>>({});

  const save = async (patch: Partial<Settings>) => {
    setErr(null);
    try {
      onChange(await bridge.saveSettings(patch));
    } catch (e) {
      setErr(errText(e));
    }
  };
  const saveSecret = async (kind: 'cfbd' | 'youtube', value: string, clear: () => void) => {
    setErr(null);
    try {
      onChange(await bridge.setSecret(kind, value));
      clear();
    } catch (e) {
      setErr(errText(e));
    }
  };

  const select = (id: SectionId, focus = false) => {
    if (id !== tab) {
      setTab(id);
      setPanelKey((k) => k + 1);
    }
    if (focus) tabRefs.current[id]?.focus();
  };
  const onMenuKey = (e: KeyboardEvent) => {
    const i = sections.findIndex(([id]) => id === tab);
    let n: number | null = null;
    if (e.key === 'ArrowDown') n = (i + 1) % sections.length;
    else if (e.key === 'ArrowUp') n = (i + sections.length - 1) % sections.length;
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = sections.length - 1;
    if (n == null) return;
    e.preventDefault();
    const next = sections[n];
    if (next) select(next[0], true);
  };

  const delayTile = tiles.find((t) => t.source && t.featured) ?? tiles.find((t) => t.source);
  const summary: Record<SectionId, string> = {
    data: { demo: 'Demo', cfbd: 'CFBD', espn: 'ESPN' }[s.dataAdapter],
    src: srcSummary,
    fav: `${s.favoriteSports.length} sports · ${s.favoriteTeams.length} teams`,
    dir: `+${sticky + margin} to cut`,
    bb: s.baseballNoHitWatch ? 'No-hit on' : '—',
    brk: s.useMpvForTuners ? 'mpv for tuners' : 'Lower-third',
    delay: delayTile ? `T${delayTile.index + 1} ${formatKnob(delayTile.delayMs)}` : '—',
    news: `${s.newsFeeds.filter((f) => f.enabled).length} on`,
    time: `Scores every ${formatSeconds(timingMs(SCOREBOARD_POLL_METER, s.scoreboardPollMs))}`,
    tv: tvOn ? `TV on · ${Math.round(zoomFor(s.textSize, tvOn) * 100)}%` : 'TV off',
    upd: `v${appUpdate?.currentVersion ?? ''}`,
  };

  const panels: Record<SectionId, () => ReactNode> = {
    tv: () => (
      <>
        <SectionHead id="tv" n={numberOf('tv')} title="Controller & TV" total={total}>
          A controller or a Steam Deck can drive every screen: the D-pad or arrow keys move, A or Enter
          selects, B or Esc goes back. TV mode adds larger text, a focus ring that always shows and a button
          legend.
        </SectionHead>
        <div className="grid2">
          <Box span title="TV mode">
            <PictureCards
              label="TV mode"
              value={s.tvMode}
              options={[
                {
                  value: 'auto',
                  title: 'Auto',
                  sub: gameMode ? 'on · Steam Game Mode found' : 'on in Steam Game Mode',
                },
                { value: 'on', title: 'On', sub: 'arrow keys move focus' },
                { value: 'off', title: 'Off', sub: 'desktop keys as before' },
              ]}
              onChange={(v) => void save({ tvMode: v })}
            />
            <p className="note-in" role="status">
              {gameMode
                ? `Steam Game Mode detected (${display?.gameMode.signals.join(', ')}). EndZone starts fullscreen.`
                : display?.gameMode.signals.length
                  ? `Not in Game Mode (${display.gameMode.signals.join(', ')}).`
                  : 'Not in Steam Game Mode.'}{' '}
              {display?.launchFullscreen ? 'Started with --fullscreen.' : ''}
            </p>
          </Box>
          <Box title="Text size">
            <PictureCards
              label="Text size"
              value={s.textSize}
              options={[
                { value: 'auto', title: 'Auto', sub: tvOn ? 'Large in TV mode' : 'Standard' },
                { value: 'standard', title: 'Standard', sub: '100%' },
                { value: 'large', title: 'Large', sub: '110%' },
                { value: 'larger', title: 'Larger', sub: '120%' },
              ]}
              onChange={(v) => void save({ textSize: v })}
            />
            <p className="hint">Scales text and controls together in the desktop app.</p>
          </Box>
          <Box title="Tiles that play in TV mode">
            <PictureCards
              label="Tiles that play in TV mode"
              value={String(tileCap(s.tvTileCap))}
              options={TV_TILE_CAPS.map((n) => ({
                value: String(n),
                title: String(n),
                sub: n === 4 ? 'default' : n === 1 ? 'one game' : `${n} tiles`,
              }))}
              onChange={(v) => void save({ tvTileCap: Number(v) })}
            />
            <p className="hint">
              Four fills a 1280×800 screen with 2 × 2 games and keeps the Deck to four video decoders. Tiles
              off screen, and every tile but the one you hear while EndZone is hidden, stop until they show
              again.
            </p>
          </Box>
        </div>
      </>
    ),
    src: () => (
      <SourcesSection
        bridge={bridge}
        total={total}
        games={games}
        onOpenDelay={() => select('delay', true)}
        onSummary={setSrcSummary}
      />
    ),
    data: () => (
      <>
        <SectionHead id="data" n="01" title="Data" total={total}>
          Where scores come from. EndZone ships with no sources and no keys.
        </SectionHead>
        <div className="grid2">
          <Box span title="Score data source">
            <PictureCards
              label="Score data source"
              value={s.dataAdapter}
              options={[
                { value: 'demo', title: 'Demo', sub: 'fictional slate, no key', icon: <IconDemo /> },
                { value: 'cfbd', title: 'CollegeFootballData', sub: 'your own key', icon: <IconKey /> },
                {
                  value: 'espn',
                  title: 'ESPN site API',
                  sub: 'personal use · college built in',
                  icon: <IconBars />,
                },
              ]}
              onChange={(v) => {
                if (v === 'espn' && !s.espnPersonalUseAck) {
                  setErr('Confirm the personal-use notice below to enable the ESPN adapter.');
                  return;
                }
                void save({ dataAdapter: v });
              }}
            />
            {s.dataAdapter !== 'espn' && (
              <p className="note-in">
                This feed is college football. Pro football, hockey, basketball and baseball use the
                personal-use scoreboard below.
              </p>
            )}
          </Box>
          <Box title="CollegeFootballData key" aside={s.cfbdKeyHint}>
            <label className="sr-only" htmlFor="set-cfbd">
              CollegeFootballData API key
            </label>
            <div className="inrow">
              <input
                className="inp"
                id="set-cfbd"
                type="password"
                autoComplete="off"
                value={cfbdKey}
                onChange={(e) => setCfbdKey(e.target.value)}
                placeholder="Paste your own key"
              />
              <button
                type="button"
                className="fbtn sm pri"
                disabled={!cfbdKey.trim()}
                onClick={() => void saveSecret('cfbd', cfbdKey, () => setCfbdKey(''))}
              >
                Save key
              </button>
            </div>
            <p className="hint">
              Live play-by-play needs a paid CFBD tier; the scoreboard is polled once for all games.
            </p>
          </Box>
          <Box title="Personal-use adapter">
            <div className="warn">
              <BigSwitch
                label="ESPN site API adapter: personal use only"
                description="It’s undocumented and the provider’s terms of use restrict automated access. Off by default. When it’s on, the college football scoreboard is built in; pro football, hockey, basketball and baseball use scoreboards you add below."
                checked={s.espnPersonalUseAck}
                onChange={(on) =>
                  void save({
                    espnPersonalUseAck: on,
                    ...(on || s.dataAdapter !== 'espn' ? {} : { dataAdapter: 'demo' as const }),
                  })
                }
              />
            </div>
          </Box>
          <ExtraBoards
            saved={s.espnSportPaths ?? []}
            onSave={(rows) => void save({ espnSportPaths: rows })}
          />
        </div>
      </>
    ),
    fav: () => (
      <>
        <SectionHead id="fav" n="03" title="Favorites" total={total}>
          Star the sports you follow. Pick teams from the list, grouped by sport. A team with no game today
          can still be starred; search when the list is long. The director gives your teams a bonus (more when
          they are close and late), and the first sport you star a smaller one. A game gets a stream when you
          press Watch.
        </SectionHead>
        <div className="grid2">
          <Box span title="Sports">
            {favoriteGroups().map((g) => (
              <div key={g.group} className="sgrp" role="group" aria-label={g.group}>
                <span aria-hidden="true">{g.group}</span>
                <div className="chips">
                  {g.sports.map((sport) => {
                    const on = s.favoriteSports.includes(sport.id);
                    return (
                      <button
                        key={sport.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          void save({
                            favoriteSports: on
                              ? s.favoriteSports.filter((id) => id !== sport.id)
                              : [...s.favoriteSports, sport.id],
                          })
                        }
                      >
                        {sport.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </Box>
          <Box span title="Teams" aside={`${s.favoriteTeams.length} starred · up to 40`}>
            <FavoriteTeams
              games={games}
              roster={roster}
              saved={s.favoriteTeams}
              onToggle={(team, on) => {
                if (!on && s.favoriteTeams.length >= 40) {
                  setErr('You can star up to 40 teams');
                  return;
                }
                void save({
                  favoriteTeams: on
                    ? s.favoriteTeams.filter(
                        (t) => favoriteKey(t.sport, t.id) !== favoriteKey(team.sport, team.id),
                      )
                    : [...s.favoriteTeams, team],
                });
              }}
            />
          </Box>
          <Box span>
            <BigSwitch
              label="Always feature my team when close and late"
              description="Overrides the scores while a starred team's game is close in the final minutes"
              checked={s.favoriteMustFeature}
              onChange={(on) => void save({ favoriteMustFeature: on })}
            />
          </Box>
        </div>
      </>
    ),
    dir: () => (
      <>
        <SectionHead id="dir" n="04" title="Director" total={total}>
          The director scores every game on what is at stake right now (late and close, overtime, a scoring
          chance, playoffs, your teams) and features the best one. These set how hard it is to cut away.
        </SectionHead>
        <div className="grid2">
          <Box title="Switch margin" aside="points a challenger must win by · 0–40">
            <Meter
              spec={MARGIN_METER}
              value={margin}
              onChange={(v) => {
                setMargin(v);
                void save({ directorMargin: v });
              }}
            />
            <p className="hint">Auto layout also uses it: equal tiles unless one game leads by more.</p>
          </Box>
          <Box title="Auto layout wait" aside="before the grid changes shape · 0–60 s">
            <TimingMeter spec={AUTO_LAYOUT_SETTLE_METER} stored={s.autoLayoutSettleMs} onSave={save} />
            <p className="hint">
              Auto waits this long before the grid changes shape. A game in a commercial does not
              size the grid; it fills a spare slot ahead of headlines. A game that comes back joins
              at once. Switching games changes the layout with the audio. Adding or removing a
              stream still changes the layout at once.
            </p>
          </Box>
          <Box title="Stickiness" aside="bonus the featured game keeps · 0–20">
            <Meter
              spec={STICKINESS_METER}
              value={sticky}
              onChange={(v) => {
                setSticky(v);
                void save({ directorStickiness: v });
              }}
            />
          </Box>
          <Box span title="Highlight discount" aside="score multiplier for a highlight or replay · 0.1–1">
            <Meter
              spec={HIGHLIGHT_METER}
              value={highlight}
              onChange={(v) => {
                setHighlight(v);
                void save({ highlightDiscount: v });
              }}
            />
          </Box>
          <Box span title="Watermark confidence" aside="how sure the replay reader must be · 0.5–0.95">
            <Meter
              spec={WATERMARK_METER}
              value={wmConf}
              onChange={(v) => {
                setWmConf(v);
                void save({ watermarkConfidence: v });
              }}
            />
            <p className="hint">
              A decoded stream showing a REPLAY or HIGHLIGHT tag, or its network mark without the scorebug, is
              scored as a highlight (the discount above). A LIVE tag or the scorebug is live play.
            </p>
          </Box>
          <Box span>
            <BigSwitch
              label="Look ahead of delayed streams"
              description="Switch early when a big moment is about to reach a delayed stream"
              checked={s.directorLookahead}
              onChange={(on) => void save({ directorLookahead: on })}
            />
          </Box>
          <Box title="When the featured game goes to break">
            <PictureCards
              label="When the featured game goes to break"
              value={s.featuredBreakPolicy}
              options={[
                {
                  value: 'swap_to_next_best',
                  title: 'Swap in next-best',
                  sub: 'director cuts to the best live game',
                  icon: <IconSwap />,
                },
                {
                  value: 'hold_slate',
                  title: 'Hold the slate',
                  sub: '“back after break” with countdown',
                  icon: <IconSlate />,
                },
              ]}
              onChange={(v) => void save({ featuredBreakPolicy: v })}
            />
          </Box>
          <Box title="Pinning a tile">
            <PictureCards
              label="Pinning a tile"
              value={s.pinMode}
              options={[
                {
                  value: 'pause_for_tile',
                  title: 'Pause for that tile',
                  sub: 'director keeps running elsewhere',
                  icon: <IconPause />,
                },
                {
                  value: 'turn_director_off',
                  title: 'Director off',
                  sub: 'everything stays put',
                  icon: <IconPower />,
                },
              ]}
              onChange={(v) => void save({ pinMode: v })}
            />
          </Box>
        </div>
      </>
    ),
    bb: () => (
      <>
        <SectionHead id="bb" n="05" title="Baseball" total={total}>
          Breaks and features for baseball boards.
        </SectionHead>
        <div className="grid2">
          <Box span>
            <BigSwitch
              label="No-hit watch"
              description="Feature late no-hit and perfect-game bids"
              checked={s.baseballNoHitWatch}
              onChange={(on) => void save({ baseballNoHitWatch: on })}
            />
            <BigSwitch
              label="Pitching changes are breaks"
              description="Dim a tile when a new pitcher warms up mid-inning"
              checked={s.baseballPitchingChangeBreaks}
              onChange={(on) => void save({ baseballPitchingChangeBreaks: on })}
            />
          </Box>
        </div>
      </>
    ),
    brk: () => (
      <>
        <SectionHead id="brk" n="06" title="Breaks & display" total={total}>
          A tile in a commercial break keeps its picture: a lower-third shows the break, and the sound comes
          back on its own when play resumes.
        </SectionHead>
        <div className="grid2">
          <Box span>
            <BigSwitch
              label="Use mpv for MPEG-TS tuner streams"
              description="Experimental · opens a separate window"
              checked={s.useMpvForTuners}
              onChange={(on) => void save({ useMpvForTuners: on })}
            />
          </Box>
        </div>
      </>
    ),
    delay: () => (
      <>
        <SectionHead id="delay" n="07" title="Stream delay" total={total}>
          Line each tile’s picture up with the scoreboard. Each tile keeps its own delay; you can also nudge
          it on the tile itself.
        </SectionHead>
        <div className="grid2">
          <Box span title="Delay" aside="per tile · same nudge as the tile’s own controls">
            <StreamDelay
              tiles={tiles}
              games={games}
              onNudgeDelay={onNudgeDelay}
              onFollowPicture={onFollowPicture}
            />
          </Box>
        </div>
      </>
    ),
    news: () => (
      <>
        <SectionHead id="news" n="08" title="News & clips" total={total}>
          EndZone ships a few news feeds (ESPN, Yahoo Sports) that you can turn off, and no clip channels.
          Stories open in your browser.
        </SectionHead>
        <div className="grid2">
          <Box span title="News feeds" aside={`${s.newsFeeds.filter((f) => f.enabled).length} on`}>
            <p>Turn feeds on or off, change their order, or add one of your own.</p>
            <button type="button" className="fbtn sm" onClick={onManageFeeds}>
              Manage feeds
            </button>
          </Box>
          <Box title="Video API key" aside={`${s.youtubeKeyHint} · for clip playlists`}>
            <label className="sr-only" htmlFor="set-yt">
              Video API key
            </label>
            <div className="inrow">
              <input
                className="inp"
                id="set-yt"
                type="password"
                autoComplete="off"
                value={ytKey}
                onChange={(e) => setYtKey(e.target.value)}
              />
              <button
                type="button"
                className="fbtn sm pri"
                disabled={!ytKey.trim()}
                onClick={() => void saveSecret('youtube', ytKey, () => setYtKey(''))}
              >
                Save key
              </button>
            </div>
          </Box>
          <Box title="Clip playlists" aside={`${s.clipPlaylists.length} configured`}>
            <div className="inrow">
              <input
                className="inp"
                type="text"
                aria-label="Clip playlist or channel id"
                placeholder="Playlist or channel id"
                value={playlist}
                onChange={(e) => setPlaylist(e.target.value)}
              />
              <button
                type="button"
                className="fbtn sm"
                disabled={!/^[A-Za-z0-9_-]{10,64}$/.test(playlist.trim())}
                onClick={() => {
                  void save({ clipPlaylists: [...s.clipPlaylists, playlist.trim()] });
                  setPlaylist('');
                }}
              >
                Add playlist
              </button>
            </div>
          </Box>
        </div>
      </>
    ),
    time: () => (
      <>
        <SectionHead id="time" n="09" title="Timing" total={total}>
          How often EndZone checks for commercials and asks your score feed for updates, how long a big moment
          holds the big tile, and how far behind the feed a stream is assumed to run. Changes apply at once.
        </SectionHead>
        <div className="grid2">
          <Box title="Commercial check" aside="picture check per stream · 0.25–5 s">
            <TimingMeter spec={COMMERCIAL_CHECK_METER} stored={s.breakCheckMs} onSave={save} />
            <p className="hint">
              Faster notices a commercial sooner and uses more CPU. Data-only tiles follow the score feed
              instead.
            </p>
          </Box>
          <Box title="Big-moment hold" aside="stay after a score airs · 0–120 s">
            <TimingMeter spec={BIG_MOMENT_HOLD_METER} stored={s.bigMomentHoldMs} onSave={save} />
            <p className="hint">
              After a touchdown, goal or home run reaches the stream, the director stays this long before it
              cuts away again. A stronger moment elsewhere still cuts in.
            </p>
          </Box>
          <Box title="Scoreboard poll" aside="one call covers every game · 5–120 s">
            <TimingMeter spec={SCOREBOARD_POLL_METER} stored={s.scoreboardPollMs} onSave={save} />
          </Box>
          <Box title="Play-by-play poll" aside="close, late and featured games only · 5–120 s">
            <TimingMeter spec={PLAYS_POLL_METER} stored={s.playsPollMs} onSave={save} />
          </Box>
          <Box span>
            <p className="hint">
              Faster polls see a score sooner, so a big moment can be cut to before the stream shows it. They
              also spend your feed&rsquo;s monthly call budget faster; when it runs low, EndZone stretches the
              intervals on its own.
              {s.dataAdapter === 'espn' && ' The ESPN feed is asked twice as often as these times.'}
            </p>
          </Box>
          <Box
            span
            title="Default stream delay"
            aside="for streams whose delay isn’t measured or set · 0–180 s"
          >
            <TimingMeter spec={DEFAULT_DELAY_METER} stored={s.defaultStreamDelayMs} onSave={save} />
            <p className="hint">
              How far a stream&rsquo;s picture runs behind the score feed when nothing has measured it. The
              director times a big-moment cut to land before the stream shows the play. A tile&rsquo;s own
              delay (Settings &rarr; Stream delay, or the tile&rsquo;s controls) always wins.
            </p>
          </Box>
        </div>
      </>
    ),
    upd: () => {
      if (!appUpdate) return null;
      const { checkBusy, statusMessage, statusTone, currentVersion, runCheck } = appUpdate;
      return (
        <>
          <SectionHead id="upd" n={numberOf('upd')} title="Updates" total={total}>
            {UPDATE_TEXT.subtitle}. EndZone checks once, shortly after it starts; installs are signed and
            verified before they run.
          </SectionHead>
          <div className="grid2">
            <Box span title="App version" aside={`v${currentVersion}`}>
              <div className="inrow">
                <button
                  type="button"
                  className="fbtn sm pri"
                  disabled={checkBusy}
                  onClick={() => void runCheck({ silent: false })}
                >
                  <RefreshIcon />
                  {checkBusy ? UPDATE_TEXT.checking : UPDATE_TEXT.checkForUpdates}
                </button>
              </div>
              {isAndroidPlatform() && <p className="hint">{UPDATE_TEXT.androidInstallHint}</p>}
              {isSimulateUpdateEnabled() && <p className="hint">{UPDATE_TEXT.simulateNote}</p>}
              {statusMessage &&
                (statusTone === 'danger' ? (
                  <p className="set-err" role="alert">
                    {statusMessage}
                  </p>
                ) : (
                  <p className="hint" role="status">
                    {statusMessage}
                  </p>
                ))}
            </Box>
          </div>
        </>
      );
    },
  };

  return (
    <Dialog
      labelledBy="set-title"
      onClose={onClose}
      surface="set-screen"
      scrim={false}
      initialFocus='[role="tab"][aria-selected="true"]'
      backLayer={BACK.settings}
    >
      <div className="set-side">
        <button type="button" className="fbtn sm back" aria-keyshortcuts={KEY.close} onClick={onClose}>
          <span aria-hidden="true">← </span>
          {closeLabel}
          <span className="sr-only">, close settings</span>
        </button>
        <KickerLine label="Control room" decorative />
        <Heading id="set-title" lines="Settings" tone="amber" narrow run={40} animate={enter} />
        <p className="sub">Stored locally on this computer. Keys are never shown again or logged.</p>
        <div
          className="set-menu"
          role="tablist"
          aria-label="Settings sections"
          aria-orientation="vertical"
          onKeyDown={onMenuKey}
        >
          {sections.map(([id, , title], i) => (
            <button
              key={id}
              ref={(el) => {
                tabRefs.current[id] = el;
              }}
              type="button"
              role="tab"
              id={`set-tab-${id}`}
              aria-controls="set-tabpanel"
              aria-selected={tab === id}
              aria-describedby={`set-tab-${id}-sum`}
              tabIndex={tab === id ? 0 : -1}
              className={enter ? 'rise' : undefined}
              style={enter ? { animationDelay: `calc(var(--k) * ${(i * 0.04).toFixed(2)}s)` } : undefined}
              onClick={() => select(id)}
            >
              <span className="n" aria-hidden="true">
                {numberOf(id)}
              </span>
              <b>{title}</b>
              <small id={`set-tab-${id}-sum`} aria-hidden="true">
                {summary[id]}
              </small>
            </button>
          ))}
        </div>
      </div>
      <div className="set-stage">
        <div
          key={panelKey}
          className={`set-panel${enter ? ' in' : ''}`}
          id="set-tabpanel"
          role="tabpanel"
          aria-labelledby={`set-tab-${tab}`}
          tabIndex={-1}
        >
          {panels[tab]()}
        </div>
        {err && (
          <p className="set-err" role="alert">
            {err}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/* ---------- picture-card art (decoration; colours from settings.css) ---------- */

function IconDemo() {
  return (
    <svg viewBox="0 0 120 60">
      <path className="ln" d="M10 50h100" />
      <rect className="mut" x="18" y="16" width="24" height="34" />
      <rect className="mut" x="48" y="26" width="24" height="24" />
      <rect className="mut" x="78" y="8" width="24" height="42" />
    </svg>
  );
}
function IconKey() {
  return (
    <svg viewBox="0 0 120 60" className="amber-stroke">
      <circle cx="40" cy="30" r="14" />
      <path d="M52 30h50v10M90 30v8" />
    </svg>
  );
}
function IconBars() {
  return (
    <svg viewBox="0 0 120 60" className="tally-stroke wide">
      <path d="M30 50V24M60 50V10M90 50V30" />
    </svg>
  );
}
function IconSwap() {
  return (
    <svg viewBox="0 0 120 60">
      <rect className="dark" x="8" y="12" width="40" height="36" />
      <rect className="a" x="72" y="12" width="40" height="36" />
      <path className="paper-stroke" d="M52 30h14m-6-6 6 6-6 6" />
    </svg>
  );
}
function IconSlate() {
  return (
    <svg viewBox="0 0 120 60">
      <rect className="slate" x="20" y="10" width="80" height="40" />
      <text className="clock" x="60" y="36" textAnchor="middle">
        1:40
      </text>
    </svg>
  );
}
function IconPause() {
  return (
    <svg viewBox="0 0 120 60">
      <rect className="a" x="14" y="10" width="44" height="40" />
      <rect className="dark" x="64" y="10" width="42" height="18" />
      <rect className="dark" x="64" y="32" width="42" height="18" />
      <path className="ink" d="M30 20h4v20h-4zM38 20h4v20h-4z" />
    </svg>
  );
}
function IconPower() {
  return (
    <svg viewBox="0 0 120 60" className="tally-stroke">
      <circle cx="60" cy="30" r="20" />
      <path d="M60 8v20" />
    </svg>
  );
}
