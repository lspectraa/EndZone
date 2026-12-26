import { contentTag, directorLine, reasonFamily, reasonLabel } from './reasons';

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

  it('puts a bout with the other games by what is at stake (ez-038)', () => {
    expect(reasonFamily('knockdown')).toBe('scoring');
    expect(reasonFamily('championship_rounds')).toBe('late');
    for (const id of ['title_fight', 'main_event', 'fight_on', 'walkouts'] as const) {
      expect(reasonFamily(id)).toBe('best');
    }
  });

  it('tags a highlight and leaves live play untagged', () => {
    expect(contentTag('highlight_or_replay')).toBe('Highlight');
    expect(contentTag('live_gameplay')).toBeNull();
    expect(contentTag('unknown')).toBeNull();
  });

  it('labels every reason in plain words, as the core does', () => {
    expect(reasonLabel('red_zone')).toBe('Red zone');
    expect(reasonLabel('upset')).toBe('Upset alert');
    expect(reasonLabel('close_late')).toBe('Close & late');
    expect(reasonLabel('pinned')).toBe('Pinned by you');
    expect(reasonLabel('knockdown')).toBe('Knockdown');
    expect(reasonLabel('championship_rounds')).toBe('Championship rounds');
    expect(reasonLabel('title_fight')).toBe('Title fight');
    expect(reasonLabel('main_event')).toBe('Main event');
    expect(reasonLabel('fight_on')).toBe('Fight on');
    expect(reasonLabel('walkouts')).toBe('Walkouts');
  });

  it('writes a director row as its reason and the feed clock, never a score', () => {
    const base = {
      reason: 'red_zone' as const,
      content: 'live_gameplay' as const,
      anticipation: false,
      garbage: false,
      excluded: false,
      breakState: 'live',
    };
    expect(directorLine(base, 'Q4 4:12')).toBe('Red zone, Q4 4:12');
    expect(directorLine({ ...base, reason: 'upset' })).toBe('Upset alert');
    expect(directorLine({ ...base, reason: 'fight_on' }, 'R2 3:14')).toBe('Fight on, R2 3:14');
    expect(directorLine({ ...base, reason: 'walkouts' }, 'Walkouts')).toBe('Walkouts');
    expect(directorLine({ ...base, content: 'highlight_or_replay', anticipation: true })).toBe(
      'Red zone · highlight · coming up',
    );
    expect(directorLine({ ...base, excluded: true, breakState: 'break' })).toBe('In a break');
    expect(directorLine({ ...base, excluded: true })).toBe('Not featured now');
  });
});
