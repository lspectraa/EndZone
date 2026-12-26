import { describe, expect, it } from 'vitest';
import { themeFor, themeLabel } from './sportTheme';

describe('sport themes', () => {
  it('maps each sport onto one theme', () => {
    expect(themeFor('college_football')).toBe('football');
    expect(themeFor('pro_football')).toBe('football');
    expect(themeFor(undefined)).toBe('football');
    expect(themeFor('basketball')).toBe('hoops');
    expect(themeFor('hockey')).toBe('hockey');
    expect(themeFor('baseball')).toBe('neutral');
    expect(themeFor('mma')).toBe('neutral');
    expect(themeFor('college_basketball')).toBe('hoops');
    expect(themeFor('soccer')).toBe('soccer');
    expect(themeLabel(themeFor('soccer'))).toBe('Soccer');
  });
});
