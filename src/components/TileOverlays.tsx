import { useState } from 'react';
import type { GameView, TileView } from '../types';
import { mmss } from '../lib/format';
import { breakKind, BREAK_KINDS, meterSegments, secondsInBreak, type TileSize } from '../lib/multiview';
import { Heading, KickerLine } from './Heading';
import { TeamLogo } from './TeamLogo';
import { CloseIcon, EqBars, EyeIcon, MuteIcon, SpeakerIcon, SwapIcon } from './icons';

interface LowerThirdProps {
  tile: TileView;
  game: GameView | undefined;
  now: number;
  size: TileSize;
  spoilerFree: boolean;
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
      : p.spoilerFree
        ? 'Clock hidden'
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
              className={`held${p.spoilerFree ? ' sf' : ''}`}
              role="img"
              aria-label={
                p.spoilerFree || g.scorePending
                  ? 'Score hidden'
                  : `Score held, ${g.away.abbr} ${g.awayScore}, ${g.home.abbr} ${g.homeScore}`
              }
            >
              <TeamLogo team={g.away} size={22} />
              <b data-spoiler="score-held">{p.spoilerFree || g.scorePending ? '–' : g.awayScore}</b>
              <i>{p.spoilerFree || g.scorePending ? 'hidden' : 'held'}</i>
              <b data-spoiler="score-held">{p.spoilerFree || g.scorePending ? '–' : g.homeScore}</b>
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
              <button type="button" className="fbtn pri sm" onClick={p.onBack}>
                It’s back <kbd>B</kbd>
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
      <button type="button" className="fbtn sm" onClick={onNotBreak}>
        Not a break {!compact && <kbd>N</kbd>}
      </button>
    </div>
  );
}

interface FinalProps {
  tile: TileView;
  game: GameView | undefined;
  size: TileSize;
  spoilerFree: boolean;
  /** Keep watching will bring the sound back (the tile holds, or held, the audio). */
  soundBack: boolean;
  onKeep: () => void;
  onSwap: (anchor: DOMRect | null) => void;
  onRemove: () => void;
}

/**
 * A final: the user decides. Translucent, so the postgame picture shows through. Keep watching
 * (default, K) · Swap in a live game · Remove tile. Nothing closes or swaps on its own.
 */
export function FinalCard(p: FinalProps) {
  const [revealed, setRevealed] = useState(false);
  const g = p.game;
  const hidden = (p.spoilerFree && !revealed) || !!g?.scorePending;
  const postponed = g?.status === 'postponed';
  const title = postponed ? 'Postponed' : 'Final';
  const side = (which: 'away' | 'home') => {
    if (!g) return null;
    const team = g[which];
    const s = which === 'away' ? g.awayScore : g.homeScore;
    const o = which === 'away' ? g.homeScore : g.awayScore;
    const win = !hidden && s > o;
    return (
      <div className={`fside ${which === 'away' ? 'a' : 'h'} ${hidden ? '' : win ? 'win' : 'lose'}`}>
        <TeamLogo team={team} size={p.size.short ? 34 : p.size.compact ? 44 : 84} sticker />
        {!p.size.mid && (
          <div className="nm">
            <b>
              {win ? <span className="w">W</span> : null}
              {team.name}
            </b>
            {team.shortName ? <small>{team.shortName}</small> : null}
          </div>
        )}
        <span className="sc" data-spoiler="score-final">
          {hidden ? '–' : s}
        </span>
      </div>
    );
  };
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
        {side('away')}
        <div className="fmid">
          {!p.size.short && <KickerLine label={title} stat={margin} decorative />}
          <Heading lines={title} as="h3" tone="amber" run={0} className="ttl" />
          {p.spoilerFree && !revealed && (
            <button type="button" className="fbtn sm" onClick={() => setRevealed(true)}>
              Reveal result
            </button>
          )}
          {!p.size.compact && (
            <span className="cl">
              Stream still playing ·{' '}
              {p.soundBack && !p.size.mid ? 'Keep watching brings the sound back' : 'your call'}
            </span>
          )}
        </div>
        {side('home')}
        <div className="facts">
          <button type="button" className="fbtn pri sm" onClick={p.onKeep}>
            <EyeIcon />
            Keep watching {!p.size.compact && <kbd>K</kbd>}
          </button>
          <button
            type="button"
            className="fbtn sm"
            aria-haspopup="dialog"
            aria-label="Swap in a live game"
            onClick={(e) => p.onSwap(e.currentTarget.getBoundingClientRect())}
          >
            <SwapIcon />
            {p.size.compact ? 'Swap' : 'Swap in a live game'}
          </button>
          <button
            type="button"
            className="fbtn sm rmb"
            aria-label={`Remove tile ${p.tile.index + 1}`}
            onClick={p.onRemove}
          >
            <CloseIcon />
            {p.size.tiny ? null : p.size.compact ? 'Remove' : 'Remove tile'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** After Keep watching: the stream keeps playing; a small FINAL tag stays bottom-left. */
export function KeptFinalTag({ soundOn, compact }: { soundOn: boolean; compact: boolean }) {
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
