/** Drive direction on a 0..100 field measured from the away goal line. */
export type DriveDir = 1 | -1;

export interface LiveDown {
  /** "4th" */
  down: string;
  /** "2" or "Goal" */
  distance: string;
  goalToGo: boolean;
  /** Yards still needed. Null when the down is goal-to-go. */
  yards: number | null;
}

const LIVE_DOWN = /^(1st|2nd|3rd|4th)\s*&\s*(goal|\d+)\b/i;

/**
 * A live down-and-distance from a situation label ("4th & 2 · ERU 21", "1st & Goal · LKS 6").
 * Kickoffs, punts, tries and a bare spot are not a live down, so the field draws no line of scrimmage.
 */
export function liveDown(label: string): LiveDown | null {
  const m = LIVE_DOWN.exec(label.trim());
  if (!m) return null;
  const down = m[1] ?? '';
  const raw = m[2] ?? '';
  const goalToGo = raw.toLowerCase() === 'goal';
  return {
    down,
    distance: goalToGo ? 'Goal' : raw,
    goalToGo,
    yards: goalToGo ? null : Number(raw),
  };
}

/** "2nd & 7 · NRD 34" in its two parts. */
export function situationParts(label: string): { head: string; spot: string } {
  const parts = label
    .split(' · ')
    .map((s) => s.trim())
    .filter(Boolean);
  return { head: parts[0] ?? '', spot: parts.slice(1).join(' · ') };
}

/** Away attacks the right-hand goal line. No possession means no drive arrow. */
export function driveDir(possession: 'away' | 'home' | null): DriveDir | null {
  if (possession === 'away') return 1;
  if (possession === 'home') return -1;
  return null;
}

/**
 * Line to gain, 0..100 from the away goal line. Goal-to-go is the goal line the offence
 * is attacking. A distance that would run past that goal line stops on it.
 */
export function lineToGain(spot: number, dir: DriveDir, yards: number | null, goalToGo: boolean): number {
  const raw = goalToGo ? (dir > 0 ? 100 : 0) : spot + dir * (yards ?? 0);
  return Math.max(0, Math.min(100, raw));
}
