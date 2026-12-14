import type { ContentType, FeatureBreakdown, ReasonId } from '../types';

/**
 * The director has 29 reasons (SPEC priority tiers P1–P9 plus the additive cues). The UI groups
 * them into a few families, each with one icon and one theme colour (`--r-*` in the tokens).
 */
export type ReasonFamily =
  | 'decider'
  | 'late'
  | 'scoring'
  | 'scoring_position'
  | 'no_hitter'
  | 'upset'
  | 'wp_swing'
  | 'favorite'
  | 'best'
  | 'pinned';

export function reasonFamily(reason: ReasonId): ReasonFamily {
  switch (reason) {
    case 'ot_two_point_round':
    case 'shootout':
    case 'playoff_overtime':
    case 'walk_off':
      return 'decider';
    case 'two_minute_drill':
    case 'one_possession_late':
    case 'last_shot':
    case 'empty_net':
    case 'late_high_leverage':
    case 'overtime':
    case 'extra_innings':
    case 'close_late':
      return 'late';
    case 'two_point_try':
    case 'onside_kick':
    case 'five_on_three':
    case 'power_play':
    case 'goal_to_go':
    case 'red_zone':
    case 'fourth_down':
    case 'big_moment':
      return 'scoring';
    case 'high_leverage':
    case 'tying_run_up':
      return 'scoring_position';
    case 'no_hitter':
      return 'no_hitter';
    case 'upset':
    case 'ranked':
      return 'upset';
    case 'wp_swing':
      return 'wp_swing';
    case 'favorite_team':
      return 'favorite';
    case 'best_available':
      return 'best';
    case 'pinned':
      return 'pinned';
    default: {
      const never: never = reason;
      return never;
    }
  }
}

/**
 * Short tag for what a stream shows, or null for live gameplay (the default needs no tag).
 * A highlight is discounted, so the rail and the caption say so.
 */
export function contentTag(content: ContentType): string | null {
  switch (content) {
    case 'live_gameplay':
      return null;
    case 'highlight_or_replay':
      return 'Highlight';
    case 'unknown':
      return null;
    case 'other':
      return 'Off air';
    default: {
      const never: never = content;
      return never;
    }
  }
}

const n = (v: number) => String(Number(v.toFixed(2)));

/**
 * The FeatureScore as a one-line formula (SPEC §3), for the director panel tooltip.
 * Multipliers of 1 and bonuses of 0 are left out: "Situation 85 × sport 1.3 × playoff 2.2 ×
 * highlight 0.55 + team 35 + coming up 40 = 208.7".
 */
export function formula(b: FeatureBreakdown, content: ContentType): string {
  const parts = [`Situation ${n(b.situation)}`];
  const mul: [string, number][] = [
    ['sport', b.sportWeight],
    ['playoff', b.playoff],
    ['garbage time', b.liveness],
    [content === 'highlight_or_replay' ? 'highlight' : 'picture', b.content],
  ];
  for (const [label, v] of mul) if (v !== 1) parts.push(`× ${label} ${n(v)}`);
  const add: [string, number][] = [
    ['team', b.userTeam],
    ['sport fan', b.userSport],
    ['coming up', b.anticipation],
    ['swing', b.swing],
    ['upset/ranked', b.upsetRanked],
    ['stakes', b.highImplication],
    ['imminent', b.imminent ?? 0],
  ];
  for (const [label, v] of add) if (v !== 0) parts.push(`+ ${label} ${n(v)}`);
  return `${parts.join(' ')} = ${n(b.total)}`;
}
