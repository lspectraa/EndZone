import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { GameView, RosterTeam, Settings } from '../../types';
import { favoriteKey, FAVORITE_SPORTS, teamMarks, type FavoriteTeam } from '../../lib/favorites';
import {
  MAX_TEAM_MULTIPLIERS,
  MULTIPLIER,
  MULTIPLIER_SPORTS,
  MULTIPLIER_TEXT,
  clampMultiplier,
  formatMultiplier,
  stepMultiplier,
  withSport,
  type Multipliers,
} from '../../lib/multipliers';
import { TeamLogo } from '../TeamLogo';
import { Box } from './parts';

/** One multiplier on one line: − and + beside a slider with its own keys, and the number. */
function MultiplierControl({
  name,
  value,
  onChange,
}: {
  /** What it is for ("NHL", "Lakeshire"). */
  name: string;
  value: number;
  onChange: (v: number) => void;
}) {
  const { min, max, step, bigStep } = MULTIPLIER;
  const set = (v: number) => {
    const next = clampMultiplier(v);
    if (next !== value) onChange(next);
  };
  const by = (d: number) => set(stepMultiplier(value, d));
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') by(step);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') by(-step);
    else if (e.key === 'PageUp') by(bigStep);
    else if (e.key === 'PageDown') by(-bigStep);
    else if (e.key === 'Home') set(min);
    else if (e.key === 'End') set(max);
    else return;
    e.preventDefault();
  };
  const at = (v: number) => `${((v - min) / (max - min)) * 100}%`;
  const shown = formatMultiplier(value);
  return (
    <div className="mx-ctl">
      <button
        type="button"
        className="fbtn sm"
        aria-label={`Lower ${name}`}
        disabled={value <= min}
        onClick={() => by(-step)}
      >
        −
      </button>
      <div
        className="mx-slide"
        role="slider"
        tabIndex={0}
        aria-label={`${name} multiplier`}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={shown}
        onKeyDown={onKey}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          if (r.width <= 0) return;
          const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
          set(Math.round((min + f * (max - min)) / step) * step);
        }}
      >
        <span className="mx-trk">
          <span className="mx-fill" style={{ width: at(value) }} />
          <span className="mx-one" style={{ left: at(MULTIPLIER.neutral) }} />
        </span>
      </div>
      <button
        type="button"
        className="fbtn sm"
        aria-label={`Raise ${name}`}
        disabled={value >= max}
        onClick={() => by(step)}
      >
        +
      </button>
      <span
        className="mx-val"
        data-at={value === min ? 'zero' : value === MULTIPLIER.neutral ? 'one' : 'set'}
        aria-hidden="true"
      >
        {shown}
      </span>
    </div>
  );
}

const leagueOf = (sport: string) => FAVORITE_SPORTS.find((s) => s.id === sport)?.label ?? sport;

/**
 * Settings › Multipliers (ez-085): a number for every sport, and for the teams the user picks.
 * The desktop panel and the phone's page show the same boxes.
 */
export function MultiplierBoxes({
  settings,
  games,
  roster,
  picker,
  onSave,
  onError,
}: {
  settings: Pick<Settings, 'sportMultipliers' | 'teamMultipliers'>;
  games: GameView[];
  roster: RosterTeam[];
  /** The Favorites page's team list, for picking one to add. */
  picker: (chosen: FavoriteTeam[], onToggle: (team: FavoriteTeam, on: boolean) => void) => ReactNode;
  /** Saves the patch. The settings as they are now, or null when it failed. */
  onSave: (patch: Partial<Settings>) => Promise<Settings | null>;
  onError: (text: string) => void;
}) {
  const { sportMultipliers: sports, teamMultipliers: teams } = settings;
  // The controls move at once. While a save is on its way the draft stands, so a second press
  // steps from the first one and not from what was saved before it.
  const [draft, setDraft] = useState<Multipliers>({ sports, teams });
  const saved = useRef(draft);
  const saving = useRef(0);
  useEffect(() => {
    saved.current = { sports, teams };
    if (saving.current === 0) setDraft(saved.current);
  }, [sports, teams]);
  const [undo, setUndo] = useState<Multipliers | null>(null);

  const commit = async (patch: Partial<Multipliers>) => {
    setUndo(null);
    setDraft((d) => ({ ...d, ...patch }));
    saving.current += 1;
    const now = await onSave({
      ...(patch.sports ? { sportMultipliers: patch.sports } : {}),
      ...(patch.teams ? { teamMultipliers: patch.teams } : {}),
    });
    saving.current -= 1;
    if (now) saved.current = { sports: now.sportMultipliers, teams: now.teamMultipliers };
    if (saving.current === 0) setDraft(saved.current);
  };

  const marks = teamMarks(games, roster);
  const untouched = Object.keys(draft.sports).length === 0 && draft.teams.length === 0;
  const same = (a: FavoriteTeam, b: FavoriteTeam) =>
    favoriteKey(a.sport, a.id) === favoriteKey(b.sport, b.id);

  return (
    <div className="grid2">
      <Box span title={MULTIPLIER_TEXT.sports} aside={MULTIPLIER_TEXT.range}>
        <ul className="mx-list mx-sports">
          {MULTIPLIER_SPORTS.map((sport) => (
            <li key={sport.id}>
              <span className="mx-name">{sport.label}</span>
              <MultiplierControl
                name={sport.label}
                value={draft.sports[sport.id] ?? MULTIPLIER.neutral}
                onChange={(v) => void commit({ sports: withSport(draft.sports, sport.id, v) })}
              />
            </li>
          ))}
        </ul>
        <p className="hint">{MULTIPLIER_TEXT.rule}</p>
        <p className="hint">{MULTIPLIER_TEXT.zero}</p>
      </Box>
      <Box
        span
        title={MULTIPLIER_TEXT.teams}
        aside={`${draft.teams.length} picked · up to ${MAX_TEAM_MULTIPLIERS}`}
      >
        {draft.teams.length === 0 ? (
          <p className="hint mx-empty">{MULTIPLIER_TEXT.noTeams}</p>
        ) : (
          <ul className="mx-list mx-teams">
            {draft.teams.map((team) => (
              <li key={favoriteKey(team.sport, team.id)}>
                <TeamLogo
                  team={
                    marks.get(favoriteKey(team.sport, team.id)) ?? {
                      abbr: team.abbr || team.name,
                      color: 'var(--surf-3)',
                    }
                  }
                  size={30}
                />
                <span className="mx-name">
                  {team.name}
                  <small>{leagueOf(team.sport)}</small>
                </span>
                <MultiplierControl
                  name={team.name}
                  value={team.multiplier}
                  onChange={(multiplier) =>
                    void commit({
                      teams: draft.teams.map((t) => (same(t, team) ? { ...t, multiplier } : t)),
                    })
                  }
                />
                <button
                  type="button"
                  className="rm-btn"
                  aria-label={`Remove ${team.name}`}
                  onClick={() => void commit({ teams: draft.teams.filter((t) => !same(t, team)) })}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        <h5 className="mx-add">{MULTIPLIER_TEXT.add}</h5>
        <div className="mx-pick">
          {picker(draft.teams, (team, on) => {
            if (!on && draft.teams.length >= MAX_TEAM_MULTIPLIERS) {
              onError(MULTIPLIER_TEXT.full);
              return;
            }
            void commit({
              teams: on
                ? draft.teams.filter((t) => !same(t, team))
                : [...draft.teams, { ...team, multiplier: MULTIPLIER.neutral }],
            });
          })}
        </div>
      </Box>
      <Box span>
        <div className="inrow mx-reset">
          <button
            type="button"
            className="fbtn sm"
            disabled={untouched && !undo}
            onClick={() => {
              const before = draft;
              void commit(undo ?? { sports: {}, teams: [] });
              // `commit` forgets the last reset; this one can be taken back.
              if (!undo) setUndo(before);
            }}
          >
            {undo ? MULTIPLIER_TEXT.undo : MULTIPLIER_TEXT.reset}
          </button>
          <span className="hint" role="status">
            {undo ? MULTIPLIER_TEXT.resetDone : MULTIPLIER_TEXT.resetHint}
          </span>
        </div>
      </Box>
    </div>
  );
}
