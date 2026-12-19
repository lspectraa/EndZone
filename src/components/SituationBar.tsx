import type { GameView } from '../types';
import { liveDown } from '../lib/field';
import { themeFor } from '../lib/sportTheme';
import { FieldIndicator } from './FieldIndicator';

function idle(g: GameView): string | null {
  if (g.breakState === 'break') return `Commercial · ${g.clockLabel}`;
  if (g.status === 'halftime') return 'Halftime · back when play resumes';
  if (g.status === 'intermission') return 'Intermission · back when play resumes';
  if (g.status !== 'in_progress') return g.clockLabel;
  return null;
}

/** The live situation under a hero. Extra rows appear only when the feed sent them. */
export function SituationBar({ game, mob = false }: { game: GameView; mob?: boolean }) {
  const theme = themeFor(game.sport);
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

function Football({ game, mob }: { game: GameView; mob: boolean }) {
  // A kickoff, punt, try, or bare spot is not a live down. Keep the quiet label
  // the break states already use, and do not paint a line of scrimmage.
  if (!liveDown(game.situationLabel)) {
    const label = game.situationLabel.trim() || game.clockLabel;
    return (
      <div className={`sbar sb-football idle${mob ? ' mob' : ''}`}>
        <span>{label}</span>
      </div>
    );
  }
  return (
    <div className={`sbar sb-football${mob ? ' mob' : ''}`}>
      <FieldIndicator game={game} mob={mob} />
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
