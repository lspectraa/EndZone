import { vi } from 'vitest';
import { countSources } from './countSources';

describe('countSources', () => {
  it('asks the shell for the number and leaves the list alone', async () => {
    const listSources = vi.fn();
    expect(await countSources({ listSources, sourceCount: async () => 1042 })).toBe(1042);
    expect(listSources).not.toHaveBeenCalled();
  });

  it('counts the list where there is no such command', async () => {
    const sources = [{}, {}] as never;
    expect(await countSources({ listSources: async () => ({ sources, tiles: [] }) })).toBe(2);
  });
});
