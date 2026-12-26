import type { ContentType, ReasonId } from '../types';

/**
 * The director has 35 reasons (SPEC priority tiers P1–P9, the additive cues, and one for each kind
 * of MMA bout). The UI groups them into a few families, each with one icon and one theme colour
 * (`--r-*` in the tokens).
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
    case 'championship_rounds':
      return 'late';
    case 'two_point_try':
    case 'onside_kick':
    case 'five_on_three':
    case 'power_play':
    case 'goal_to_go':
    case 'red_zone':
    case 'fourth_down':
    case 'big_moment':
    case 'knockdown':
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
    case 'title_fight':
    case 'main_event':
    case 'fight_on':
    case 'walkouts':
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

/** The reason in plain words, as the core labels it (`director/situations.rs` `Reason::label`). */
export function reasonLabel(reason: ReasonId): string {
  switch (reason) {
    case 'ot_two_point_round':
      return 'OT two-point round';
    case 'shootout':
      return 'Shootout';
    case 'playoff_overtime':
      return 'Playoff overtime';
    case 'walk_off':
      return 'Walk-off chance';
    case 'two_minute_drill':
      return 'Two-minute drill';
    case 'one_possession_late':
      return 'One possession, late';
    case 'last_shot':
      return 'Last shot';
    case 'empty_net':
      return 'Empty net';
    case 'late_high_leverage':
      return 'High leverage, late';
    case 'overtime':
      return 'Overtime';
    case 'extra_innings':
      return 'Extra innings';
    case 'two_point_try':
      return 'Two-point try';
    case 'onside_kick':
      return 'Onside kick';
    case 'five_on_three':
      return '5-on-3';
    case 'power_play':
      return 'Power play';
    case 'goal_to_go':
      return 'Goal to go';
    case 'red_zone':
      return 'Red zone';
    case 'fourth_down':
      return '4th down';
    case 'high_leverage':
      return 'High leverage';
    case 'tying_run_up':
      return 'Tying run up';
    case 'no_hitter':
      return 'No-hit watch';
    case 'close_late':
      return 'Close & late';
    case 'knockdown':
      return 'Knockdown';
    case 'championship_rounds':
      return 'Championship rounds';
    case 'title_fight':
      return 'Title fight';
    case 'main_event':
      return 'Main event';
    case 'fight_on':
      return 'Fight on';
    case 'walkouts':
      return 'Walkouts';
    case 'upset':
      return 'Upset alert';
    case 'ranked':
      return 'Ranked matchup';
    case 'big_moment':
      return 'Big moment';
    case 'wp_swing':
      return 'Win-prob swing';
    case 'favorite_team':
      return 'Your team';
    case 'best_available':
      return 'Best available';
    case 'pinned':
      return 'Pinned by you';
    default: {
      const never: never = reason;
      return never;
    }
  }
}

/** What a director row needs to say why a game is where it is. No score: words and data only. */
export interface DirectorRowIn {
  reason: ReasonId;
  content: ContentType;
  anticipation: boolean;
  garbage: boolean;
  excluded: boolean;
  breakState: string;
}

/**
 * A director row's reason in plain words (Blitz side panel, 2026-12-15): "Red zone, Q4 4:12",
 * "Upset alert", "In a break". The clock is the feed's own label; nothing here is a score.
 */
export function directorLine(row: DirectorRowIn, clock?: string | null): string {
  if (row.excluded) return row.breakState === 'live' ? 'Not featured now' : 'In a break';
  const parts = [reasonLabel(row.reason)];
  const c = clock?.trim();
  // During a fight card's entrances the clock says "Walkouts" too.
  if (c && c !== parts[0]) parts.push(c);
  let line = parts.join(', ');
  const tags: string[] = [];
  const tag = contentTag(row.content);
  if (tag) tags.push(tag.toLowerCase());
  if (row.anticipation) tags.push('coming up');
  if (row.garbage) tags.push('garbage time');
  if (tags.length) line += ` · ${tags.join(' · ')}`;
  return line;
}
