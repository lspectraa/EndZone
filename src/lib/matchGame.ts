import type { GameView, UserSource } from '../types';

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function tokenEq(hay: string, word: string): boolean {
  return hay.split(/[^a-zA-Z0-9]+/).some((t) => t.toLowerCase() === word.toLowerCase());
}

interface Hit {
  name: boolean;
  abbr: boolean;
  nick: boolean;
}

function hit(text: string, team: GameView['home']): Hit {
  const name = norm(team.name);
  const out: Hit = { name: false, abbr: false, nick: false };
  if (name.length >= 6 && norm(text).includes(name)) out.name = true;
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
  const loneNick = !away.name && !away.abbr && !home.name && !home.abbr && away.nick !== home.nick;
  if (loneNick) return 0;
  let score = 0;
  for (const h of [away, home]) {
    if (h.name || h.nick) score += 2;
    else if (h.abbr) score += 1;
  }
  return Math.min(3, score);
}

export function matchGame(text: string, games: GameView[]): GameView | undefined {
  let best: GameView | undefined;
  let score = 0;
  for (const g of games) {
    const s = matchScore(text, g);
    if (s > score) {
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
