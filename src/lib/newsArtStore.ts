/**
 * What a news thumbnail needs from the snapshot (ez-012): each team's colours and local logo,
 * found by id, and the league mark each scoreboard sent. The app publishes the snapshot here;
 * every NewsThumb reads it. Only a change to those fields wakes the thumbnails, not each tick.
 *
 * Teams come from the board (home and away of every game) and from the starred teams the shell
 * found in the league lists (`newsTeams`). The board wins when both have a team. Logos are the
 * shell's `ezlogo:` URLs; a remote URL never gets here (safeLogoSrc checks again on draw).
 */
import { useSyncExternalStore } from 'react';
import type { GameView, LeagueMark, RosterTeam, Sport, UiSnapshot } from '../types';
import type { ThumbSideIn } from './thumb/colors';
import { sideFromTeam } from './thumb/paint';

export interface NewsArtData {
  /** `${sport}:${id}` → the team's side. */
  bySport: ReadonlyMap<string, ThumbSideIn>;
  /** `id` → the first team seen with that id, for a story with no sport. */
  byId: ReadonlyMap<string, ThumbSideIn>;
  marks: readonly LeagueMark[];
  sig: string;
}

const EMPTY: NewsArtData = { bySport: new Map(), byId: new Map(), marks: [], sig: '' };

let current: NewsArtData = EMPTY;
const listeners = new Set<() => void>();

type Source = Pick<UiSnapshot, 'games'> & Partial<Pick<UiSnapshot, 'newsTeams' | 'leagueMarks'>>;

function rosterSide(t: RosterTeam): ThumbSideIn {
  return {
    id: t.id,
    abbr: t.abbr,
    color: t.color,
    alternateColor: null,
    colorMissing: !t.color,
    logo: t.logo ?? null,
    tbd: false,
  };
}

function sideSig(sport: Sport | undefined, s: ThumbSideIn): string {
  return [sport ?? '', s.id, s.abbr, s.color, s.alternateColor, s.colorMissing ? 1 : 0, s.logo].join('|');
}

/** Build the lookup from a snapshot (pure; exported for tests). */
export function newsArtFrom(src: Source | null | undefined): NewsArtData {
  if (!src) return EMPTY;
  const entries: [Sport | undefined, ThumbSideIn][] = [];
  const games: readonly GameView[] = src.games ?? [];
  for (const g of games) {
    for (const t of [g.home, g.away]) {
      if (t?.id) entries.push([g.sport, sideFromTeam(t)]);
    }
  }
  for (const t of src.newsTeams ?? []) {
    if (t?.id) entries.push([t.sport, rosterSide(t)]);
  }
  const marks = (src.leagueMarks ?? []).filter((m) => m && m.sport);
  const sig = [
    ...entries.map(([sport, s]) => sideSig(sport, s)),
    ...marks.map((m) => [m.sport, m.label, m.name, m.logo, m.logoDark].join('|')),
  ].join('~');
  if (sig === current.sig) return current;
  const bySport = new Map<string, ThumbSideIn>();
  const byId = new Map<string, ThumbSideIn>();
  for (const [sport, side] of entries) {
    const id = side.id ?? '';
    const key = `${sport ?? 'college_football'}:${id}`;
    if (!bySport.has(key)) bySport.set(key, side);
    if (!byId.has(id)) byId.set(id, side);
  }
  return { bySport, byId, marks, sig };
}

let published: Source | null | undefined = null;

/** The app calls this with each snapshot (null resets, as tests do). */
export function publishNewsArt(src: Source | null | undefined): void {
  // Most snapshots have the lists the last one had.
  const same =
    src?.games === published?.games &&
    src?.newsTeams === published?.newsTeams &&
    src?.leagueMarks === published?.leagueMarks;
  published = src;
  if (src && same) return;
  const next = newsArtFrom(src);
  if (next === current) return;
  current = next;
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function snapshot(): NewsArtData {
  return current;
}

export function useNewsArt(): NewsArtData {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/**
 * The sides for a story's confident teams, in order. A team the app cannot find on the board or
 * in the starred lists is left out: with nothing to draw it, the story falls back a tier, which
 * the spec calls safe.
 */
export function teamsFor(data: NewsArtData, ids: readonly string[], sport: Sport | null): ThumbSideIn[] {
  const out: ThumbSideIn[] = [];
  for (const id of ids) {
    // Ids are per sport: a story with a sport only takes that sport's team.
    const found = sport != null ? data.bySport.get(`${sport}:${id}`) : data.byId.get(id);
    if (found) out.push(found);
  }
  return out;
}

/**
 * A story's team in words: its abbreviation, or null. With live scores a team id is only a number,
 * so a team the app cannot find has nothing to show.
 */
export function teamText(data: NewsArtData, id: string, sport: Sport | null): string | null {
  const [side] = teamsFor(data, [id], sport);
  return side?.abbr || (/^\d+$/.test(id) ? null : id);
}

/** The league mark for a sport, when its scoreboard sent one. */
export function markFor(data: NewsArtData, sport: Sport | null): LeagueMark | null {
  if (sport == null) return null;
  return data.marks.find((m) => m.sport === sport) ?? null;
}
