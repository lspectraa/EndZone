import { useState } from 'react';
import {
  BracketNotes,
  BracketRoundList,
  BracketTree,
  NoBracket,
  type BracketActions,
} from '../components/bracket/BracketBoard';
import { bracketLine, bracketNote, BRACKET_TEXT as TEXT, roundOf } from '../lib/bracket';
import type { BracketView, DataStatus } from '../types';
import { ChipRail, RailChip } from './chrome';
import { Sheet } from './parts';

/**
 * The playoff bracket on the phone (ez-090). Held sideways it is the whole tree. Upright it is one
 * round at a time, from the one the game it was opened from is in, or the one that is on.
 */
export function BracketSheet({
  bracket,
  now,
  actions,
  from = null,
  status = null,
  landscape,
  onClose,
}: {
  /** Undefined once its games have left the boards. */
  bracket: BracketView | undefined;
  now: number;
  actions: BracketActions;
  /** The game whose page it was opened from. */
  from?: string | null;
  /** What the data feed says when it has trouble. */
  status?: DataStatus | null;
  landscape: boolean;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const at = bracket ? (picked ?? roundOf(bracket, from) ?? bracket.current) : 0;
  const round = bracket?.rounds[at];
  return (
    <Sheet
      id="m-bracket"
      title={bracket?.title ?? TEXT.open}
      kicker={bracket ? bracketLine(bracket) : undefined}
      onClose={onClose}
      className="m-gsheet m-bk"
    >
      {bracket ? <BracketNotes note={bracketNote(bracket)} status={status} /> : <NoBracket status={status} />}
      {bracket && landscape ? (
        <BracketTree bracket={bracket} now={now} actions={actions} from={from} short />
      ) : null}
      {bracket && !landscape ? (
        <>
          <ChipRail label={TEXT.rounds} current={String(at)}>
            {bracket.rounds.map((r, i) => (
              <RailChip key={r.name} tone="amber" on={i === at} onClick={() => setPicked(i)}>
                {r.name}
              </RailChip>
            ))}
          </ChipRail>
          {round ? (
            <BracketRoundList bracket={bracket} round={round} now={now} actions={actions} from={from} />
          ) : null}
        </>
      ) : null}
    </Sheet>
  );
}
