import type { GameView, UserSource } from '../types';

const NAME_SEPS = new Set(['at', 'vs', 'v', 'versus', 'and', 'on', 'with', 'the', 'a', 'an', 'featuring']);

function isDash(c: string): boolean {
  return c === '-' || c === '\u2013' || c === '\u2014';
}

/** Tokens of a title. `@` and a spaced dash are "versus". A dash before a number stays a split. */
function words(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  const chars = Array.from(s);
  const push = () => {
    if (cur.length > 0) {
      out.push(cur);
      cur = '';
    }
  };
  for (let i = 0; i < chars.length; i += 1) {
    const c = chars[i];
    if (c == null) continue;
    if (c === '@') {
      push();
      out.push('vs');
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
      if (spaced && /[a-z]/i.test(next)) out.push('vs');
      continue;
    }
    if (/[a-z0-9]/i.test(c)) cur += c.toLowerCase();
    else push();
  }
  push();
  return out;
}

function tokenEq(hay: string, word: string): boolean {
  return words(hay).some((t) => t === word.toLowerCase());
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

function nameTokensMatch(hay: string[], name: string): boolean {
  return tokensMatch(hay, words(name), 6);
}

function namePrefixMatch(hay: string[], name: string): boolean {
  const parts = words(name);
  if (parts.length < 2) return false;
  for (let len = 1; len < parts.length; len += 1) {
    if (tokensMatch(hay, parts.slice(0, len), 4)) return true;
  }
  return false;
}

interface Hit {
  name: boolean;
  abbr: boolean;
  nick: boolean;
  prefix: boolean;
}

function hit(text: string, team: GameView['home']): Hit {
  const out: Hit = { name: false, abbr: false, nick: false, prefix: false };
  const ws = words(text);
  if (nameTokensMatch(ws, team.name)) out.name = true;
  if (namePrefixMatch(ws, team.name)) out.prefix = true;
  if (team.abbr.length >= 3 && tokenEq(text, team.abbr)) out.abbr = true;
  const nick = team.shortName?.trim() ?? '';
  if (nick.length >= 4 && nick.toLowerCase() !== team.name.toLowerCase() && tokenEq(text, nick)) {
    out.nick = true;
  }
  return out;
}

/** How well `text` names this game. 0 means no match. Mirrors the core scorer. */
export function matchScore(text: string, game: GameView): number {
  if (!text.trim()) return 0;
  const away = hit(text, game.away);
  const home = hit(text, game.home);
  const loneNick =
    !away.name &&
    !away.abbr &&
    !away.prefix &&
    !home.name &&
    !home.abbr &&
    !home.prefix &&
    away.nick !== home.nick;
  if (loneNick) return 0;
  let score = 0;
  for (const h of [away, home]) {
    if (h.name || h.nick) score += 2;
    else if (h.abbr || h.prefix) score += 1;
  }
  return Math.min(3, score);
}

export function matchGame(text: string, games: GameView[]): GameView | undefined {
  let best: GameView | undefined;
  let score = 0;
  for (const g of games) {
    const s = matchScore(text, g);
    if (s >= 2 && s > score) {
      score = s;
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
  const score = matchScore(text, game);
  if (score < 2) return false;
  return !games.some((other) => {
    if (other.id === game.id || other.status === 'final') return false;
    const n = matchScore(text, other);
    if (other.sport !== game.sport && n >= 2) return true;
    return n > score;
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
  for (const s of sources) {
    const text = sourceText(s);
    if (!sourceFits(text, game, games)) continue;
    const n = matchScore(text, game);
    if (n > score) {
      score = n;
      best = s;
    }
  }
  return best;
}
