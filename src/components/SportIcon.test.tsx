import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { boardFor } from '../lib/boards';
import { SportIcon } from './SportIcon';

describe('SportIcon', () => {
  it('draws a soccer ball for soccer and the basketball for both basketball boards', () => {
    const mark = (sport: string) =>
      render(<SportIcon sport={sport} />)
        .container.querySelector('svg')
        ?.getAttribute('data-sport');
    expect(mark(boardFor('soccer').sport)).toBe('soccer');
    expect(mark(boardFor('college_basketball').sport)).toBe('basketball');
    expect(mark(boardFor('basketball').sport)).toBe('basketball');
  });
});
