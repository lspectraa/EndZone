import { useLayoutEffect, useRef, useState } from 'react';
import type { GameView, TileView } from '../types';
import { finalSideFit } from '../lib/finalFit';
import { countdownLabel, lastMinuteLine, remaining, spokenCountdown } from '../lib/finals';
import { mmss } from '../lib/format';
import { breakKind, BREAK_KINDS, meterSegments, secondsInBreak, type TileSize } from '../lib/multiview';
import { Heading, KickerLine } from './Heading';
import { TeamLogo } from './TeamLogo';
import { CloseIcon, EqBars, EyeIcon, MuteIcon, SpeakerIcon } from './icons';
import { KEY } from '../lib/keyShortcuts';

interface LowerThirdProps {
  tile: TileView;
  game: GameView | undefined;
  now: number;
  size: TileSize;
  /** This tile holds the audio, so R2 is what mutes it. */
  isAudioTile: boolean;
  /** The audio tile, when another tile is being heard. */
  heardTile: number | null;
  /** Best live game to listen to instead (not this tile). */
  listen: { tile: number; label: string } | null;
  onBack: () => void;
  onListen: (tile: number) => void;
}

/**
 * A commercial, halftime, intermission or weather delay, drawn as a lower-third over the live
 * picture: a gradient scrim on the bottom ≈45% and nothing over the rest. One band holds the
 * title, the held score and time in break; small chips underneath hold the clock and audio
 * state, what's next, It's back and Listen. Compact tiles get one line: BREAK, timer, It's back.
 */
export function BreakLowerThird(p: LowerThirdProps) {
  const kind = breakKind(p.tile);
  if (!kind) return null;
  const k = BREAK_KINDS[kind];
  const g = p.game;
  const secs = secondsInBreak(p.tile, p.now);
  const on = meterSegments(kind, secs);
  const audio = p.isAudioTile
    ? 'auto-muted · sound back on its own'
    : `muted${p.heardTile != null ? ` · audio on T${p.heardTile + 1}` : ''}`;
  const clock =
    kind === 'halftime' || kind === 'delay' || kind === 'intermission'
      ? (p.tile.brk.countdown ?? (kind === 'delay' ? 'Back when play resumes' : 'Back soon'))
      : (g?.clockLabel ?? 'Clock unknown');
  const next =
    kind === 'commercial'
      ? (p.tile.brk.countdown ??
        (g?.situationLabel && !g.scorePending ? `Up next: ${g.situationLabel}` : null))
      : kind === 'delay'
        ? 'Resumes when the feed says play is back'
        : null;
  const compact = p.size.compact;
  return (
    <div
      className={`ov bk${compact ? ' cmp' : ''}${p.size.short ? ' short' : ''}`}
      role="status"
      aria-label={`Tile ${p.tile.index + 1} ${k.long.toLowerCase()}`}
      title={p.tile.brk.evidence ? `Muted · ${p.tile.brk.evidence}` : undefined}
      data-kind={kind}
    >
      <div className="l3scrim" aria-hidden="true" />
      <div className="l3">
        <div className="slab">
          <span className="stripe" aria-hidden="true" />
          <Heading lines={compact ? k.short : k.long} label={k.long} as="h3" run={0} className="ttl" />
          {!compact && g && (
            <div
              className="held"
              role="img"
              aria-label={
                g.scorePending
                  ? 'Score hidden'
                  : `Score held, ${g.away.abbr} ${g.awayScore}, ${g.home.abbr} ${g.homeScore}`
              }
            >
              <TeamLogo team={g.away} size={22} />
              <b>{g.scorePending ? '–' : g.awayScore}</b>
              <i>{g.scorePending ? 'hidden' : 'held'}</i>
              <b>{g.scorePending ? '–' : g.homeScore}</b>
              <TeamLogo team={g.home} size={22} />
            </div>
          )}
          <div className="btimer">
            <span className="t">
              {compact ? null : k.t}
              <b>{mmss(secs)}</b>
            </span>
            {!compact && (
              <span className="seg" aria-hidden="true">
                {Array.from({ length: 10 }, (_, i) => (
                  <i key={i} className={i < on ? 'on' : undefined} />
                ))}
              </span>
            )}
          </div>
          {compact && (
            <button type="button" className="fbtn pri sm" onClick={p.onBack}>
              It’s back
            </button>
          )}
        </div>
        {!compact && (
          <div className="meta">
            <span className="mk">
              {clock} · {audio}
            </span>
            {next && !p.size.mid && <span className="nxt">{next}</span>}
            <span className="acts">
              <button type="button" className="fbtn pri sm" aria-keyshortcuts={KEY.back} onClick={p.onBack}>
                It’s back
              </button>
              {p.listen && (
                <button type="button" className="fbtn sm opt" onClick={() => p.onListen(p.listen!.tile)}>
                  <SpeakerIcon />
                  <span className="kx">Listen to</span> {p.listen.label}
                </button>
              )}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/** Likely break: bottom-left, same lower-third language. Low confidence never mutes (R4). */
export function LikelyChip({
  tile,
  compact,
  onNotBreak,
}: {
  tile: TileView;
  compact: boolean;
  onNotBreak: () => void;
}) {
  const why = tile.brk.chip.replace(/^Likely break\s*·\s*/i, '');
  return (
    <div className="likely" role="status">
      <i className="d" aria-hidden="true" />
      <span>Likely break</span>
      {!compact && <small>{why ? `${why} · ` : ''}sound stays on</small>}
      <button type="button" className="fbtn sm" aria-keyshortcuts={KEY.notBreak} onClick={onNotBreak}>
        Not a break
      </button>
    </div>
  );
}

/** Width of an element as laid out at its full text, ignoring the box it has been squeezed into. */
function intrinsicWidth(el: HTMLElement | null): number {
  if (!el?.parentElement) return 0;
  const probe = el.cloneNode(true) as HTMLElement;
  probe.classList.remove('off');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.display = 'block';
  probe.style.width = 'max-content';
  probe.style.maxWidth = 'none';
  probe.style.pointerEvents = 'none';
  el.parentElement.appendChild(probe);
  const width = probe.offsetWidth;
  probe.remove();
  return width;
}

function FinalSide(p: {
  which: 'away' | 'home';
  game: GameView;
  hidden: boolean;
  logoSize: number;
  /** False on a mid tile, where the name is already omitted. */
  showName: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ name: p.showName, score: true });
  const team = p.game[p.which];
  const score = p.which === 'away' ? p.game.awayScore : p.game.homeScore;
  const other = p.which === 'away' ? p.game.homeScore : p.game.awayScore;
  const win = !p.hidden && score > other;

  useLayoutEffect(() => {
    const side = ref.current;
    if (!side) return;
    let cancelled = false;
    const measure = () => {
      if (cancelled) return;
      const gap = Number.parseFloat(getComputedStyle(side).columnGap);
      const next = finalSideFit(
        side.clientWidth,
        side.querySelector<HTMLElement>('.lg')?.offsetWidth ?? 0,
        intrinsicWidth(side.querySelector('.sc')),
        Number.isFinite(gap) ? gap : 0,
        p.showName ? intrinsicWidth(side.querySelector('.nm')) : 0,
      );
      const name = p.showName && next.name;
      setFit((prev) =>
        prev.name === name && prev.score === next.score ? prev : { name, score: next.score },
      );
    };
    measure();
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure);
      ro.observe(side);
    }
    const fonts = document.fonts;
    if (fonts) void fonts.ready.then(measure);
    return () => {
      cancelled = true;
      ro?.disconnect();
    };
  }, [p.showName, p.hidden, score, team.name, team.shortName, win]);

  return (
    <div
      ref={ref}
      className={`fside ${p.which === 'away' ? 'a' : 'h'} ${p.hidden ? '' : win ? 'win' : 'lose'}`}
    >
      <TeamLogo team={team} size={p.logoSize} sticker />
      {p.showName && (
        <div className={`nm${fit.name ? '' : ' off'}`} aria-hidden={fit.name ? undefined : true}>
          <b>
            {win ? <span className="w">W</span> : null}
            {team.name}
          </b>
          {team.shortName ? <small>{team.shortName}</small> : null}
        </div>
      )}
      <span className={`sc${fit.score ? '' : ' off'}`} aria-hidden={fit.score ? undefined : true}>
        {p.hidden ? '–' : score}
      </span>
    </div>
  );
}

interface FinalProps {
  tile: TileView;
  game: GameView | undefined;
  size: TileSize;
  /** Keep watching will bring the sound back (the tile holds, or held, the audio). */
  soundBack: boolean;
  now?: number;
  onKeep: () => void;
  onRemove: () => void;
}

/**
 * A final: the postgame picture shows through the team split. The words sit on a plate so they
 * stay readable on a bright frame. A team name is left off when it would clip, and the score
 * follows if the number itself would clip, so the logo is what remains.
 * Closes on its own after 5:00 unless the user keeps watching. Close now takes it down.
 * Swap lives in the tile menu.
 */
export function FinalCard(p: FinalProps) {
  const g = p.game;
  const hidden = !!g?.scorePending;
  const postponed = g?.status === 'postponed';
  const title = postponed ? 'Postponed' : 'Final';
  const logoSize = p.size.short ? 34 : p.size.compact ? 44 : 84;
  const margin =
    g && !hidden && g.awayScore !== g.homeScore
      ? `${g.awayScore > g.homeScore ? g.away.abbr : g.home.abbr} by ${Math.abs(g.awayScore - g.homeScore)}`
      : hidden
        ? 'result hidden'
        : '';
  const label = g
    ? `Tile ${p.tile.index + 1} ${title.toLowerCase()}: ${
        hidden ? 'result hidden' : `${g.away.name} ${g.awayScore}, ${g.home.name} ${g.homeScore}`
      }`
    : `Tile ${p.tile.index + 1} ${title.toLowerCase()}`;
  const style = g
    ? ({ ['--a' as string]: g.away.color, ['--h' as string]: g.home.color } as React.CSSProperties)
    : undefined;
  const closesAt = p.tile.closesAt;
  const left = closesAt != null ? remaining(p.now ?? closesAt, closesAt) : null;
  const clock = left != null ? countdownLabel(left) : null;
  const total = p.tile.closeTotalMs ?? 0;
  const fraction = left != null && total > 0 ? Math.min(1, left / total) : 0;
  return (
    <div
      className={`ov fin${p.size.compact ? ' cmp' : ''}${p.size.short ? ' short' : ''}`}
      role="status"
      aria-label={label}
      style={style}
    >
      <div className="pa" aria-hidden="true" />
      <div className="ph" aria-hidden="true" />
      <div className="fshade" aria-hidden="true" />
      <div className="slash" aria-hidden="true" />
      <div className="fi">
        {g && <FinalSide which="away" game={g} hidden={hidden} logoSize={logoSize} showName={!p.size.mid} />}
        <div className="fmid">
          {!p.size.short && <KickerLine label={title} stat={margin} decorative />}
          <Heading lines={title} as="h3" tone="amber" run={0} className="ttl" />
          {clock && left != null && (
            <div className="fin-cd">
              <span
                className="cl"
                role="timer"
                aria-live="off"
                aria-label={`Closes in ${spokenCountdown(left)} unless you keep watching`}
              >
                <span aria-hidden="true">
                  Closes in <b>{clock}</b>
                </span>
              </span>
              {total > 0 && !p.size.tiny && (
                <span className="news-countdown-bar" aria-hidden="true">
                  <i style={{ transform: `scaleX(${fraction})` }} />
                </span>
              )}
            </div>
          )}
          <span className="sr-only" aria-live="polite">
            {lastMinuteLine(p.tile.index, left)}
          </span>
          {!p.size.compact && !p.size.tiny && (
            <span className="cl">
              Stream still playing ·{' '}
              {p.soundBack && !p.size.mid ? 'Keep watching brings the sound back' : 'your call'}
            </span>
          )}
        </div>
        {g && <FinalSide which="home" game={g} hidden={hidden} logoSize={logoSize} showName={!p.size.mid} />}
        <div className="facts">
          <button type="button" className="fbtn pri sm" aria-keyshortcuts={KEY.keep} onClick={p.onKeep}>
            <EyeIcon />
            {p.size.tiny ? 'Keep' : 'Keep watching'}
          </button>
          {!p.size.tiny && (
            <button
              type="button"
              className="fbtn sm rmb"
              aria-label={`Close tile ${p.tile.index + 1} now`}
              onClick={p.onRemove}
            >
              <CloseIcon />
              Close now
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** After Keep watching: the stream keeps playing. The expanded card collapses to the FINAL tag. */
export function KeptFinalTag({
  soundOn,
  compact,
  expanded = false,
  onClose,
}: {
  soundOn: boolean;
  compact: boolean;
  expanded?: boolean;
  onClose?: () => void;
}) {
  if (expanded) {
    return (
      <div className="keptf" role="status">
        <b>Keeping it open · no timer</b>
        <span>Countdown stopped · stays until you close it</span>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    );
  }
  return (
    <div className="keptf" aria-hidden="true">
      <b>Final</b>
      {!compact && <span>Still streaming · postgame{soundOn ? ' · sound on' : ''}</span>}
    </div>
  );
}

const OFF_WORDS: Record<string, string> = {
  break: 'commercial',
  halftime: 'halftime',
  intermission: 'intermission',
  delay: 'delay',
  final: 'final',
};

interface ChipProps {
  tile: TileView;
  /** This tile is the audio tile (audible or held muted by R2). */
  isAudioTile: boolean;
  audioFollow: boolean;
  masterMuted: boolean;
  /** No picture (the stream won't play): the audio tile has no sound. */
  noSignal: boolean;
  onClick: () => void;
}

/**
 * The tile's audio state: on air (amber, EQ bars, AUTO when following the director) · muted by
 * the master mute · auto-muted with the reason (the audio tile whose game is off, R2) · muted
 * (hover: Listen) · no sound. A kept final that holds the audio shows as on air (R11).
 */
export function AudioChip(p: ChipProps) {
  const { tile: t } = p;
  const st = t.brk.state;
  // The director owns the audio. The chip shows where it is and does not offer a separate pick.
  if (p.audioFollow) {
    if (t.audible) {
      const mm = p.masterMuted;
      const np = p.noSignal;
      return (
        <span
          className={`achip on${mm ? ' mm' : ''}${np ? ' np' : ''}`}
          aria-label={`Audio on tile ${t.index + 1}${mm ? ', all streams muted' : ''}, follows the director`}
        >
          {mm || np ? <MuteIcon /> : <EqBars />}
          <span className="lbl" aria-hidden="true">
            {np ? 'No sound' : mm ? 'Muted' : 'Audio'}
          </span>
          <span className="at" aria-hidden="true">
            Auto
          </span>
        </span>
      );
    }
    if (p.isAudioTile && t.brk.muted) {
      return (
        <span
          className="achip am"
          aria-label={`Tile ${t.index + 1} audio auto-muted, ${OFF_WORDS[st] ?? 'off'}; it unmutes when play is back`}
        >
          <MuteIcon />
          <span className="lbl" aria-hidden="true">
            Auto-muted
          </span>
          <span className="why" aria-hidden="true">
            {OFF_WORDS[st] ?? ''}
          </span>
        </span>
      );
    }
    return null;
  }
  if (t.audible) {
    const mm = p.masterMuted;
    const np = p.noSignal;
    return (
      <button
        type="button"
        className={`achip on${mm ? ' mm' : ''}${np ? ' np' : ''}`}
        aria-pressed="true"
        aria-label={`Audio on tile ${t.index + 1}${mm ? ', all streams muted' : ''}. Press to mute this tile`}
        onClick={p.onClick}
      >
        {mm || np ? <MuteIcon /> : <EqBars />}
        <span className="lbl" aria-hidden="true">
          {np ? 'No sound' : mm ? 'Muted' : 'Audio'}
        </span>
      </button>
    );
  }
  if (p.isAudioTile && t.brk.muted) {
    return (
      <button
        type="button"
        className="achip am"
        aria-pressed="false"
        aria-label={`Tile ${t.index + 1} audio auto-muted, ${OFF_WORDS[st] ?? 'off'}; it unmutes when play is back`}
        onClick={p.onClick}
      >
        <MuteIcon />
        <span className="lbl" aria-hidden="true">
          Auto-muted
        </span>
        <span className="why" aria-hidden="true">
          {OFF_WORDS[st] ?? ''}
        </span>
      </button>
    );
  }
  const off = t.brk.muted && !t.kept;
  return (
    <button
      type="button"
      className={`achip mb${off ? ' off' : ''}`}
      aria-pressed="false"
      aria-label={`Listen to tile ${t.index + 1}`}
      onClick={p.onClick}
    >
      <MuteIcon />
      <span className="lbl" aria-hidden="true">
        <span className="a">{off ? 'Auto-muted' : 'Muted'}</span>
        <span className="b">Listen</span>
      </span>
    </button>
  );
}
