import { contentTag, reasonFamily } from './reasons';

describe('reasons', () => {
  it('puts every reason in a family', () => {
    expect(reasonFamily('walk_off')).toBe('decider');
    expect(reasonFamily('empty_net')).toBe('late');
    expect(reasonFamily('fourth_down')).toBe('scoring');
    expect(reasonFamily('big_moment')).toBe('scoring');
    expect(reasonFamily('tying_run_up')).toBe('scoring_position');
    expect(reasonFamily('ranked')).toBe('upset');
    expect(reasonFamily('pinned')).toBe('pinned');
  });

  it('tags a highlight and leaves live play untagged', () => {
    expect(contentTag('highlight_or_replay')).toBe('Highlight');
    expect(contentTag('live_gameplay')).toBeNull();
    expect(contentTag('unknown')).toBeNull();
  });
});
