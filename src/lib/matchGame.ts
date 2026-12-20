import type { GameView, UserSource } from '../types';

const NAME_SEPS = new Set(['at', 'vs', 'v', 'versus', 'and', 'on', 'with', 'the', 'a', 'an', 'featuring']);

/** Parentheticals that mark picture quality or a language, not a second campus. */
const NOT_A_CAMPUS = new Set(['hd', 'sd', 'en', 'cc', 'tv', 'uk', 'us']);

function isDash(c: string): boolean {
  return c === '-' || c === '\u2013' || c === '\u2014';
}

interface TitleWords {
  words: string[];
  /** Parallel to `words`: this token was written inside parentheses. */
  paren: boolean[];
  /** Parallel to `words`: this token was glued on with a dash ("Ember-ER"). */
  glued: boolean[];
  /** Parallel to `words`: every letter in the token was uppercase. */
  caps: boolean[];
}

/** Tokens of a title. `@` and a spaced dash are "versus". A dash before a number stays a split. */
function tokenize(s: string): TitleWords {
  const words: string[] = [];
  const paren: boolean[] = [];
  const glued: boolean[] = [];
  const caps: boolean[] = [];
  let cur = '';
  let inParen = false;
  let glueNext = false;
  let curCaps = true;
  let curLetter = false;
  const chars = Array.from(s);
  const push = () => {
    if (cur.length === 0) return;
    paren.push(inParen);
    glued.push(glueNext);
    caps.push(curLetter && curCaps);
    inParen = false;
    glueNext = false;
    curCaps = true;
    curLetter = false;
    words.push(cur);
    cur = '';
  };
  const pushFixed = (word: string) => {
    words.push(word);
    paren.push(false);
    glued.push(false);
    caps.push(false);
  };
  for (let i = 0; i < chars.length; i += 1) {
    const c = chars[i];
    if (c == null) continue;
    if (c === '(') {
      push();
      inParen = true;
      continue;
    }
    if (c === ')') {
      push();
      inParen = false;
      continue;
    }
    if (c === '@') {
      push();
      pushFixed('vs');
      continue;
    }
    if (isDash(c)) {
      const prev = chars[i - 1];
      const after = chars[i + 1];
      const spaced = prev != null && /\s/.test(prev) && after != null && /\s/.test(after);
      let next = '';
      for (let j = i + 1; j < chars.length; j += 1) {
        const d = chars[j];
        if (d != null && !/\s/.test(d)) {
          next = d;
          break;
        }
      }
      push();
      if (spaced && /[a-z]/i.test(next)) pushFixed('vs');
      else glueNext = true;
      continue;
    }
    if (/[a-z0-9]/i.test(c)) {
      if (/[a-z]/i.test(c)) {
        curLetter = true;
        if (c.toLowerCase() === c && c.toUpperCase() !== c) curCaps = false;
      }
      cur += c.toLowerCase();
    } else if (/\s/.test(c) && inParen && cur.length === 0) continue;
    else push();
  }
  push();
  return { words, paren, glued, caps };
}

function words(s: string): string[] {
  return tokenize(s).words;
}

function tokensMatch(hay: string[], parts: string[], minLetters: number): boolean {
  const letters = parts.reduce((n, t) => n + t.length, 0);
  if (parts.length === 0 || letters < minLetters) return false;
  for (let i = 0; i + parts.length <= hay.length; i += 1) {
    const window = hay.slice(i, i + parts.length);
    if (window.every((w, j) => w === parts[j])) {
      const next = hay[i + parts.length];
      if (next === undefined || NAME_SEPS.has(next)) return true;
    }
  }
  return false;
}

/** Two letters that disambiguate two schools sharing a name. */
function isCampusWord(word: string): boolean {
  return word.length === 2 && /^[a-z]+$/.test(word) && !NAME_SEPS.has(word) && !NOT_A_CAMPUS.has(word);
}

/** Postal codes and state names a stream title may print on a school. */
const STATE_TAGS: ReadonlyArray<readonly [string, string]> = [
  ['alabama', 'al'],
  ['alaska', 'ak'],
  ['arizona', 'az'],
  ['arkansas', 'ar'],
  ['california', 'ca'],
  ['colorado', 'co'],
  ['connecticut', 'ct'],
  ['delaware', 'de'],
  ['florida', 'fl'],
  ['georgia', 'ga'],
  ['hawaii', 'hi'],
  ['idaho', 'id'],
  ['illinois', 'il'],
  ['indiana', 'in'],
  ['iowa', 'ia'],
  ['kansas', 'ks'],
  ['kentucky', 'ky'],
  ['louisiana', 'la'],
  ['maine', 'me'],
  ['maryland', 'md'],
  ['massachusetts', 'ma'],
  ['michigan', 'mi'],
  ['minnesota', 'mn'],
  ['mississippi', 'ms'],
  ['missouri', 'mo'],
  ['montana', 'mt'],
  ['nebraska', 'ne'],
  ['nevada', 'nv'],
  ['ohio', 'oh'],
  ['oklahoma', 'ok'],
  ['oregon', 'or'],
  ['pennsylvania', 'pa'],
  ['tennessee', 'tn'],
  ['texas', 'tx'],
  ['utah', 'ut'],
  ['vermont', 'vt'],
  ['virginia', 'va'],
  ['washington', 'wa'],
  ['wisconsin', 'wi'],
  ['wyoming', 'wy'],
  ['columbia', 'dc'],
  ['nh', 'nh'],
  ['nj', 'nj'],
  ['nm', 'nm'],
  ['ny', 'ny'],
  ['nc', 'nc'],
  ['nd', 'nd'],
  ['ri', 'ri'],
  ['sc', 'sc'],
  ['wv', 'wv'],
];

function campusToken(word: string): string | undefined {
  const w = word.trim().toLowerCase();
  if (!w || NOT_A_CAMPUS.has(w) || NAME_SEPS.has(w)) return undefined;
  const state = STATE_TAGS.find(([name, code]) => w === name || w === code);
  if (state) return state[1];
  return isCampusWord(w) ? w : undefined;
}

function isStateTag(tag: string): boolean {
  return STATE_TAGS.some(([name, code]) => tag === name || tag === code);
}

/** A one-word school can be four letters. A longer name keeps the six-letter floor. */
function nameLetterMin(parts: string[]): number {
  return parts.length === 1 ? 4 : 6;
}

/** "(CW)" or "(OH)" on a school name, including a tag before the mascot. */
function campusTag(name: string): string | undefined {
  const s = name.trim();
  let from = 0;
  while (from < s.length) {
    const open = s.indexOf('(', from);
    if (open < 0) break;
    const close = s.indexOf(')', open + 1);
    if (close < 0) break;
    const code = campusToken(s.slice(open + 1, close));
    if (code && s.slice(0, open).trim().length > 0) return code;
    from = close + 1;
  }
  return undefined;
}

function trailingStateTag(name: string): string | undefined {
  const parts = words(name);
  if (parts.length < 2) return undefined;
  return campusToken(parts[parts.length - 1] ?? '');
}

function campusBase(name: string): string {
  const s = name.trim();
  if (campusTag(s) == null) return s;
  const open = s.indexOf('(');
  return (open < 0 ? s : s.slice(0, open)).trim();
}

function teamCampusTag(team: GameView['home']): string | undefined {
  return campusTag(team.name) ?? campusTag(team.shortName ?? '') ?? trailingStateTag(team.shortName ?? '');
}

function teamBaseKey(team: GameView['home']): string {
  const tagged = campusTag(team.name) ?? trailingStateTag(team.shortName ?? '');
  if (tagged) {
    const short = words(campusBase(team.shortName || team.name));
    if (trailingStateTag(team.shortName ?? '') === tagged) short.pop();
    if (short.length) return short.join(' ');
  }
  const short = words(team.shortName ?? '');
  if (short.length === 1) return short[0] ?? '';
  return words(campusBase(team.name)).slice(0, 1).join(' ');
}

function schoolIsCampusName(team: GameView['home']): boolean {
  const short = words(team.shortName ?? '');
  if (short.length === 1) return words(campusBase(team.name))[0] === short[0];
  return short.length === 0;
}

function otherOwns(games: GameView[], team: GameView['home'], tag: string): boolean {
  const base = teamBaseKey(team);
  return games.some((g) =>
    [g.away, g.home].some(
      (other) => other.id !== team.id && teamBaseKey(other) === base && teamCampusTag(other) === tag,
    ),
  );
}

function campusTagFits(team: GameView['home'], tag: string, games: GameView[]): boolean {
  const want = campusToken(tag);
  if (!want) return true;
  const have = teamCampusTag(team);
  if (have) return have === want;
  if (isStateTag(want) && !schoolIsCampusName(team)) return false;
  return !otherOwns(games, team, want);
}

function followedByCampus(tw: TitleWords, base: string[]): string[] {
  const out: string[] = [];
  if (base.length === 0) return out;
  for (let i = 0; i + base.length <= tw.words.length; i += 1) {
    const window = tw.words.slice(i, i + base.length);
    if (!window.every((w, j) => w === base[j])) continue;
    const next = tw.words[i + base.length];
    const tag = next != null ? campusToken(next) : undefined;
    if (tag) out.push(tag);
  }
  return out;
}

/** The title puts a different campus tag on this school's base. An agreeing mention keeps it. */
function contradicts(tw: TitleWords, team: GameView['home']): boolean {
  const tag = teamCampusTag(team);
  if (tag == null) return false;
  const base = words(teamBaseKey(team) || campusBase(team.name));
  const tags = followedByCampus(tw, base);
  return tags.some((t) => t !== tag) && !tags.some((t) => t === tag);
}

function tagInTitle(tw: TitleWords, team: GameView['home']): boolean {
  const tag = teamCampusTag(team);
  if (tag == null) return false;
  const base = words(teamBaseKey(team) || campusBase(team.name));
  const letters = base.reduce((n, t) => n + t.length, 0) + tag.length;
  if (base.length === 0 || letters < nameLetterMin(base)) return false;
  for (let i = 0; i + base.length <= tw.words.length; i += 1) {
    const window = tw.words.slice(i, i + base.length);
    if (window.every((w, j) => w === base[j]) && campusToken(tw.words[i + base.length] ?? '') === tag) return true;
  }
  return false;
}

/** A separator, a parenthetical, or a dash-glued campus tag ends the school name. */
function closesName(
  tw: TitleWords,
  nextI: number,
  next: string,
  games: GameView[],
  team: GameView['home'],
): boolean {
  if (NAME_SEPS.has(next)) return true;
  const paren = tw.paren[nextI] === true;
  const glued = tw.glued[nextI] === true;
  const tag = campusToken(next);
  if (!tag) return paren;
  if (!(paren || glued) && !isStateTag(tag)) return false;
  return campusTagFits(team, tag, games);
}

/**
 * The school name, ended by versus, the end of the title, or a parenthetical.
 * A campus tag in parentheses or after a dash ("Ember (ER)", "Ember-ER") still
 * names the untagged school, unless another school on the slate owns that tag.
 */
function untaggedInTitle(tw: TitleWords, team: GameView['home'], games: GameView[]): boolean {
  if (teamCampusTag(team) != null) return false;
  const base = words(team.name);
  const letters = base.reduce((n, t) => n + t.length, 0);
  if (base.length === 0 || letters < nameLetterMin(base)) return false;
  for (let i = 0; i + base.length <= tw.words.length; i += 1) {
    const window = tw.words.slice(i, i + base.length);
    if (!window.every((w, j) => w === base[j])) continue;
    const nextI = i + base.length;
    const next = tw.words[nextI];
    if (next == null || closesName(tw, nextI, next, games, team)) return true;
  }
  return false;
}

function namePrefixMatch(hay: string[], name: string): boolean {
  const parts = words(name);
  if (parts.length < 2) return false;
  for (let len = 1; len < parts.length; len += 1) {
    if (tokensMatch(hay, parts.slice(0, len), 4)) return true;
  }
  return false;
}

const ACRONYM_SKIP = new Set(['of', 'the', 'and', 'at', 'a', 'an']);

function normAcronym(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Feed abbreviation and a campus tag are strong. Initials of a multi-word name are weak. */
function teamAcronyms(team: GameView['home']): { strong: string[]; weak: string[] } {
  const strong: string[] = [];
  const abbr = normAcronym(team.abbr);
  if (abbr.length >= 2 && !NAME_SEPS.has(abbr)) strong.push(abbr);
  const tag = teamCampusTag(team);
  if (tag != null && !strong.includes(tag)) strong.push(tag);
  const weak: string[] = [];
  const parts = words(campusBase(team.name)).filter((w) => !ACRONYM_SKIP.has(w));
  if (parts.length >= 2) {
    const initials = parts
      .map((w) => w[0] ?? '')
      .join('')
      .slice(0, 4);
    if (initials.length >= 2 && !NAME_SEPS.has(initials) && !strong.includes(initials)) {
      weak.push(initials);
    }
  }
  return { strong, weak };
}

function singleCap(tw: TitleWords, i: number): boolean {
  const w = tw.words[i];
  return w != null && w.length === 1 && /^[a-z]$/.test(w) && tw.caps[i] === true;
}

/** A token, a run of single capitals ("C.W.T."), or a dashed form ("E-CW"). */
function acronymInTitle(tw: TitleWords, acronym: string, forceCaps: boolean): boolean {
  if (acronym.length < 2 || NAME_SEPS.has(acronym)) return false;
  const short = forceCaps || acronym.length < 3;
  if (tw.words.some((w, i) => w === acronym && (!short || tw.caps[i] === true))) return true;
  let i = 0;
  while (i < tw.words.length) {
    if (!singleCap(tw, i)) {
      i += 1;
      continue;
    }
    let built = '';
    let j = i;
    while (singleCap(tw, j)) {
      built += tw.words[j] ?? '';
      j += 1;
    }
    if (built === acronym) return true;
    i = j;
  }
  for (let start = 0; start < tw.words.length; start += 1) {
    if (tw.glued[start] === true) continue;
    let built = tw.words[start] ?? '';
    let capsOk = tw.caps[start] === true;
    let j = start + 1;
    while (j < tw.words.length && tw.glued[j] === true) {
      built += tw.words[j] ?? '';
      capsOk = capsOk && tw.caps[j] === true;
      j += 1;
    }
    if (j > start + 1 && built === acronym && (!short || capsOk)) return true;
  }
  return false;
}

interface Hit {
  name: boolean;
  abbr: boolean;
  nick: boolean;
  prefix: boolean;
  weak: boolean;
  tags: number;
}

interface Rank {
  points: number;
  tags: number;
}

function hit(text: string, team: GameView['home'], games: GameView[]): Hit {
  const out: Hit = { name: false, abbr: false, nick: false, prefix: false, weak: false, tags: 0 };
  const tw = tokenize(text);
  if (namesShorterSibling(tw, team, games)) return out;
  if (tagInTitle(tw, team)) {
    out.name = true;
    out.tags += 1;
  } else if (untaggedInTitle(tw, team, games)) {
    out.name = true;
  }
  if (teamCampusTag(team) == null && namePrefixMatch(tw.words, team.name)) out.prefix = true;
  const acronyms = teamAcronyms(team);
  if (acronyms.strong.some((a) => acronymInTitle(tw, a, false))) out.abbr = true;
  if (acronyms.weak.some((a) => acronymInTitle(tw, a, true))) out.weak = true;
  const nick = team.shortName?.trim() ?? '';
  if (nick.length >= 4 && nick.toLowerCase() !== team.name.toLowerCase() && nickInTitle(tw, nick, team, games)) {
    out.nick = true;
  }
  return out;
}

function nickInTitle(tw: TitleWords, nick: string, team: GameView['home'], games: GameView[]): boolean {
  const parts = words(nick);
  if (parts.length === 0) return false;
  for (let i = 0; i + parts.length <= tw.words.length; i += 1) {
    if (!parts.every((p, j) => tw.words[i + j] === p)) continue;
    const next = tw.words[i + parts.length];
    if (next != null && longerSiblingContinues(tw, i, parts, team, games)) continue;
    if (next == null) return true;
    const tag = campusToken(next);
    if (!tag || campusTagFits(team, tag, games)) return true;
  }
  return false;
}

function namesShorterSibling(tw: TitleWords, team: GameView['home'], games: GameView[]): boolean {
  const mine = words(team.shortName?.trim() || campusBase(team.name));
  if (mine.length < 2) return false;
  return games.some((g) =>
    [g.away, g.home].some((other) => {
      if (other.id === team.id) return false;
      const theirs = words(other.shortName?.trim() || campusBase(other.name));
      return theirs.length < mine.length && mine.slice(0, theirs.length).every((w, i) => w === theirs[i]) && tokensMatch(tw.words, theirs, 4);
    }),
  );
}

function longerSiblingContinues(
  tw: TitleWords,
  start: number,
  parts: string[],
  team: GameView['home'],
  games: GameView[],
): boolean {
  return games.some((g) =>
    [g.away, g.home].some((other) => {
      if (other.id === team.id) return false;
      return [other.shortName ?? '', campusBase(other.name)].some((key) => {
        const theirs = words(key);
        return (
          theirs.length > parts.length &&
          parts.every((p, i) => theirs[i] === p) &&
          theirs.every((w, i) => tw.words[start + i] === w)
        );
      });
    }),
  );
}

/** How well `text` names this game. `tags` breaks a tie toward the campus written in the title. */
function rank(text: string, game: GameView, games: GameView[]): Rank {
  if (!text.trim() || contradicts(tokenize(text), game.away) || contradicts(tokenize(text), game.home)) {
    return { points: 0, tags: 0 };
  }
  const away = hit(text, game.away, games);
  const home = hit(text, game.home, games);
  const loneNick =
    !away.name &&
    !away.abbr &&
    !away.prefix &&
    !home.name &&
    !home.abbr &&
    !home.prefix &&
    away.nick !== home.nick;
  if (loneNick) return { points: 0, tags: 0 };
  let points = 0;
  for (const h of [away, home]) {
    if (h.name || h.nick) points += 2;
    else if (h.abbr || h.prefix) points += 1;
  }
  const versus = tokenize(text).words.some((w) => w === 'at' || w === 'vs' || w === 'v' || w === 'versus');
  if (versus && away.weak && home.weak) {
    if (!(away.name || away.nick || away.abbr || away.prefix)) points += 1;
    if (!(home.name || home.nick || home.abbr || home.prefix)) points += 1;
  }
  return { points: Math.min(3, points), tags: away.tags + home.tags };
}

/** How well `text` names this game. 0 means no match. Mirrors the core scorer. */
export function matchScore(text: string, game: GameView): number {
  return rank(text, game, []).points;
}

/** Both schools outrank one. When no game reaches that, one school is enough. */
function rankFloor(text: string, games: GameView[]): number {
  const strong = games.some((g) => g.status !== 'final' && rank(text, g, games).points >= 2);
  return strong ? 2 : 1;
}

export function matchGame(text: string, games: GameView[]): GameView | undefined {
  const floor = rankFloor(text, games);
  let best: GameView | undefined;
  let score = 0;
  let tags = 0;
  for (const g of games) {
    const s = rank(text, g, games);
    if (s.points >= floor && (s.points > score || (s.points === score && s.tags > tags))) {
      score = s.points;
      tags = s.tags;
      best = g;
    }
  }
  return best;
}

export function sourceText(s: UserSource): string {
  return [s.label, s.broadcastHint, s.matchText].filter((x) => x && x.length > 0).join(' ');
}

/** The text names this game and does not name a different sport's game. */
export function sourceFits(text: string, game: GameView, games: GameView[]): boolean {
  const score = rank(text, game, games);
  if (score.points < rankFloor(text, games)) return false;
  return !games.some((other) => {
    if (other.id === game.id || other.status === 'final') return false;
    const n = rank(text, other, games);
    if (other.sport !== game.sport && n.points >= 2) return true;
    return n.points > score.points || (n.points === score.points && n.tags > score.tags);
  });
}

/** The saved source whose title or channel name names this game. */
export function bestSource(
  game: GameView,
  sources: UserSource[],
  games: GameView[] = [game],
): UserSource | undefined {
  let best: UserSource | undefined;
  let score = 0;
  let tags = 0;
  for (const s of sources) {
    const text = sourceText(s);
    if (!sourceFits(text, game, games)) continue;
    const n = rank(text, game, games);
    if (n.points > score || (n.points === score && n.tags > tags)) {
      score = n.points;
      tags = n.tags;
      best = s;
    }
  }
  return best;
}
