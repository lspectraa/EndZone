import { useState } from 'react';
import type { Bridge } from '../../bridge';
import { TeamLogo } from '../../components/TeamLogo';
import { BACK, useBackLayer } from '../../lib/backStack';
import { kickoffLabel } from '../../lib/format';
import type { GameView, Settings, TileView, UiSnapshot } from '../../types';
import { PhoneGameSheet } from '../GameSheet';
import { Icon } from '../parts';
import {
  filterGames,
  groupGames,
  isFavoriteGame,
  statusLine,
  unplayable,
  UNPLAYABLE_TEXT,
  type GameFilter,
} from '../lib/view';

interface Props {
  snap: UiSnapshot;
  settings: Settings;
  shown: number[];
  pendingId: string | null;
  onAdd: (tile: number) => void;
  onFind: (g: GameView) => void;
  onOpenTile: (tile: number) => void;
  onMultiview: () => void;
  bridge?: Bridge | null;
}

/** All games, folded onto the Live page until the full one-page layout lands. */
export function LiveGames({
  snap,
  settings,
  shown,
  pendingId,
  onAdd,
  onFind,
  onOpenTile,
  onMultiview,
  bridge = null,
}: Props) {
  const [f, setF] = useState<GameFilter>('all');
  const [sheet, setSheet] = useState<string | null>(null);
  const sheetGame = sheet ? snap.games.find((g) => g.id === sheet) : undefined;
  useBackLayer(sheetGame != null, () => setSheet(null), BACK.gameSheet);
  const isFav = (g: GameView) => isFavoriteGame(g, settings.favoriteTeams);
  const list = filterGames(snap.games, f, isFav);
  const groups = groupGames(list);
  const liveN = filterGames(snap.games, 'live', isFav).length;
  const chips: [GameFilter, string][] = [
    ['all', 'All'],
    ['live', `Live · ${liveN}`],
    ['later', 'Later'],
    ['final', 'Final'],
    ['fav', '★ Favorites'],
  ];
  const sections: [string, GameView[]][] = [
    ['Live now', groups.live],
    ['Half & delayed', groups.paused],
    ['Later', groups.later],
    ['Final', groups.final],
  ];
  return (
    <div className="m-games" id="m-games">
      <h2 className="m-cardh" id="m-games-t">
        All games
      </h2>
      <div className="m-chips" role="group" aria-label="Filter games">
        {chips.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={f === id} onClick={() => setF(id)}>
            {label}
          </button>
        ))}
      </div>
      {list.length === 0 && <p className="m-empty">No games here.</p>}
      {sections.map(([title, gs]) =>
        gs.length === 0 ? null : (
          <section key={title} className="m-gsec" aria-label={title}>
            <h3 className="m-gsec-h">
              {title} <small>{gs.length}</small>
            </h3>
            <ul>
              {gs.map((g) => (
                <GameRow
                  key={g.id}
                  g={g}
                  snap={snap}
                  shown={shown}
                  pending={pendingId === g.id}
                  onAdd={onAdd}
                  onFind={onFind}
                  onOpenTile={onOpenTile}
                  onDetails={(game) => setSheet(game.id)}
                />
              ))}
            </ul>
          </section>
        ),
      )}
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
      {sheetGame ? (
        <PhoneGameSheet
          game={sheetGame}
          snap={snap}
          bridge={bridge}
          headlines={snap.news}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </div>
  );
}

function GameRow({
  g,
  snap,
  shown,

  pending,
  onAdd,
  onFind,
  onOpenTile,
  onDetails,
}: {
  g: GameView;
  snap: UiSnapshot;
  shown: number[];
  pending: boolean;
  onAdd: (tile: number) => void;
  onFind: (g: GameView) => void;
  onOpenTile: (tile: number) => void;
  onDetails: (g: GameView) => void;
}) {
  const tile: TileView | undefined = snap.tiles.find((t) => t.gameId === g.id && t.source);
  const on = tile ? shown.includes(tile.index) : false;
  const why = tile ? unplayable(tile) : null;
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
  let action;
  if (tile && on) {
    action = (
      <button
        type="button"
        className="m-gact on"
        onClick={() => onOpenTile(tile.index)}
        aria-label={`Tile ${tile.index + 1}, on screen. Watch`}
      >
        <Icon name="check" />
        <small>T{tile.index + 1}</small>
      </button>
    );
  } else if (tile && why) {
    action = (
      <span className="m-gact off" title={UNPLAYABLE_TEXT[why]}>
        <small>{why === 'desktop_only' ? 'Desktop' : 'mpv'}</small>
        <span className="sr-only">{UNPLAYABLE_TEXT[why]}</span>
      </span>
    );
  } else if (tile) {
    action = (
      <button
        type="button"
        className="m-gact"
        onClick={() => onAdd(tile.index)}
        aria-label={`Put ${g.away.abbr}–${g.home.abbr} on screen`}
      >
        <Icon name="plus" />
        <small>Add</small>
      </button>
    );
  } else {
    action = (
      <button
        type="button"
        className="m-gact"
        disabled={pending || g.status === 'final'}
        onClick={() => onFind(g)}
        aria-label={`Find a stream for ${g.away.abbr}–${g.home.abbr}`}
      >
        <Icon name="plug" />
        <small>{pending ? '…' : 'Find'}</small>
      </button>
    );
  }
  return (
    <li className={`m-grow${on ? ' on' : ''}`}>
      <button type="button" className="m-grow-teams" onClick={() => onDetails(g)}>
        {team(g.away, g.awayScore, g.homeScore)}
        {team(g.home, g.homeScore, g.awayScore)}
        <span className="sr-only">
          Details for {g.away.abbr}–{g.home.abbr}
        </span>
      </button>
      <span className="m-grow-st">
        <b>{g.status === 'scheduled' ? kickoffLabel(g.startsAt) : statusLine(g, tile, snap.now)}</b>
        {tag && <span className={`m-tag${tag === 'Break' ? ' ghost' : ''}`}>{tag}</span>}
      </span>
      {action}
    </li>
  );
}
