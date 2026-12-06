import type { Sport } from '../types';

/** Visual family for a hero. Soccer is ready for a future sport value; nothing returns it yet. */
export type SportTheme = 'football' | 'hoops' | 'hockey' | 'soccer' | 'neutral';

export function themeFor(sport: Sport | undefined): SportTheme {
  switch (sport) {
    case 'college_football':
    case 'pro_football':
    case undefined:
      return 'football';
    case 'basketball':
      return 'hoops';
    case 'hockey':
      return 'hockey';
    case 'baseball':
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
