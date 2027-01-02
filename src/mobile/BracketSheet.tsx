import { useState, type ComponentProps } from 'react';
import {
  BracketNotes,
  BracketRoundList,
  BracketTree,
  NoBracket,
  type BracketActions,
} from '../components/bracket/BracketBoard';
import {
  NoPlayoffs,
  type Picks,
  PlayoffLine,
  PlayoffNotes,
  PlayoffTree,
  type Playoffs,
} from '../components/bracket/Playoffs';
import { bracketLine, bracketNote, BRACKET_TEXT as TEXT, roundOf } from '../lib/bracket';
import { LEAGUE_NAMES, leagueAt, PLAYOFF_LEAGUES, PLAYOFF_TEXT, playoffTitle } from '../lib/playoffs';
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
  playoffs = null,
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
  /** Opened from the Sports section (ez-091): any league, with a picker. `bracket` is its bracket. */
  playoffs?: Playoffs | null;
  landscape: boolean;
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<{ id: string; at: number } | null>(null);
  const mine = bracket && picked?.id === bracket.id ? picked.at : null;
  const at = bracket ? (mine ?? roundOf(bracket, from) ?? bracket.current) : 0;
  const round = bracket?.rounds[at];
  return (
    <Sheet
      id="m-bracket"
      title={playoffs ? playoffTitle(playoffs) : (bracket?.title ?? TEXT.open)}
      kicker={bracket && !playoffs ? bracketLine(bracket) : undefined}
      onClose={onClose}
      className="m-gsheet m-bk"
    >
      {playoffs ? (
        <>
          <Rail
            label={PLAYOFF_TEXT.leagues}
            names={LEAGUE_NAMES}
            on={leagueAt(playoffs.sport)}
            onPick={(i) => playoffs.onSport(PLAYOFF_LEAGUES[i]!.sport)}
          />
          <div className="bk-title">
            <PlayoffLine {...playoffs} />
          </div>
          <PlayoffNotes playoffs={playoffs} games={actions.games} status={status} />
          {playoffs.view && !bracket ? (
            <NoPlayoffs view={playoffs.view} onRetry={playoffs.onRetry} status={status} />
          ) : null}
        </>
      ) : bracket ? (
        <BracketNotes note={bracketNote(bracket)} status={status} />
      ) : (
        <NoBracket status={status} />
      )}
      {playoffs && landscape ? (
        <PlayoffTree playoffs={playoffs} now={now} actions={actions} short picker={Rail} />
      ) : null}
      {bracket && landscape && !playoffs ? (
        <BracketTree bracket={bracket} now={now} actions={actions} from={from} short />
      ) : null}
      {bracket && !landscape ? (
        <>
          <ChipRail label={TEXT.rounds} current={String(at)}>
            {bracket.rounds.map((r, i) => (
              <RailChip
                key={r.name}
                tone="amber"
                on={i === at}
                onClick={() => setPicked({ id: bracket.id, at: i })}
              >
                {r.name}
              </RailChip>
            ))}
          </ChipRail>
          {round ? (
            <BracketRoundList
              bracket={bracket}
              round={round}
              now={now}
              actions={actions}
              from={from}
              projected={playoffs?.view?.projected != null}
            />
          ) : null}
        </>
      ) : null}
    </Sheet>
  );
}

/** The leagues, or the regions of a large bracket, as the phone's chips. */
function Rail({ label, names, on, onPick }: ComponentProps<typeof Picks>) {
  return (
    <ChipRail label={label} current={String(on)}>
      {names.map((name, i) => (
        <RailChip key={name} on={i === on} onClick={() => onPick(i)}>
          {name}
        </RailChip>
      ))}
    </ChipRail>
  );
}
