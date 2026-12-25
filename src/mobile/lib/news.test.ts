import { describe, expect, it } from 'vitest';
import type { NewsView } from '../../types';
import { headlineText, leadSize, NEWS_START, newsLayout, onNewsPage, type PhoneNewsFilters } from './news';

const NOON = new Date(2026, 9, 3, 12).getTime();
const HOUR = 3_600_000;

function story(id: string, over: Partial<NewsView> = {}): NewsView {
  return {
    id,
    feedId: 'f',
    source: 'ESPN College Football',
    builtin: true,
    headline: `Story ${id}`,
    teaser: '',
    author: null,
    categories: [],
    via: null,
    at: NOON,
    atFromFeed: true,
    firstSeen: NOON,
    url: 'https://news.example.org/story',
    image: null,
    sport: 'college_football',
    teams: [],
    gameId: null,
    alsoIn: [],
    yourTeam: false,
    onTile: null,
    ...over,
  };
}
const ids = (items: readonly NewsView[]) => items.map((item) => item.id).join('');

describe('newsLayout', () => {
  const day = [
    story('a', { at: NOON }),
    story('b', { at: NOON - HOUR }),
    story('c', { at: NOON - 2 * HOUR }),
    story('d', { at: NOON - 3 * HOUR }),
    story('e', { at: NOON - 26 * HOUR }),
    story('f', { at: NOON - 80 * HOUR }),
  ];

  it('three stories lead to the clips, and the rest are by day', () => {
    const { lead, days } = newsLayout(day, NOON, true);
    expect(ids(lead)).toBe('abc');
    expect(days.map((d) => [d.name, ids(d.items)])).toEqual([
      ['Today', 'd'],
      ['Yesterday', 'e'],
      ['Earlier', 'f'],
    ]);
  });

  it('without clips the first day stays whole', () => {
    const { lead, days } = newsLayout(day, NOON, false);
    expect(ids(lead)).toBe('abcd');
    expect(days.map((d) => d.name)).toEqual(['Yesterday', 'Earlier']);
  });

  it('a quiet day: the lead is what there is', () => {
    expect(ids(newsLayout(day.slice(4), NOON, true).lead)).toBe('ef');
    expect(newsLayout(day.slice(4), NOON, true).days).toEqual([]);
    const { lead, days } = newsLayout(day.slice(4), NOON, false);
    expect([ids(lead), days.map((d) => d.name)]).toEqual(['e', ['Earlier']]);
    expect(newsLayout([], NOON, true)).toEqual({ lead: [], days: [] });
  });
});

describe('onNewsPage', () => {
  const on = (item: NewsView, over: Partial<PhoneNewsFilters>) =>
    onNewsPage(item, { ...NEWS_START, ...over });

  it('sport, publisher, list and team each narrow the page', () => {
    const espn = story('a', { teams: ['LKS'], yourTeam: true });
    const mine = story('b', { source: 'Campus wire', builtin: false, sport: 'hockey' });
    expect(on(espn, {})).toBe(true);
    expect([on(espn, { sport: 'cfb' }), on(mine, { sport: 'cfb' })]).toEqual([true, false]);
    expect([on(espn, { publisher: 'espn' }), on(espn, { publisher: 'yahoo' })]).toEqual([true, false]);
    expect([on(espn, { publisher: 'user' }), on(mine, { publisher: 'user' })]).toEqual([false, true]);
    expect([on(espn, { list: 'mine' }), on(mine, { list: 'mine' })]).toEqual([true, false]);
    expect([on(espn, { team: 'LKS' }), on(mine, { team: 'LKS' })]).toEqual([true, false]);
  });
});

describe('the big headline', () => {
  it('is set smaller as it gets longer', () => {
    expect(leadSize('Lakeshire holds off Ember Ridge')).toBe('short');
    expect(leadSize('Ember Ridge’s walk-on QB has three total TDs in his first start')).toBe('mid');
    expect(leadSize('Ironwood State’s coach says the competition at tackle goes on through fall camp')).toBe(
      'long',
    );
  });

  it('keeps a score on one line', () => {
    expect(headlineText('Lakeshire goes ahead 12–7 with 7:01 left')).toBe(
      'Lakeshire goes ahead 12\u2060–\u20607 with 7:01 left',
    );
    expect(headlineText('Rangers top Devils 4-2 – again')).toBe('Rangers top Devils 4-2 – again');
  });
});
