import type { Sport } from '../types';

/** Visual family for a hero. Both basketball games share the court; baseball and MMA stay neutral. */
export type SportTheme = 'football' | 'hoops' | 'hockey' | 'soccer' | 'neutral';

export function themeFor(sport: Sport | undefined): SportTheme {
  switch (sport) {
    case 'college_football':
    case 'pro_football':
    case undefined:
      return 'football';
    case 'basketball':
    case 'college_basketball':
      return 'hoops';
    case 'hockey':
      return 'hockey';
    case 'soccer':
      return 'soccer';
    case 'baseball':
    case 'mma':
      return 'neutral';
    default: {
      const never: never = sport;
      return never;
    }
  }
}

export function themeLabel(theme: SportTheme): string {
  switch (theme) {
    case 'football':
      return 'Football';
    case 'hoops':
      return 'Basketball';
    case 'hockey':
      return 'Hockey';
    case 'soccer':
      return 'Soccer';
    case 'neutral':
      return 'Baseball';
    default: {
      const never: never = theme;
      return never;
    }
  }
}
