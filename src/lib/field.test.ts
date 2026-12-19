import { game } from '../test/fixtures';
import { driveDir, lineToGain, liveDown } from './field';

const eru = { id: 'eru', abbr: 'ERU', name: 'Ember Ridge', color: '#e05a7a', rank: 6 as number | null };
const lks = { id: 'lks', abbr: 'LKS', name: 'Lakeshire', color: '#5aa0e0', rank: null };

describe('liveDown', () => {
  it('reads a numbered down and a goal-to-go', () => {
    expect(liveDown('4th & 2 · ERU 21')).toEqual({ down: '4th', distance: '2', goalToGo: false, yards: 2 });
    expect(liveDown('1st & Goal · LKS 6')).toEqual({
      down: '1st',
      distance: 'Goal',
      goalToGo: true,
      yards: null,
    });
  });

  it('is null for a kickoff, a punt, a try, or an empty label', () => {
    expect(liveDown('Kickoff · ERU 35')).toBeNull();
    expect(liveDown('Punt · LKS 42')).toBeNull();
    expect(liveDown('Try (PAT) · JFS 3')).toBeNull();
    expect(liveDown('')).toBeNull();
    expect(liveDown('ERU 35')).toBeNull();
  });
});

describe('driveDir', () => {
  it('points the away team toward the home goal line and the home team the other way', () => {
    expect(driveDir('away')).toBe(1);
    expect(driveDir('home')).toBe(-1);
    expect(driveDir(null)).toBeNull();
  });
});

describe('lineToGain', () => {
  it('steps the distance in the drive direction', () => {
    expect(lineToGain(21, -1, 2, false)).toBe(19);
    expect(lineToGain(62, 1, 7, false)).toBe(69);
    expect(lineToGain(50, 1, 10, false)).toBe(60);
  });

  it('puts goal-to-go on the goal line the offence is attacking', () => {
    expect(lineToGain(94, 1, null, true)).toBe(100);
    expect(lineToGain(6, -1, null, true)).toBe(0);
    expect(lineToGain(96, 1, null, true)).toBe(100);
  });

  it('clamps a distance that would run past the goal line', () => {
    expect(lineToGain(8, -1, 15, false)).toBe(0);
    expect(lineToGain(95, 1, 12, false)).toBe(100);
  });
});

describe('sample states', () => {
  const slate = (label: string, possession: 'away' | 'home') =>
    game('x', { away: eru, home: lks, situationLabel: label, possession, redZone: label.includes('Goal') });

  it('matches the locked s1, s2 and s3 spots', () => {
    const s1 = slate('4th & 2 · ERU 21', 'home');
    const s2 = slate('1st & Goal · LKS 6', 'away');
    const s3 = slate('2nd & 7 · LKS 38', 'away');
    expect(driveDir(s1.possession)).toBe(-1);
    expect(driveDir(s2.possession)).toBe(1);
    expect(liveDown(s2.situationLabel)?.goalToGo).toBe(true);
    expect(liveDown(s3.situationLabel)?.yards).toBe(7);
    expect(lineToGain(21, -1, 2, false)).toBe(19);
    expect(lineToGain(94, 1, null, true)).toBe(100);
    expect(lineToGain(62, 1, 7, false)).toBe(69);
  });
});
