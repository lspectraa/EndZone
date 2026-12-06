import { describe, expect, it } from 'vitest';
import { themeFor } from './sportTheme';

describe('sport themes', () => {
  it('maps each sport onto one theme', () => {
    expect(themeFor('college_football')).toBe('football');
    expect(themeFor('pro_football')).toBe('football');
    expect(themeFor(undefined)).toBe('football');
    expect(themeFor('basketball')).toBe('hoops');
    expect(themeFor('hockey')).toBe('hockey');
    expect(themeFor('baseball')).toBe('neutral');
  });
});
