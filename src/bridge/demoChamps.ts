import type { GameView, Sport } from '../types';

/**
 * Made-up title games for the browser preview (`?champs=demo`, ez-053), one for each sport and each kind
 * of tag the core writes (`championship.rs`). The teams are the design board's, and fictional. The fight
 * is the UFC card's own (`?mma=title`). Only the preview uses this. The app reads the feed.
 */

type Side = readonly [abbr: string, name: string, color: string, score: number];

function title(
  sport: Sport,
  league: string,
  champLabel: string,
  [away, home]: readonly [Side, Side],
  over: Partial<GameView> & Pick<GameView, 'period' | 'clockSecs' | 'clockLabel'>,
): GameView {
  const team = ([abbr, name, color]: Side): GameView['away'] => ({
    id: `champ-${abbr.toLowerCase()}`,
    abbr,
    name,
    color,
    rank: null,
  });
  return {
    id: `champ-${sport}-${abbrs(away, home)}`,
    sport,
    league,
    champLabel,
    away: team(away),
    home: team(home),
    awayScore: away[3],
    homeScore: home[3],
    status: 'in_progress',
    situationLabel: '',
    possession: null,
    homeWp: 0.5,
    redZone: false,
    breakState: 'live',
    broadcasts: ['Harbor Network'],
    ...over,
  };
}

const abbrs = (away: Side, home: Side) => `${away[0]}-${home[0]}`.toLowerCase();

/** What the recorded game on the program tile is played for, so the featured game is a title game too. */
export const DEMO_FEATURED_TITLE = 'NATIONAL TITLE';

export function demoChampGames(): GameView[] {
  return [
    title(
      'pro_football',
      'NFL',
      'CONF FINAL',
      [
        ['RVR', 'Riverfront', '#d94b38', 17],
        ['KNG', 'Kingsport', '#2e6ee6', 13],
      ],
      { period: 3, clockSecs: 520, clockLabel: 'Q3 8:40', situationLabel: '2nd & 6 · KNG 41' },
    ),
    title(
      'college_basketball',
      'NCAAM',
      'FINAL FOUR',
      [
        ['HLW', 'Hollow Creek', '#2d9e6f', 61],
        ['BRM', 'Bramble U', '#d1495b', 58],
      ],
      { period: 2, clockSecs: 372, clockLabel: '2nd half 6:12' },
    ),
    title(
      'basketball',
      'NBA',
      'FINALS - GM 7',
      [
        ['SOL', 'Solstice', '#e87a24', 104],
        ['NRD', 'Northstar', '#4d6cfa', 101],
      ],
      { period: 4, clockSecs: 104, clockLabel: 'Q4 1:44' },
    ),
    title(
      'hockey',
      'NHL',
      'CUP FINAL - GM 6',
      [
        ['GLA', 'Glacier', '#38b6e8', 3],
        ['FRG', 'Forge', '#c83e4d', 2],
      ],
      { period: 3, clockSecs: 378, clockLabel: '3rd 6:18', situationLabel: 'GLA power play' },
    ),
    title(
      'baseball',
      'MLB',
      'WORLD SERIES',
      [
        ['BAY', 'Bayview', '#1f8a65', 5],
        ['MET', 'Metro', '#3b5ec9', 4],
      ],
      { period: 8, clockSecs: 0, clockLabel: 'Bot 8th' },
    ),
    title(
      'soccer',
      'CUP',
      'CUP FINAL',
      [
        ['HRB', 'Harbor FC', '#d6334a', 1],
        ['LKS', 'Lakeside', '#2573d9', 1],
      ],
      { period: 2, clockSecs: 720, clockLabel: "78'" },
    ),
    // The widest pair on the phone: the longest tag beside the longest status.
    title(
      'hockey',
      'NHL',
      'CUP FINAL - GM 5',
      [
        ['PKS', 'Peaks', '#4a6fa5', 1],
        ['DUN', 'Dune', '#b4532a', 0],
      ],
      {
        period: 2,
        clockSecs: 0,
        clockLabel: '2nd intermission',
        status: 'intermission',
        breakState: 'intermission',
      },
    ),
  ];
}
