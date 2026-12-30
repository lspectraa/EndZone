import { useLayoutEffect, useRef, useState } from 'react';
import type { GameView, TileView } from '../types';
import { cardSlot, CARD_TEXT, sidesNow, slotLine, winnerSide } from '../lib/fightCard';
import { finalSideFit } from '../lib/finalFit';
import { countdownLabel, lastMinuteLine, remaining, spokenCountdown } from '../lib/finals';
import { gameName, mmss } from '../lib/format';
import { breakKind, BREAK_KINDS, meterSegments, secondsInBreak, type TileSize } from '../lib/multiview';
import { Heading, KickerLine } from './Heading';
import { TeamLogo } from './TeamLogo';
import { CloseIcon, EyeIcon } from './icons';
import { KEY } from '../lib/keyShortcuts';

interface LowerThirdProps {
  tile: TileView;
  game: GameView | undefined;
  now: number;
  size: TileSize;
  /** Mark the game live again. The sound and countdown chips stay off this band. */
  onBack: () => void;
}

/**
 * A commercial, halftime, intermission or weather delay, drawn as a lower-third over the live
 * picture: a gradient scrim on the bottom ≈45% and nothing over the rest. One band holds the
 * title, the held score, time in break, and It's back. No sound or countdown chips.
 */
export function BreakLowerThird(p: LowerThirdProps) {
  const kind = breakKind(p.tile);
  if (!kind) return null;
  const k = BREAK_KINDS[kind];
  const g = p.game;
  const secs = secondsInBreak(p.tile, p.now);
  const on = meterSegments(kind, secs);
  const compact = p.size.compact;
  return (
    <div
      className={`ov bk${compact ? ' cmp' : ''}${p.size.short ? ' short' : ''}`}
      role="status"
      aria-label={`Tile ${p.tile.index + 1} ${k.long.toLowerCase()}`}
      title={p.tile.brk.evidence || undefined}
      data-kind={kind}
    >
      <div className="l3scrim" aria-hidden="true" />
      <div className="l3">
        <div className="slab">
          <span className="stripe" aria-hidden="true" />
          <Heading lines={compact ? k.short : k.long} label={k.long} as="h3" run={0} className="ttl" />
          {!compact && g?.fightCard && <NextBout g={g} />}
          {!compact && g && !g.fightCard && (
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
          <button type="button" className="fbtn pri sm" aria-keyshortcuts={KEY.back} onClick={p.onBack}>
            It’s back
          </button>
        </div>
      </div>
    </div>
  );
}

/** Between bouts an MMA card has no score to hold. Who fights next is here instead (ez-038). */
function NextBout({ g }: { g: GameView }) {
  const next = slotLine(g);
  if (!next) return null;
  const { away, home } = sidesNow(g);
  return (
    <div className="held next" role="img" aria-label={next}>
      <TeamLogo team={away} size={22} />
      <b>{away.abbr}</b>
      <i>{CARD_TEXT.versus}</i>
      <b>{home.abbr}</b>
      <TeamLogo team={home} size={22} />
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
  const team = sidesNow(p.game)[p.which];
  const score = p.which === 'away' ? p.game.awayScore : p.game.homeScore;
  const other = p.which === 'away' ? p.game.homeScore : p.game.awayScore;
  const card = p.game.fightCard != null;
  const win = !p.hidden && (card ? winnerSide(p.game) === p.which : score > other);

  useLayoutEffect(() => {
    const side = ref.current;
    if (!side) return;
    let cancelled = false;
    const measure = () => {
      if (cancelled) return;
      const gap = Number.parseFloat(getComputedStyle(side).columnGap);
      const next = finalSideFit(
        side.clientWidth,
        // A fighter's name is under the flag and has the side to itself.
        card ? 0 : (side.querySelector<HTMLElement>('.lg')?.offsetWidth ?? 0),
        intrinsicWidth(side.querySelector('.sc')),
        card || !Number.isFinite(gap) ? 0 : gap,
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
  }, [p.showName, p.hidden, score, team.name, team.shortName, win, card]);

  return (
    <div
      ref={ref}
      className={`fside ${p.which === 'away' ? 'a' : 'h'}${card ? ' card' : ''} ${p.hidden ? '' : win ? 'win' : 'lose'}`}
    >
      <TeamLogo team={team} size={p.logoSize} sticker />
      {p.showName && (
        <div className={`nm${fit.name ? '' : ' off'}`} aria-hidden={fit.name ? undefined : true}>
          <b>
            {win ? <span className="w">W</span> : null}
            {card ? team.shortName : team.name}
          </b>
          {team.shortName && !card ? <small>{team.shortName}</small> : null}
        </div>
      )}
      {card ? null : (
        <span className={`sc${fit.score ? '' : ' off'}`} aria-hidden={fit.score ? undefined : true}>
          {p.hidden ? '–' : score}
        </span>
      )}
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
  /** The phone: Close now stays on the smallest tiles, which have no hover controls, and no key is named. */
  touch?: boolean;
  onKeep: () => void;
  onRemove: () => void;
}

/**
 * A final: the postgame picture shows through the team split. The words sit on a plate so they
 * stay readable on a bright frame. A team name is left off when it would clip, and the score
 * follows if the number itself would clip, so the logo is what remains.
 * Closes on its own after 1:00 unless the user keeps watching. Close now takes it down.
 * Swap lives in the tile menu.
 * The desktop tile and the phone's (`src/mobile/MobileTile.tsx`) both draw this one (ez-073).
 */
export function FinalCard(p: FinalProps) {
  const g = p.game;
  const hidden = !!g?.scorePending;
  const postponed = g?.status === 'postponed';
  const title = postponed ? 'Postponed' : 'Final';
  const logoSize = p.size.short ? 34 : p.size.compact ? 44 : 84;
  const margin = hidden
    ? 'result hidden'
    : g?.fightCard
      ? (cardSlot(g)?.lead ?? '')
      : g && g.awayScore !== g.homeScore
        ? `${g.awayScore > g.homeScore ? g.away.abbr : g.home.abbr} by ${Math.abs(g.awayScore - g.homeScore)}`
        : '';
  const result = g?.fightCard
    ? [gameName(g), slotLine(g)].filter(Boolean).join(', ')
    : g && `${g.away.name} ${g.awayScore}, ${g.home.name} ${g.homeScore}`;
  const label = g
    ? `Tile ${p.tile.index + 1} ${title.toLowerCase()}: ${hidden ? 'result hidden' : result}`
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
          <button
            type="button"
            className="fbtn pri sm"
            aria-keyshortcuts={p.touch ? undefined : KEY.keep}
            onClick={p.onKeep}
          >
            <EyeIcon />
            {p.size.tiny ? 'Keep' : 'Keep watching'}
          </button>
          {(p.touch || !p.size.tiny) && (
            <button
              type="button"
              className="fbtn sm rmb"
              aria-label={`Close tile ${p.tile.index + 1} now`}
              onClick={p.onRemove}
            >
              <CloseIcon />
              {p.size.tiny ? 'Close' : 'Close now'}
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
