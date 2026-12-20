import { describe, expect, it } from 'vitest';
import { bestSource, matchGame, matchScore } from './matchGame';
import type { GameView, UserSource } from '../types';

function game(over: Partial<GameView> & Pick<GameView, 'id'>): GameView {
  const team = (abbr: string, name: string, shortName?: string) => ({
    id: abbr,
    abbr,
    name,
    color: '#224466',
    rank: null,
    shortName,
  });
  return {
    home: team('LKS', 'Lakeshire', 'Shire'),
    away: team('ER', 'Ember Ridge', 'Ridge'),
    homeScore: 0,
    awayScore: 0,
    status: 'in_progress',
    period: 1,
    clockSecs: 600,
    clockLabel: '1st 10:00',
    situationLabel: '1st period',
    possession: null,
    homeWp: null,
    redZone: false,
    breakState: 'live',
    sport: 'hockey',
    ...over,
  };
}

describe('matchGame', () => {
  const hockey = game({ id: 'h' });
  const football = game({
    id: 'f',
    sport: 'college_football',
    away: { id: 'a', abbr: 'CWT', name: 'Coldwater Tech', color: '#123456', rank: null },
    home: { id: 'b', abbr: 'IWS', name: 'Ironwood State', color: '#654321', rank: null },
  });

  it('matches both nicknames in a stream title', () => {
    expect(matchScore('Ridge vs Lakeshire', hockey)).toBeGreaterThanOrEqual(2);
    expect(matchGame('Ridge vs Lakeshire', [football, hockey])?.id).toBe('h');
  });

  it('does not match a shorter name inside a longer one', () => {
    const shorter = game({
      id: 'short',
      sport: 'college_football',
      away: { id: 'irn', abbr: 'IRN', name: 'Ironwood', color: '#123456', rank: null },
      home: { id: 'hbr', abbr: 'HBR', name: 'Harbor Point', color: '#654321', rank: null },
    });
    expect(matchScore('Ironwood State at Coldwater Tech', shorter)).toBe(0);
    expect(matchScore('Member Ridgeline', hockey)).toBe(0);
    expect(matchScore('Ironwood State at Coldwater Tech', football)).toBeGreaterThanOrEqual(2);
  });

  it('does not let a long title steal a short network name', () => {
    const hinted = {
      ...football,
      away: { ...football.away, name: 'Coldwater Tech' },
    };
    const title = 'Ridge vs Lakeshire on EZN with a long stream title';
    expect(matchScore(title, hockey)).toBeGreaterThan(matchScore('EZN', hinted));
    expect(matchScore(title, hinted)).toBe(0);
  });

  it('ignores a single nickname with nothing else', () => {
    expect(matchScore('Ridge highlights', hockey)).toBe(0);
  });

  it('uses a parenthetical campus tag to tell two schools apart', () => {
    const primary = game({
      id: 'primary',
      sport: 'college_football',
      away: { id: 'ebr', abbr: 'EBR', name: 'Ember', color: '#123456', rank: null },
      home: { id: 'hbr', abbr: 'HBR', name: 'Harbor Point', color: '#654321', rank: null },
    });
    const other = game({
      id: 'other',
      sport: 'college_football',
      away: { id: 'emc', abbr: 'EMC', name: 'Ember (CW)', color: '#123456', rank: null },
      home: { id: 'iws', abbr: 'IWS', name: 'Ironwood State', color: '#654321', rank: null },
    });
    const board = [primary, other];
    expect(matchGame('Ember (ER) at Harbor Point', board)?.id).toBe('primary');
    expect(matchGame('Ember (CW) at Ironwood State', board)?.id).toBe('other');
    expect(matchGame('Ember CW at Ironwood State', board)?.id).toBe('other');
    expect(matchGame('Ember-ER at Harbor Point', board)?.id).toBe('primary');
    expect(matchGame('Ember-CW at Ironwood State', board)?.id).toBe('other');
    expect(matchGame('Ember (CW) Gulls at Ironwood State', board)?.id).toBe('other');
    expect(matchGame('Ember at Harbor Point', board)?.id).toBe('primary');
    expect(matchGame('Ember (CW) at Harbor Point', board)?.id).toBe('other');
    expect(matchScore('Coldwater Tech (HD) at Ironwood State', football)).toBeGreaterThanOrEqual(2);
    expect(matchScore('Ember', primary)).toBeGreaterThanOrEqual(2);
    const tiny = game({
      id: 'tiny',
      sport: 'college_football',
      away: { id: 'elx', abbr: 'ELX', name: 'Elm', color: '#123456', rank: null },
      home: { id: 'nrw', abbr: 'NRW', name: 'Northwind', color: '#654321', rank: null },
    });
    expect(matchScore('Elm', tiny)).toBe(0);
  });

  it('matches Miami (FL) and Ohio stream titles to the right schools', () => {
    const team = (id: string, abbr: string, name: string, shortName: string) => ({
      id,
      abbr,
      name,
      color: '#123456',
      rank: null,
      shortName,
    });
    const fl = game({
      id: 'fl',
      sport: 'college_football',
      away: team('ttu', 'TTU', 'Texas Tech Red Raiders', 'Texas Tech'),
      home: team('mia', 'MIA', 'Miami Hurricanes', 'Miami'),
    });
    const oh = game({
      id: 'oh',
      sport: 'college_football',
      away: team('del', 'DEL', 'Delaware Blue Hens', 'Delaware'),
      home: team('moh', 'M-OH', 'Miami (OH) RedHawks', 'Miami OH'),
    });
    const bobcats = game({
      id: 'ohio',
      sport: 'college_football',
      away: team('ohio', 'OHIO', 'Ohio Bobcats', 'Ohio'),
      home: team('ndsu', 'NDSU', 'North Dakota State Bison', 'N Dakota St'),
    });
    const buckeyes = game({
      id: 'osu',
      sport: 'college_football',
      away: team('mich', 'MICH', 'Michigan Wolverines', 'Michigan'),
      home: team('osu', 'OSU', 'Ohio State Buckeyes', 'Ohio State'),
    });
    const board = [fl, oh, bobcats, buckeyes];
    expect(matchGame('Miami (FL) vs Texas Tech', board)?.id).toBe('fl');
    expect(matchGame('Miami (OH) vs Delaware', board)?.id).toBe('oh');
    expect(matchGame('Ohio vs North Dakota State', board)?.id).toBe('ohio');
    expect(matchGame('Ohio State vs Michigan', board)?.id).toBe('osu');
    expect(matchGame('Ohio State vs Mississippi Valley State', board)?.id).toBe('osu');
  });

  it('matches school acronyms and falls back to one school', () => {
    const both = game({
      id: 'both',
      sport: 'college_football',
      away: { id: 'cwt', abbr: 'CWT', name: 'Coldwater Tech', color: '#123456', rank: null },
      home: { id: 'iws', abbr: 'IWS', name: 'Ironwood State', color: '#654321', rank: null },
    });
    const one = game({
      id: 'one',
      sport: 'college_football',
      away: { id: 'cwt', abbr: 'CWT', name: 'Coldwater Tech', color: '#123456', rank: null },
      home: { id: 'nrw', abbr: 'NRW', name: 'Northwind', color: '#654321', rank: null },
    });
    const hyphen = game({
      id: 'hyphen',
      sport: 'college_football',
      away: { id: 'ecw', abbr: 'E-CW', name: 'Ember (CW)', color: '#123456', rank: null },
      home: { id: 'hbr', abbr: 'HBR', name: 'Harbor Point', color: '#654321', rank: null },
    });
    expect(matchGame('CT at IS', [both, one])?.id).toBe('both');
    expect(matchGame('C.W.T. at I.W.S.', [both])?.id).toBe('both');
    expect(matchGame('cwt at iws', [both])?.id).toBe('both');
    expect(matchGame('ct at is', [both])).toBeUndefined();
    expect(matchGame('E-CW at HBR', [hyphen])?.id).toBe('hyphen');
    expect(matchGame('CT vs Northwind', [both, one])?.id).toBe('one');
    expect(matchGame('CT vs Somebody', [both])).toBeUndefined();
    expect(matchGame('CWT', [both])?.id).toBe('both');
    expect(matchGame('IWS at Northwind', [both, one])?.id).toBe('one');
    expect(matchGame('THIS IS GAMEDAY', [both])).toBeUndefined();
    const era = game({
      id: 'era',
      sport: 'college_football',
      away: { id: 'emb', abbr: 'EMB', name: 'Ember Ridge Academy', color: '#123456', rank: null },
      home: { id: 'hbr', abbr: 'HBR', name: 'Harbor Point', color: '#654321', rank: null },
    });
    expect(matchGame('Golden Era Classics', [era])).toBeUndefined();
    const harbor = game({
      id: 'harbor',
      sport: 'college_football',
      away: { id: 'cwt', abbr: 'CWT', name: 'Coldwater Tech', color: '#123456', rank: null },
      home: { id: 'hbr', abbr: 'HBR', name: 'Harbor Point', color: '#654321', rank: null },
    });
    expect(matchGame('CWT vs Harbor Point', [harbor])?.id).toBe('harbor');
  });

  it('matches a short school name to the longer feed name', () => {
    const long = game({
      id: 'long',
      sport: 'college_football',
      away: { id: 'a', abbr: 'LKG', name: 'Lakeshire Gulls', color: '#123456', rank: null },
      home: { id: 'b', abbr: 'HPM', name: 'Harbor Point Lanterns', color: '#654321', rank: null },
    });
    const exact = game({
      id: 'exact',
      sport: 'college_football',
      away: { id: 'c', abbr: 'LAK', name: 'Lakeshire', color: '#123456', rank: null },
      home: { id: 'd', abbr: 'HBR', name: 'Harbor Point', color: '#654321', rank: null },
    });
    expect(matchScore('Lakeshire vs Harbor Point', long)).toBe(2);
    expect(matchScore('Lakeshire @ Harbor Point', long)).toBe(2);
    expect(matchScore('Lakeshire - Harbor Point', long)).toBe(2);
    expect(matchScore('Lakeshire State vs Harbor Point', long)).toBe(1);
    expect(matchScore('Lakeshire Gulls vs Harbor Point Lanterns', exact)).toBe(0);
    expect(matchScore('Lakeshire vs Harbor Point', exact)).toBe(3);
    expect(matchGame('Lakeshire vs Harbor Point', [long, exact])?.id).toBe('exact');
    expect(matchGame('LKG', [long])?.id).toBe('long');
  });

  it('lines a saved channel up with the game it names', () => {
    const src: UserSource = {
      id: 'src-1',
      label: 'Add-on channel · Coldwater Tech at Ironwood State',
      kind: { kind: 'stream_url', url: 'https://stream.example.org/a.m3u8' },
      broadcastHint: 'Coldwater Tech at Ironwood State',
      origin: 'Add-on manifest',
    };
    expect(bestSource(football, [src])?.id).toBe('src-1');
    expect(bestSource(hockey, [src])).toBeUndefined();
  });

  it('does not offer a hockey stream on a football game', () => {
    const hockeyStream: UserSource = {
      id: 'src-h',
      label: 'Add-on channel · Ember Ridge at Lakeshire',
      kind: { kind: 'stream_url', url: 'https://stream.example.org/h.m3u8' },
      broadcastHint: 'Ember Ridge at Lakeshire',
      matchText: 'Ember Ridge at Lakeshire',
      origin: 'Add-on manifest',
    };
    const footballGame = game({
      id: 'fb',
      sport: 'pro_football',
      away: { id: 'g', abbr: 'GBU', name: 'Granite Bluff', color: '#123456', rank: null },
      home: { id: 'm', abbr: 'MVU', name: 'Marrow Valley', color: '#654321', rank: null },
    });
    const board = [footballGame, hockey];
    expect(bestSource(footballGame, [hockeyStream], board)).toBeUndefined();
    expect(bestSource(hockey, [hockeyStream], board)?.id).toBe('src-h');
    const stamped: UserSource = {
      ...hockeyStream,
      id: 'src-bad',
      broadcastHint: 'Granite Bluff at Marrow Valley',
    };
    expect(bestSource(footballGame, [stamped], board)).toBeUndefined();
  });
});
