import { describe, expect, it } from 'vitest';
import { finalSideFit } from './finalFit';

describe('finalSideFit', () => {
  it('keeps the name when it fits between the logo and the score', () => {
    expect(finalSideFit(500, 84, 90, 14, 180)).toEqual({ name: true, score: true });
  });

  it('drops the name when it would clip and keeps the logo and score', () => {
    expect(finalSideFit(220, 84, 90, 14, 180)).toEqual({ name: false, score: true });
  });

  it('drops the name and the score when the number itself would clip', () => {
    expect(finalSideFit(160, 84, 120, 14, 40)).toEqual({ name: false, score: false });
  });

  it('keeps the text until the side has been measured', () => {
    expect(finalSideFit(0, 0, 0, 0, 0)).toEqual({ name: true, score: true });
  });
});
