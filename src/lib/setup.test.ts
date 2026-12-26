import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../bridge';
import { FAVORITE_SPORTS } from './favorites';
import {
  LIMITED_CAPTION,
  LIMITED_SPORTS,
  SETUP_STEPS,
  clampStep,
  isSkippableStep,
  livePreview,
  setupSummary,
  shouldAutoRunSetup,
  sportTag,
  stepCount,
  stepEyebrow,
} from './setup';

describe('first-run setup', () => {
  it('has nine steps, and 02–08 can be skipped', () => {
    expect(SETUP_STEPS.map((s) => s.name)).toEqual([
      'Welcome',
      'Score data',
      'Sports',
      'Teams',
      'Streams',
      'Layout',
      'News',
      'Controller',
      'All set',
    ]);
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].filter(isSkippableStep)).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(clampStep(0)).toBe(1);
    expect(clampStep(12)).toBe(9);
    expect(stepEyebrow(3)).toBe('Step 3 of 9 · Sports');
    expect(stepCount(3)).toBe('03 / 09');
  });

  it('opens by itself only on a first run: nothing saved and no sources', () => {
    expect(shouldAutoRunSetup({ setupDone: false }, 0)).toBe(true);
    expect(shouldAutoRunSetup({ setupDone: true }, 0)).toBe(false);
    expect(shouldAutoRunSetup({ setupDone: false }, 2)).toBe(false);
  });

  it('tags the six sports the scoreboard does not fully cover as Limited', () => {
    expect([...LIMITED_SPORTS].sort()).toEqual(
      [
        'college_baseball',
        'college_hockey',
        'softball',
        'womens_college_basketball',
        'womens_pro_basketball',
        'womens_soccer',
      ].sort(),
    );
    const ids = new Set(FAVORITE_SPORTS.map((s) => s.id));
    for (const id of LIMITED_SPORTS) expect(ids.has(id)).toBe(true);
    expect(LIMITED_CAPTION).toMatch(/^Limited: the scoreboard doesn’t fully cover this sport yet\./);
    // A covered sport carries its league's name; a limited one none.
    expect(sportTag('pro_football')).toBe('NFL');
    expect(sportTag('hockey')).toBe('NHL');
    expect(sportTag('softball')).toBeNull();
  });

  it('previews the Live page: Your teams, then the picked leagues in Home order', () => {
    expect(livePreview([])).toEqual([
      '★ Your teams',
      'NFL',
      'NBA',
      'MLB',
      'NHL',
      'NCAA Football',
      "NCAA Men's Basketball",
      'Premier League',
      'MMA',
    ]);
    // Only the picked sports are polled, so the other boards aren't added to them.
    expect(livePreview(['soccer', 'hockey', 'pro_basketball', 'softball'])).toEqual([
      '★ Your teams',
      'NBA',
      'NHL',
      'Premier League',
    ]);
    expect(livePreview(['hockey', 'college_football'])).toEqual(['★ Your teams', 'NHL', 'NCAA Football']);
    expect(livePreview(['mma'])).toEqual(['★ Your teams', 'MMA']);
    // A pick with no league on Home yet: no board for it, and no default board either.
    expect(livePreview(['softball'])).toEqual(['★ Your teams']);
  });

  it('sums up the choices on the last step', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      dataAdapter: 'espn' as const,
      favoriteSports: ['pro_football', 'hockey'],
      favoriteTeams: [{ id: 'a', name: 'A', abbr: 'A', sport: 'hockey' }],
    };
    const rows = setupSummary({ settings, sources: 1, layout: 'main3', directorOn: true });
    expect(rows.map((r) => `${r.label}: ${r.value}`)).toEqual([
      'Scores: ESPN site API',
      'Sports: 2 followed',
      'Teams: 1 starred',
      'Streams: 1 stream',
      'Layout: 1 + 3 · Director on',
      `News: ${DEFAULT_SETTINGS.newsFeeds.length} of ${DEFAULT_SETTINGS.newsFeeds.length} feeds on`,
    ]);
    const auto = setupSummary({ settings: DEFAULT_SETTINGS, sources: 0, layout: null, directorOn: false });
    expect(auto.find((r) => r.key === 'layout')?.value).toBe('Auto · Director off');
    expect(auto.find((r) => r.key === 'streams')?.value).toBe('None yet');
    expect(auto.find((r) => r.key === 'sports')?.value).toBe('All sports');
  });
});
