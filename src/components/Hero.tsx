import { useEffect, useState, type CSSProperties } from 'react';
import type { GameView } from '../types';
import { wpPercents } from '../lib/format';
import { fieldSpot, redZoneSpan, type HeroPick } from '../lib/hero';
import { gameReason } from '../lib/recommend';
import { safeLogoSrc } from '../lib/teamLogo';
import { TeamLogo } from './TeamLogo';

/**
 * Show a "Just scored" chip in the hero after a score lands on screen (the mockup's concept chip).
 * Open product call for the owner: set to false to drop it.
 */
export const JUST_SCORED_CHIP = true;
const JUST_SCORED_MS = 12_000;

interface Props {
  pick: HeroPick;
  spoilerFree: boolean;
  pending: boolean;
  /** Included in the home selection, so this game can go to the multiview with others. */
  selected?: boolean;
  onPlay: (game: GameView) => void;
  onWatch: () => void;
  onToggleSelect?: (game: GameView) => void;
}

/** Checkbox a home surface uses to add a game to the multiview batch. */
export function SelectMark({
  title,
  selected,
  onToggle,
}: {
  title: string;
  selected: boolean;
  onToggle: () => void;
}) {
  return (
    <label className="sel">
      <input type="checkbox" checked={selected} aria-label={`Select ${title}`} onChange={onToggle} />
      {/* Both words stay in the layout so the control is always as wide as "Selected". */}
      <span className="sel-word" aria-hidden="true">
        <span>Select</span>
        <span>Selected</span>
      </span>
    </label>
  );
}

type Side = 'away' | 'home';

/** Field position (0..100 from the away goal line) to a left offset on the drawn strip. */
const onStrip = (spot: number) => 8 + spot * 0.84;

function pausedWord(status: GameView['status']): string | null {
  if (status === 'halftime') return 'Halftime';
  if (status === 'intermission') return 'Intermission';
  if (status === 'delayed') return 'Weather delay';
  return null;
}

/** Remembers the last scores seen for a game and which side just went up. */
function useScoreFlash(game: GameView) {
  const [seen, setSeen] = useState({
    id: game.id,
    away: game.awayScore,
    home: game.homeScore,
    side: null as Side | null,
    key: 0,
  });
  if (seen.id !== game.id || seen.away !== game.awayScore || seen.home !== game.homeScore) {
    const same = seen.id === game.id;
    const side: Side | null = !same
      ? null
      : game.awayScore > seen.away
        ? 'away'
        : game.homeScore > seen.home
          ? 'home'
          : null;
    setSeen({
      id: game.id,
      away: game.awayScore,
      home: game.homeScore,
      side: side ?? (same ? seen.side : null),
      key: side ? seen.key + 1 : same ? seen.key : 0,
    });
  }
  const [chipOff, setChipOff] = useState(0);
  useEffect(() => {
    if (seen.key === 0) return;
    const t = window.setTimeout(() => setChipOff(seen.key), JUST_SCORED_MS);
    return () => window.clearTimeout(t);
  }, [seen.key]);
  return { side: seen.side, key: seen.key, justScored: seen.key > 0 && chipOff !== seen.key };
}

/**
 * Featured-game hero, drawn as in the Floodlight mockup: the court split diagonally in the two
 * teams' colours (from the data feed) with an amber slash, logo slots, huge scores, a callout, a
 * field strip and the win-probability bar. Spoiler-free blanks scores and win probability.
 */
export function Hero({
  pick,
  spoilerFree,
  pending,
  selected = false,
  onPlay,
  onWatch,
  onToggleSelect,
}: Props) {
  const { game: g, tile, program } = pick;
  const flash = useScoreFlash(g);
  const name = `${g.away.name} at ${g.home.name}`;
  const paused = pausedWord(g.status);
  const spot = fieldSpot(g);
  const rz = redZoneSpan(g);
  const hide = spoilerFree || !!g.scorePending;
  const wp = hide ? null : wpPercents(g);
  const zone = hide ? null : g.redZone ? 'Red zone' : g.scoringPosition ? 'Scoring position' : null;
  const reason = gameReason(g, spoilerFree)
    .split(' · ')
    .filter((b) => b && b !== zone)
    .join(' · ');
  const trail = (mine: number, theirs: number) => (!hide && mine < theirs ? ' trail' : '');
  const score = (side: Side) => {
    const n = side === 'away' ? g.awayScore : g.homeScore;
    const other = side === 'away' ? g.homeScore : g.awayScore;
    const flashing = !hide && flash.side === side && flash.key > 0;
    return (
      <div
        key={flashing ? `${side}-${flash.key}` : side}
        className={`score ${side === 'away' ? 'a' : 'h'}${trail(n, other)}${flashing ? ' flash' : ''}`}
        data-spoiler="score"
      >
        {hide ? '–' : n}
      </div>
    );
  };
  const style = { ['--a' as string]: g.away.color, ['--h' as string]: g.home.color } as CSSProperties;
  const where = program && tile ? `On program · tile ${tile}` : tile ? `Top pick · tile ${tile}` : 'Top pick';
  const callout = hide ? paused || '' : g.situationLabel.trim() || paused || g.clockLabel;
  const headingId = `hero-${g.id}`;
  return (
    <article className="feat" aria-labelledby={headingId} style={style} data-game={g.id}>
      <div className="pa" aria-hidden="true" />
      <div className="ph" aria-hidden="true" />
      <Ghost side="a" src={g.away.logo} />
      <Ghost side="h" src={g.home.logo} />
      <div className="shade" aria-hidden="true" />
      <div className="slash" aria-hidden="true" />
      <div className="hd">
        {zone ? <span className="tag">▲ {zone}</span> : null}
        {reason ? <span className="tag amber">{reason}</span> : null}
        {paused ? <span className="tag paper">{paused}</span> : null}
        {JUST_SCORED_CHIP && flash.justScored && !hide ? (
          <span className="tag concept">Just scored</span>
        ) : null}
        <span className="clk">{g.clockLabel}</span>
      </div>
      {(['away', 'home'] as const).map((side) => {
        const t = side === 'away' ? g.away : g.home;
        const nick = t.shortName && t.shortName !== t.name ? t.shortName : null;
        return (
          <div key={side} className={`team ${side === 'away' ? 'a' : 'h'}`}>
            <TeamLogo team={t} size={104} sticker />
            <div className="nm">
              <b>
                {t.rank ? <sup>{t.rank}</sup> : null}
                {t.name}
              </b>
              {nick ? <small>{nick}</small> : null}
            </div>
          </div>
        );
      })}
      {score('away')}
      {score('home')}
      <div className="callout">
        <div className="box">{callout}</div>
        <small>{where}</small>
      </div>
      <div className="bot">
        <div>
          <h2 className="sr-only" id={headingId}>
            {program ? 'On program' : 'Top pick'}: {name}
          </h2>
          {spot != null || g.baseball == null ? (
            <div className="field" aria-hidden="true">
              {rz ? (
                <span
                  className="rz"
                  style={{ left: `${onStrip(rz[0])}%`, right: `${100 - onStrip(rz[1])}%` }}
                />
              ) : null}
              {spot != null ? <span className="ball" style={{ left: `${onStrip(spot)}%` }} /> : null}
            </div>
          ) : null}
          {wp ? (
            <div
              className="fwp"
              role="img"
              aria-label={`Win probability ${g.away.abbr} ${wp.away}%, ${g.home.abbr} ${wp.home}%`}
            >
              <span aria-hidden="true">
                {g.away.abbr} <b>{wp.away}%</b>
              </span>
              <span className="bar" aria-hidden="true">
                <i style={{ width: `${wp.away}%`, background: g.away.color }} />
                <i style={{ width: `${wp.home}%`, background: g.home.color }} />
              </span>
              <span aria-hidden="true">
                <b>{wp.home}%</b> {g.home.abbr}
              </span>
            </div>
          ) : null}
        </div>
        <div className="act">
          {onToggleSelect ? (
            <SelectMark title={name} selected={selected} onToggle={() => onToggleSelect(g)} />
          ) : null}
          {tile ? (
            <button type="button" className="fbtn on" onClick={onWatch}>
              Watching · tile {tile}
              <span className="sr-only">: {name}</span>
            </button>
          ) : (
            <button
              type="button"
              className="fbtn pri"
              disabled={pending}
              aria-label={pending ? `Finding a stream for ${name}` : `Watch ${name}`}
              onClick={() => onPlay(g)}
            >
              {pending ? 'Finding a stream' : 'Watch'}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

/** Big faded copy of a team's logo behind its half of the hero; nothing when there is no logo. */
function Ghost({ side, src }: { side: 'a' | 'h'; src?: string | null }) {
  const url = safeLogoSrc(src);
  const [broken, setBroken] = useState<string | null>(null);
  if (!url || broken === url) return null;
  return (
    <div className={`ghost ${side}`} aria-hidden="true">
      <img src={url} alt="" decoding="async" onError={() => setBroken(url)} />
    </div>
  );
}
