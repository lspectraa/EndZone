import { breakdown } from '../test/fixtures';
import { contentTag, formula, reasonFamily } from './reasons';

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

  it('writes the SPEC worked example as a formula', () => {
    const b = breakdown(208.7, {
      situation: 85,
      sportWeight: 1.3,
      playoff: 2.2,
      content: 0.55,
      userTeam: 35,
      anticipation: 40,
    });
    expect(formula(b, 'highlight_or_replay')).toBe(
      'Situation 85 × sport 1.3 × playoff 2.2 × highlight 0.55 + team 35 + coming up 40 = 208.7',
    );
    expect(formula(breakdown(12), 'live_gameplay')).toBe('Situation 12 = 12');
    expect(formula(breakdown(55, { situation: 45, imminent: 10 }), 'live_gameplay')).toBe(
      'Situation 45 + imminent 10 = 55',
    );
  });
});
