import { useState, type ReactNode } from 'react';
import { bracketLine, bracketNote } from '../../lib/bracket';
import {
  bracketParts,
  partOnNow,
  playoffNotes,
  PLAYOFF_TEXT as TEXT,
  seedsLine,
  type OpenPlayoffs,
} from '../../lib/playoffs';
import type { DataStatus, GameView, PlayoffView, Sport } from '../../types';
import { BracketTree, type BracketActions } from './BracketBoard';

/**
 * What the Brackets button opens (ez-091): a league, and how to get to another one. ADR-021, see
 * docs/adrs/021-playoffs-for-every-sport.md.
 */
export interface Playoffs extends OpenPlayoffs {
  onSport: (sport: Sport) => void;
  /** Read it again after something could not be read. */
  onRetry: () => void;
}

/** Chips of which one is picked. The phone has its own (`ChipRail`). */
export function Picks({
  label,
  names,
  on,
  onPick,
}: {
  label: string;
  names: readonly string[];
  on: number;
  onPick: (at: number) => void;
}) {
  return (
    <div className="bk-picks" role="group" aria-label={label}>
      {names.map((name, i) => (
        <button key={name} type="button" aria-pressed={i === on} onClick={() => onPick(i)}>
          {name}
        </button>
      ))}
    </div>
  );
}

/** Next to the title: that it is a projection and what from, or how far the real one is. */
export function PlayoffLine({ view, bracket }: OpenPlayoffs): ReactNode {
  if (!bracket) return null;
  if (!view?.projected) {
    return (
      <p>{[view?.season && TEXT.season(view.season), bracketLine(bracket)].filter(Boolean).join(' · ')}</p>
    );
  }
  return (
    <p className="bk-projected">
      <b>{TEXT.projected}</b> {seedsLine(view)}
    </p>
  );
}

/** What is to be said over the bracket, and a way to read again what did not come. */
export function PlayoffNotes({
  playoffs: { view, bracket, onRetry },
  games,
  status,
}: {
  playoffs: Playoffs;
  games: readonly GameView[];
  status: DataStatus | null;
}) {
  if (!bracket) return null;
  const notes = view ? playoffNotes(view, games) : [];
  const open = bracketNote(bracket);
  const lines = [status ? `${status.title}. ${status.message}` : null, ...notes, open].filter(Boolean);
  if (lines.length === 0) return null;
  return (
    <div className="bk-notes" role="status">
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {view?.partial ? <Retry onRetry={onRetry} /> : null}
    </div>
  );
}

function Retry({ onRetry }: { onRetry: () => void }) {
  return (
    <button type="button" className="bk-retry" onClick={onRetry}>
      {TEXT.retry}
    </button>
  );
}

/** In place of a bracket: it is on its way, or why there is none. */
export function NoPlayoffs({
  view,
  onRetry,
  status,
}: {
  view: PlayoffView;
  onRetry: () => void;
  status: DataStatus | null;
}) {
  const { state } = view;
  if (state === 'loading' || state === 'ready') {
    return (
      <div className="bk-none" role="status">
        <p>{TEXT.loading}</p>
      </div>
    );
  }
  const [title, why] = TEXT[state];
  return (
    <div className="bk-none" role="status">
      <p>
        <b>{title}</b>
      </p>
      <p>{state === 'failed' && status ? `${status.title}. ${status.message}` : why}</p>
      {state === 'failed' || state === 'none' ? <Retry onRetry={onRetry} /> : null}
    </div>
  );
}

/** A league's tree, or a region of it at a time when it is too large for one. */
export function PlayoffTree({
  playoffs: { sport, view, bracket },
  picker = Picks,
  ...shared
}: {
  playoffs: OpenPlayoffs;
  now: number;
  actions: BracketActions;
  short?: boolean;
  picker?: typeof Picks;
}) {
  const [picked, setPicked] = useState<{ sport: Sport; at: number } | null>(null);
  if (!bracket) return null;
  const parts = bracketParts(bracket);
  const at = picked?.sport === sport && picked.at < parts.length ? picked.at : partOnNow(parts, bracket);
  const Picker = picker;
  return (
    <>
      {parts.length > 1 ? (
        <Picker
          label={TEXT.parts}
          names={parts.map((p) => p.name)}
          on={at}
          onPick={(i) => setPicked({ sport, at: i })}
        />
      ) : null}
      <BracketTree bracket={parts[at]!.bracket} projected={view?.projected != null} {...shared} />
    </>
  );
}
