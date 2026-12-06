import type { GameView } from '../types';
import { fieldSpot, redZoneSpan } from '../lib/hero';
import { themeFor } from '../lib/sportTheme';

/** Same strip math the hero field used: 0..100 from the away goal line. */
const onStrip = (spot: number) => 8 + spot * 0.84;

function idle(g: GameView): string | null {
  if (g.breakState === 'break') return `Commercial · ${g.clockLabel}`;
  if (g.status === 'halftime') return 'Halftime · back when play resumes';
  if (g.status === 'intermission') return 'Intermission · back when play resumes';
  if (g.status !== 'in_progress') return g.clockLabel;
  return null;
}

/** The live situation under a hero. Extra rows appear only when the feed sent them. */
export function SituationBar({ game, spoilerFree, mob = false }: { game: GameView; spoilerFree: boolean; mob?: boolean }) {
  const theme = themeFor(game.sport);
  if (spoilerFree) {
    return (
      <div className={`sbar sb-${theme} sf${mob ? ' mob' : ''}`}>
        <span>
          {game.clockLabel} · situation hidden · spoiler-free
        </span>
      </div>
    );
  }
  const quiet = idle(game);
  if (quiet) {
    return (
      <div className={`sbar sb-${theme} idle${mob ? ' mob' : ''}`}>
        <span>{quiet}</span>
      </div>
    );
  }
  if (theme === 'football') return <Football game={game} mob={mob} />;
  if (theme === 'hoops') return <Hoops game={game} mob={mob} />;
  if (theme === 'hockey') return <Hockey game={game} mob={mob} />;
  if (theme === 'soccer') return <Soccer game={game} mob={mob} />;
  return (
    <div className={`sbar sb-${theme}${mob ? ' mob' : ''}`}>
      <span>{game.clockLabel}</span>
    </div>
  );
}

function possessor(g: GameView) {
  return g.possession === 'home' ? g.home : g.away;
}

function Football({ game, mob }: { game: GameView; mob: boolean }) {
  const parts = game.situationLabel.split(' · ').map((s) => s.trim()).filter(Boolean);
  const down = parts[0] ?? '';
  const at = parts.slice(1).join(' · ');
  const spot = fieldSpot(game);
  const rz = redZoneSpan(game);
  const who = possessor(game);
  return (
    <div className={`sbar sb-football${mob ? ' mob' : ''}`}>
      <span className="sb-dd">
        <b>{down}</b>
        {at ? <small>at {at}</small> : null}
      </span>
      <div className="sb-yard" role="img" aria-label={`${who.abbr} ball${at ? ` at the ${at}` : ''}`}>
        <span className="ez a" style={{ ['--c' as string]: game.away.color }}>
          {game.away.abbr}
        </span>
        {rz ? <span className="rz" data-rz="1" /> : null}
        {spot != null ? <span className="ball" data-spot={spot} style={{ left: `${onStrip(spot)}%` }} /> : null}
        <span className="ez h" style={{ ['--c' as string]: game.home.color }}>
          {game.home.abbr}
        </span>
      </div>
      <span className="sb-pos">{who.abbr} ball</span>
    </div>
  );
}

function Hoops({ game, mob }: { game: GameView; mob: boolean }) {
  const d = game.detail;
  const side = d?.possession ?? game.possession;
  const who = side === 'home' ? game.home : side === 'away' ? game.away : null;
  return (
    <div className={`sbar sb-hoops${mob ? ' mob' : ''}`}>
      <span>
        {d?.shot ? <b>{d.shot}</b> : null}
        {game.clockLabel}
      </span>
      {who ? <span className="sb-pos">{who.abbr} ball</span> : null}
      {d?.run ? (
        <span>
          {(d.run[0] === 'home' ? game.home : game.away).abbr} {d.run[1]} run
        </span>
      ) : null}
      {d?.fouls && !mob ? (
        <span>
          {game.away.abbr} {d.fouls[0]} {game.home.abbr} {d.fouls[1]}
        </span>
      ) : null}
    </div>
  );
}

function Hockey({ game, mob }: { game: GameView; mob: boolean }) {
  const d = game.detail;
  const pp = d?.pp === 'home' ? game.home : d?.pp === 'away' ? game.away : null;
  return (
    <div className={`sbar sb-hockey${mob ? ' mob' : ''}`}>
      <span>
        <b>{game.clockLabel}</b>
      </span>
      {pp ? (
        <span className="sb-pp">
          {pp.abbr} {mob ? 'PP' : 'power play'}
          {d?.ppt ? <em>{d.ppt}</em> : null}
        </span>
      ) : null}
      {d?.sog ? (
        <span>
          {game.away.abbr} {d.sog[0]} {game.home.abbr} {d.sog[1]}
        </span>
      ) : null}
    </div>
  );
}

/** The minute, stoppage time and cards. The clock never stops, so there is no ball or count. */
function Soccer({ game, mob }: { game: GameView; mob: boolean }) {
  const d = game.detail;
  const cards = (pair: [number, number], kind: string) =>
    `${game.away.abbr} ${pair[0]} ${game.home.abbr} ${pair[1]} ${kind}`;
  return (
    <div className={`sbar sb-soccer${mob ? ' mob' : ''}`}>
      <span>
        <b>{game.clockLabel}</b>
      </span>
      {d?.added ? <span className="sb-add">stoppage time</span> : null}
      {d?.red ? (
        <span className="sb-card" data-card="red">
          {cards(d.red, mob ? 'red' : 'red cards')}
        </span>
      ) : null}
      {d?.yellow && !mob ? (
        <span className="sb-card" data-card="yellow">
          {cards(d.yellow, 'yellow cards')}
        </span>
      ) : null}
    </div>
  );
}
