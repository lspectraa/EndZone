import type { ContentType, ReasonId } from '../types';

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

