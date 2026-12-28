import { game } from '../test/fixtures';
import type { GameView, Sport, Team } from '../types';
import {
  backdropSport,
  featuredGame,
  firstView,
  glowColor,
  sceneOf,
  showScene,
  type BackdropScene,
  type BackdropSport,
  type BackdropView,
} from './backdrop';

const team = (over: Partial<Team> = {}): Team => ({
  id: 't',
  abbr: 'TTT',
  name: 'Team',
  color: '#e05a7a',
  rank: null,
  ...over,
});
const rose = team({ id: 'a', color: '#e05a7a' });
const blue = team({ id: 'h', color: '#5aa0e0' });
const on = (id: string, over: Partial<GameView> = {}) =>
  game(id, { status: 'in_progress', away: rose, home: blue, ...over });

describe('which sport is drawn', () => {
  it.each<[Sport | undefined, BackdropSport]>([
    ['college_football', 'football'],
    ['pro_football', 'football'],
    ['basketball', 'hoops'],
    ['college_basketball', 'hoops'],
    ['hockey', 'hockey'],
    ['soccer', 'soccer'],
    ['baseball', 'baseball'],
    ['mma', 'neutral'],
    [undefined, 'football'],
  ])('%s is %s', (sport, drawn) => {
    expect(backdropSport(sport)).toBe(drawn);
  });

  it('is the neutral stadium for a sport this build does not know', () => {
    expect(backdropSport('lacrosse' as Sport)).toBe('neutral');
  });
});

describe('slate state', () => {
  it.each<[GameView['status'], BackdropScene['state']]>([
    ['in_progress', 'live'],
    ['halftime', 'live'],
    ['intermission', 'live'],
    ['delayed', 'live'],
    ['scheduled', 'pregame'],
    ['final', 'quiet'],
    ['postponed', 'quiet'],
  ])('a game that is %s is %s', (status, state) => {
    expect(sceneOf(on('g', { status, sport: 'hockey' }))).toMatchObject({ sport: 'hockey', state });
  });

  it('is a quiet football field with no game at all', () => {
    expect(sceneOf(null)).toEqual({ sport: 'football', state: 'quiet', away: null, home: null });
  });

  it('has the teams’ colours only while the game is on', () => {
    expect(sceneOf(on('g'))).toMatchObject({ away: '#e05a7a', home: '#5aa0e0' });
    expect(sceneOf(on('g', { status: 'scheduled' }))).toMatchObject({ away: null, home: null });
    expect(sceneOf(on('g', { status: 'final' }))).toMatchObject({ away: null, home: null });
  });

  it('is neutral at the edges too for a sport this build does not know', () => {
    const scene = sceneOf(on('g', { sport: 'lacrosse' as Sport }));
    expect(scene).toEqual({ sport: 'neutral', state: 'live', away: null, home: null });
  });
});

describe('edge glow colour', () => {
  it('is the team’s own colour, as in the locked pictures', () => {
    for (const color of ['#e05a7a', '#5aa0e0', '#e07a3d', '#2e7d4f', '#5aa8e0', '#d0584f']) {
      expect(glowColor(team({ color }))).toBe(color);
    }
  });

  it('tones white down, so text on the glow stays readable', () => {
    expect(glowColor(team({ color: '#ffffff' }))).toBe('#bababa');
    expect(glowColor(team({ color: '#fff200' }))).toBe('#c9be00');
  });

  it('brightens a colour too dark to show, and keeps its hue', () => {
    expect(glowColor(team({ color: '#0c2340' }))).toBe('#17447d');
    expect(glowColor(team({ color: '#500000' }))).toBe('#7d0000');
  });

  it('is the second colour of a team in black', () => {
    expect(glowColor(team({ color: '#000000', alternateColor: '#d0584f' }))).toBe('#d0584f');
    expect(glowColor(team({ color: '#000000' }))).toBeNull();
    expect(glowColor(team({ color: '#000000', alternateColor: '#070707' }))).toBeNull();
  });

  it('is missing when the feed sent none, or something that is not a colour', () => {
    expect(glowColor(team({ color: '#ff00ff', colorMissing: true, alternateColor: '#c60c30' }))).toBeNull();
    expect(glowColor(team({ color: 'tomato' }))).toBeNull();
    expect(glowColor(team({ color: '' }))).toBeNull();
  });

  it('falls back one side at a time', () => {
    const scene = sceneOf(on('g', { away: team({ colorMissing: true }) }));
    expect(scene).toEqual({ sport: 'football', state: 'live', away: null, home: '#5aa0e0' });
  });
});

describe('the featured game of a list', () => {
  const low = on('low', { topRank: 5 });
  const best = on('best', { topRank: 1 });
  const soon = on('soon', { status: 'scheduled', startsAt: 2_000, topRank: 2 });
  const over = on('over', { status: 'final', topRank: 0 });

  it('is the core’s top game of those that are on', () => {
    expect(featuredGame([over, low, soon, best], [])?.id).toBe('best');
  });

  it('is the one on the program tile when the list has it', () => {
    const tiles = [{ index: 0, gameId: 'low', featured: true }];
    expect(featuredGame([low, best], tiles)?.id).toBe('low');
    expect(featuredGame([best, soon], tiles)?.id).toBe('best');
  });

  it('is the next one up, then a final, when nothing is on', () => {
    expect(featuredGame([over, soon], [])?.id).toBe('soon');
    expect(featuredGame([over], [])?.id).toBe('over');
    expect(featuredGame([], [])).toBeNull();
  });
});

describe('one picture into the next', () => {
  const scene = (sport: BackdropSport): BackdropScene => ({ sport, state: 'live', away: null, home: null });
  /** Lower first, the one that is on marked. */
  const read = (v: BackdropView) => v.layers.map((l) => l.scene.sport + (l.id === v.on ? '*' : ''));
  const done = () => 1;
  const start = firstView(scene('football'));

  it('starts with one layer', () => {
    expect(read(start)).toEqual(['football*']);
  });

  it('does nothing for the scene that is on', () => {
    expect(showScene(start, { ...scene('football') }, done)).toBe(start);
  });

  it('brings the next scene in over the one on screen', () => {
    const hoops = showScene(start, scene('hoops'), () => NaN);
    expect(read(hoops)).toEqual(['football', 'hoops*']);
    expect(read(showScene(hoops, scene('hockey'), done))).toEqual(['hoops', 'hockey*']);
  });

  it('turns a fade around instead of starting a third layer', () => {
    const hoops = showScene(start, scene('hoops'), () => NaN);
    const back = showScene(hoops, scene('football'), () => 0.5);
    expect(back.layers).toBe(hoops.layers);
    expect(read(back)).toEqual(['football*', 'hoops']);
    // Turned back for good, the one it left is no part of the next hand-over.
    expect(read(showScene(back, scene('hockey'), () => 0))).toEqual(['football', 'hockey*']);
  });

  it('comes in over whichever there is more of when a fade is cut short', () => {
    const hoops = showScene(start, scene('hoops'), () => NaN);
    expect(read(showScene(hoops, scene('hockey'), () => 0.2))).toEqual(['football', 'hockey*']);
    expect(read(showScene(hoops, scene('hockey'), () => 0.9))).toEqual(['hoops', 'hockey*']);
  });

  it('takes the one that is on when the opacity cannot be read', () => {
    const hoops = showScene(start, scene('hoops'), () => NaN);
    expect(read(showScene(hoops, scene('hockey'), () => NaN))).toEqual(['hoops', 'hockey*']);
    const back = showScene(hoops, scene('football'), () => NaN);
    expect(read(showScene(back, scene('hockey'), () => NaN))).toEqual(['football', 'hockey*']);
  });

  it('never has more than two layers, and always the wanted one on', () => {
    const all: BackdropSport[] = ['football', 'hoops', 'hockey', 'soccer', 'baseball', 'neutral'];
    let v = start;
    for (let i = 1; i < 400; i += 1) {
      const next = all[(i * i * 7 + i * 3) % all.length] ?? 'football';
      v = showScene(v, scene(next), () => ((i * 17) % 10) / 10);
      expect(v.layers.length).toBeLessThanOrEqual(2);
      expect(new Set(v.layers.map((l) => l.id)).size).toBe(v.layers.length);
      expect(read(v)).toContain(`${next}*`);
    }
  });

  it('counts new team colours as a new scene', () => {
    const a = firstView(sceneOf(on('g')));
    expect(showScene(a, sceneOf(on('g', { away: blue, home: rose })), done).layers).toHaveLength(2);
  });
});
